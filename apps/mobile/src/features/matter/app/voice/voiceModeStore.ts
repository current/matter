import {
  closeVoiceRuntime,
  muteVoiceRuntime,
  openVoiceRuntime,
  pauseVoiceRuntime,
  reduceVoiceRuntime,
  settleVoiceAnswer,
  VOICE_ANSWER_SETTLE_MS,
  VOICE_RUNTIME_CLOSED,
  voiceRuntimeIdle,
  voiceRuntimeSessionInput,
  type VoiceRuntimeEvent,
  type VoiceRuntimeState,
  type VoiceRuntimeTurn,
} from "@t3tools/client-runtime/matter/voice-runtime";
import type { EnvironmentId } from "@t3tools/contracts";
import { requireOptionalNativeModule } from "expo";
import * as Haptics from "expo-haptics";
import { msg } from "gt-react-native";
import { useSyncExternalStore } from "react";
import { AppState } from "react-native";

import {
  deriveVoiceSessionView,
  type VoiceSessionView,
} from "../../../../../../../matter/voice-assistant/voiceSessionView";
import { mSource as m } from "gt-react-native";
import { pickVoiceConnection } from "../../../matter-voice/mobileVoiceContext";
import { parseStoredLastChat } from "../navigation/lastChatStore";
import {
  voiceActivityContent,
  voiceActivityUrgent,
  type VoiceActivityContent,
  type VoiceActivityPhase,
} from "./voiceActivity";
import { voiceHapticFor, type VoiceHaptic } from "./voiceHaptics";
import { voiceConnectionForScope, voiceScopeComplete } from "./voiceModeScope";
import { currentVoiceOrbStyle } from "./voiceOrbStyleStore";
import { saveVoiceTranscript, voiceRuntimeSocketUrl } from "./voiceRuntimeApi";

interface VoiceRuntimeModule {
  start(options: {
    readonly url: string;
    readonly mode: "handsfree" | "ptt";
    readonly activeThreadId: string | null;
    readonly muted: boolean;
    readonly inject?: string;
    readonly silent?: boolean;
  }): void;
  stop(): void;
  setMuted(muted: boolean): void;
  cancel(): void;
  cancelLaunch(): void;
  pttEnd(): void;
  prewarmOrb(style: string): void;
  readonly supportsLiveActivities?: boolean;
  presentActivity(content: VoiceActivityContent & { label: string; startedAt: number }): void;
  dismissActivity(): void;
  addListener(
    event: "onVoiceEvent",
    listener: (event: VoiceRuntimeEvent) => void,
  ): { remove(): void };
  addListener(
    event: "onVoiceIntent",
    listener: (event: { readonly action: string }) => void,
  ): { remove(): void };
}

const native = requireOptionalNativeModule<VoiceRuntimeModule>("T3VoiceRuntime");

/** Voice Mode runs on this build: the native runtime is linked (iOS). */
export const voiceModeSupported = native !== null;

/** Where a session belongs: a chat (it runs in that chat's composer), or no chat (full screen). */
export interface VoiceModeScope {
  readonly environmentId: EnvironmentId | null;
  readonly threadId: string | null;
  readonly title: string | null;
}

export interface VoiceModeSnapshot {
  readonly runtime: VoiceRuntimeState;
  readonly scope: VoiceModeScope | null;
  readonly view: VoiceSessionView;
}

// Development runs on the simulator: a 16 kHz WAV in place of the mic, and replies at zero volume.
const DEV_INJECT = __DEV__ ? (process.env.EXPO_PUBLIC_MATTER_VOICE_INJECT ?? "") : "";
const DEV_SILENT = __DEV__ && process.env.EXPO_PUBLIC_MATTER_VOICE_SILENT === "1";
// Development without voice keys: a stand-in runtime socket that speaks the same protocol.
const DEV_RUNTIME_URL = __DEV__ ? (process.env.EXPO_PUBLIC_MATTER_VOICE_RUNTIME_URL ?? "") : "";
const TRANSCRIPT_SAVE_DELAY_MS = 800;
const IDLE_CHECK_MS = 30_000;

const viewOf = (runtime: VoiceRuntimeState) =>
  deriveVoiceSessionView(voiceRuntimeSessionInput(runtime));

let snapshot: VoiceModeSnapshot = {
  runtime: VOICE_RUNTIME_CLOSED,
  scope: null,
  view: viewOf(VOICE_RUNTIME_CLOSED),
};
const listeners = new Set<() => void>();

function playVoiceHaptic(haptic: VoiceHaptic) {
  switch (haptic) {
    case "connected":
      return void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Soft);
    case "heard":
      return void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    case "interrupted":
      return void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Rigid);
    case "launch":
      return void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
    case "error":
      return void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
  }
}
/** Bumped on every Start and End, so a ticket that resolves late starts nothing. */
let generation = 0;
let sessionId = "";
let answerTimer: ReturnType<typeof setTimeout> | null = null;
let idleTimer: ReturnType<typeof setInterval> | null = null;
const transcriptTimers = new Map<number, ReturnType<typeof setTimeout>>();
const savedTurnText = new Map<number, string>();

function commit(runtime: VoiceRuntimeState, scope: VoiceModeScope | null = snapshot.scope) {
  const previous = snapshot;
  const view = viewOf(runtime);
  snapshot = { runtime, scope, view };
  const haptic = voiceHapticFor(previous, snapshot);
  if (haptic) playVoiceHaptic(haptic);
  if (runtime.turns !== previous.runtime.turns) scheduleTranscriptSaves();
  if (!runtime.open || runtime.paused || runtime.error !== null) clearIdleWatch();
  syncActivity();
  for (const listener of listeners) listener();
}

/** The session in the Dynamic Island and on the Lock Screen, sent only when it changes. */
let activitySent: VoiceActivityContent | null = null;
let activityStartedAt = 0;
let activityTimer: ReturnType<typeof setTimeout> | null = null;
const ACTIVITY_CAPTION_EVERY_MS = 1000;

function activityLabel(phase: VoiceActivityPhase, muted: boolean): string {
  if (muted && phase !== "paused" && phase !== "error") return m(msg("Muted"));
  switch (phase) {
    case "connecting":
      return m(msg("Connecting…"));
    case "hearing":
    case "listening":
      return m(msg("Listening"));
    case "thinking":
      return m(msg("Thinking"));
    case "speaking":
      return m(msg("Speaking"));
    case "working":
      return m(msg("Working…"));
    case "paused":
      return m(msg("Paused"));
    case "error":
      return m(msg("Voice Mode stopped"));
  }
}

function sendActivity() {
  activityTimer = null;
  if (!native || !snapshot.runtime.open) return;
  const content = voiceActivityContent(snapshot.runtime, snapshot.view);
  if (activitySent && JSON.stringify(activitySent) === JSON.stringify(content)) return;
  activitySent = content;
  native.presentActivity({
    ...content,
    label: activityLabel(content.phase, content.muted),
    startedAt: activityStartedAt,
  });
}

function syncActivity() {
  if (!native?.supportsLiveActivities) return;
  if (!snapshot.runtime.open) {
    if (activityTimer) clearTimeout(activityTimer);
    activityTimer = null;
    if (activitySent) native.dismissActivity();
    activitySent = null;
    return;
  }
  if (activitySent === null) activityStartedAt = Date.now();
  const next = voiceActivityContent(snapshot.runtime, snapshot.view);
  if (voiceActivityUrgent(activitySent, next)) {
    if (activityTimer) clearTimeout(activityTimer);
    sendActivity();
  } else {
    activityTimer ??= setTimeout(sendActivity, ACTIVITY_CAPTION_EVERY_MS);
  }
}

// Back from Settings with the microphone allowed: the session tries again by itself.
AppState.addEventListener("change", (state) => {
  if (state === "active" && snapshot.runtime.open && snapshot.runtime.micBlocked) resumeVoiceMode();
});

native?.addListener("onVoiceEvent", (event) => {
  onRuntimeEvent(event);
});

// The island's, the Lock Screen's and Control Center's buttons act on the session as the app's do.
native?.addListener("onVoiceIntent", ({ action }) => {
  if (action === "toggle-mute") toggleVoiceMute();
  else if (action === "end") endVoiceMode();
  else if (action === "start" && !snapshot.runtime.open) void startFromLastChat();
});

/** Control Center and the Action button: the chat last showing on this device, or none. */
async function startFromLastChat() {
  const chat = await readLastChat();
  if (snapshot.runtime.open) return;
  startVoiceMode({
    environmentId: (chat?.environmentId ?? null) as EnvironmentId | null,
    threadId: chat?.threadId ?? null,
    title: null,
  });
}

async function readLastChat() {
  try {
    const { File, Paths } = await import("expo-file-system");
    const file = new File(Paths.document, "matter-last-chat.json");
    return file.exists ? parseStoredLastChat(await file.text()) : null;
  } catch {
    return null;
  }
}

function onRuntimeEvent(event: VoiceRuntimeEvent) {
  if (!snapshot.runtime.open) return;
  const next = reduceVoiceRuntime(snapshot.runtime, event, Date.now());
  if (next === snapshot.runtime) return;
  if (next.answering && !snapshot.runtime.answering) {
    if (answerTimer !== null) clearTimeout(answerTimer);
    answerTimer = setTimeout(() => {
      answerTimer = null;
      commit(settleVoiceAnswer(snapshot.runtime));
    }, VOICE_ANSWER_SETTLE_MS);
  }
  // An interruption that has ended comes back by itself, as a call ending does in FaceTime.
  if (next.resumable && !snapshot.runtime.resumable) {
    commit(next);
    resumeVoiceMode();
    return;
  }
  commit(next);
}

async function connect(scope: VoiceModeScope, token: number) {
  if (DEV_RUNTIME_URL) return startNative(DEV_RUNTIME_URL, scope);
  const prepared = voiceConnectionForScope(scope, pickVoiceConnection);
  if (!prepared) {
    if (token === generation)
      commit(
        reduceVoiceRuntime(
          snapshot.runtime,
          {
            type: "error",
            message:
              scope.threadId === null
                ? m(msg("Connect to a machine to use Voice Mode."))
                : m(msg("Connect to this chat's machine to use Voice Mode.")),
          },
          Date.now(),
        ),
      );
    return;
  }
  try {
    const url = await voiceRuntimeSocketUrl(prepared);
    if (token !== generation) return;
    startNative(url, scope);
  } catch (error) {
    if (token !== generation) return;
    commit(
      reduceVoiceRuntime(
        snapshot.runtime,
        {
          type: "error",
          message: `${m(msg("Voice Mode couldn't connect:"))} ${error instanceof Error ? error.message : String(error)}`,
        },
        Date.now(),
      ),
    );
  }
}

function startNative(url: string, scope: VoiceModeScope) {
  native?.start({
    url,
    mode: "handsfree",
    activeThreadId: scope.threadId,
    muted: snapshot.runtime.muted,
    ...(DEV_INJECT ? { inject: DEV_INJECT } : {}),
    ...(DEV_SILENT ? { silent: true } : {}),
  });
}

function clearIdleWatch() {
  if (idleTimer !== null) clearInterval(idleTimer);
  idleTimer = null;
}

function startIdleWatch() {
  if (idleTimer !== null) return;
  idleTimer = setInterval(() => {
    if (voiceRuntimeIdle(snapshot.runtime, Date.now())) {
      clearIdleWatch();
      native?.stop();
      commit(pauseVoiceRuntime(snapshot.runtime, "idle"));
    }
  }, IDLE_CHECK_MS);
}

function clearTimers() {
  if (answerTimer !== null) clearTimeout(answerTimer);
  answerTimer = null;
  clearIdleWatch();
}

const sameScope = (a: VoiceModeScope | null, b: VoiceModeScope) =>
  a !== null && a.environmentId === b.environmentId && a.threadId === b.threadId;

/** Starts Voice Mode for a chat or, with no thread, on its own; a session elsewhere ends first. */
export function startVoiceMode(scope: VoiceModeScope) {
  // A chat that can't name its machine starts nothing, rather than a session answered elsewhere.
  if (!native || !voiceScopeComplete(scope)) return;
  if (snapshot.runtime.open && sameScope(snapshot.scope, scope)) {
    if (snapshot.runtime.paused || snapshot.runtime.error !== null) resumeVoiceMode();
    return;
  }
  if (snapshot.runtime.open) endVoiceMode();
  native.prewarmOrb(currentVoiceOrbStyle());
  generation += 1;
  sessionId = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  savedTurnText.clear();
  commit(openVoiceRuntime(VOICE_RUNTIME_CLOSED, Date.now()), scope);
  startIdleWatch();
  void connect(scope, generation);
}

/** Starts the session again after a pause or an error, keeping what was said. */
export function resumeVoiceMode() {
  const scope = snapshot.scope;
  if (!native || !scope || !snapshot.runtime.open) return;
  generation += 1;
  native.stop();
  // Mute is your choice, so it holds across a pause, a call and Try Again.
  commit(openVoiceRuntime(snapshot.runtime, Date.now()));
  startIdleWatch();
  void connect(scope, generation);
}

export function endVoiceMode() {
  if (!snapshot.runtime.open) return;
  generation += 1;
  native?.stop();
  clearTimers();
  flushTranscriptSaves();
  commit(closeVoiceRuntime(), null);
}

/** Mute closes the mic but keeps the reply playing; words still being heard are dropped. */
export function toggleVoiceMute() {
  if (!snapshot.runtime.open) return;
  const muted = !snapshot.runtime.muted;
  native?.setMuted(muted);
  commit(muteVoiceRuntime(snapshot.runtime, muted));
}

export function cancelVoiceLaunch() {
  native?.cancelLaunch();
  commit({ ...snapshot.runtime, pendingLaunch: false, launchLine: null });
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getVoiceModeSnapshot(): VoiceModeSnapshot {
  return snapshot;
}

export function useVoiceMode(): VoiceModeSnapshot {
  return useSyncExternalStore(subscribe, getVoiceModeSnapshot, getVoiceModeSnapshot);
}

/** Whether Voice Mode runs in this chat's composer. */
export function useVoiceModeInChat(environmentId: string | null, threadId: string | null): boolean {
  return useSyncExternalStore(
    subscribe,
    () =>
      snapshot.runtime.open &&
      threadId !== null &&
      snapshot.scope?.threadId === threadId &&
      snapshot.scope.environmentId === environmentId,
  );
}

// Voice turns said in a chat are kept with it on the server, so the chat shows both sides on
// every device (the desktop's timeline reads the same store). They never reach the thread's agent.

function transcriptMessage(turn: VoiceRuntimeTurn) {
  return {
    id: `voice-ios-${sessionId}-${turn.id}`,
    role: turn.role,
    text: turn.text,
    at: new Date(turn.at).toISOString(),
    ...(turn.cut ? { cut: true as const } : {}),
  };
}

function saveTurn(turn: VoiceRuntimeTurn) {
  const scope = snapshot.scope;
  const text = `${turn.text}\u0000${turn.cut ? "cut" : ""}`;
  if (!scope?.threadId || savedTurnText.get(turn.id) === text || !turn.text.trim()) return;
  const prepared = voiceConnectionForScope(scope, pickVoiceConnection);
  if (!prepared) return;
  savedTurnText.set(turn.id, text);
  void saveVoiceTranscript(prepared, scope.threadId, transcriptMessage(turn)).catch(() => {
    savedTurnText.delete(turn.id);
  });
}

function scheduleTranscriptSaves() {
  // Only the newest turns still change (a reply grows, a cut marks it).
  for (const turn of snapshot.runtime.turns.slice(-3)) {
    const pending = transcriptTimers.get(turn.id);
    if (pending) clearTimeout(pending);
    transcriptTimers.set(
      turn.id,
      setTimeout(() => {
        transcriptTimers.delete(turn.id);
        const latest = snapshot.runtime.turns.find((item) => item.id === turn.id) ?? turn;
        saveTurn(latest);
      }, TRANSCRIPT_SAVE_DELAY_MS),
    );
  }
}

function flushTranscriptSaves() {
  for (const [id, timer] of transcriptTimers) {
    clearTimeout(timer);
    const turn = snapshot.runtime.turns.find((item) => item.id === id);
    if (turn) saveTurn(turn);
  }
  transcriptTimers.clear();
}
