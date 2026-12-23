import { plainErrorText } from "@t3tools/client-runtime/matter/plain-error";
import { mSource } from "gt-react-native";
import {
  canSendVoiceCommand,
  closeVoiceRuntime,
  isVoiceRuntimeTerminated,
  markVoiceWorkCancelling,
  muteVoiceRuntime,
  openVoiceRuntime,
  pauseVoiceRuntime,
  reduceVoiceRuntime,
  settleVoiceAnswer,
  stopVoiceSpeechState,
  VOICE_ANSWER_SETTLE_MS,
  VOICE_RUNTIME_CLOSED,
  voiceRuntimeIdle,
  voiceRuntimeSessionInput,
  type VoiceEndpointPreset,
  type VoiceRuntimeEvent,
  type VoiceRuntimeState,
  type VoiceRuntimeTurn,
} from "@t3tools/client-runtime/matter/voice-runtime";
import type { VoiceTranscriptMessage } from "@t3tools/client-runtime/matter/voice-transcript";
import { EnvironmentId, ThreadId } from "@t3tools/contracts";

import {
  deriveVoiceSessionView,
  type VoiceSessionView,
} from "../../../../../../../matter/voice-assistant/voiceSessionView";
import { scopedThreadKey } from "../../../../lib/scopedEntities";
import { requestThreadRequestFocus } from "../../../threads/threadRequestFocus";
import {
  voiceActivityContent,
  voiceActivityUrgent,
  type VoiceActivityContent,
  type VoiceActivityPhase,
} from "./voiceActivity";
import { voiceHapticFor, type VoiceHaptic } from "./voiceHaptics";
import {
  normalizeExpectedBotId,
  normalizeVoiceText,
  sameVoiceScope,
  voiceConnectionForScope,
  voiceScopeComplete,
} from "./voiceModeScope";

export interface VoiceRuntimeNativeModule {
  start(options: {
    readonly url: string;
    readonly mode: "handsfree" | "ptt";
    readonly voiceMode?: "live" | "takeTurns";
    readonly endpointPreset?: VoiceEndpointPreset;
    readonly bargeIn?: boolean;
    readonly activeThreadId: string | null;
    readonly expectedBotId?: string;
    readonly botName?: string;
    readonly voiceId?: string;
    readonly muted: boolean;
    readonly epoch: number;
    readonly sessionId: string;
    readonly inject?: string;
    readonly silent?: boolean;
  }): void;
  reconnect(options: { readonly url: string; readonly epoch: number }): void;
  stop(): void;
  setMuted(muted: boolean): void;
  stopSpeech(): void;
  cancelWork(taskId: string): void;
  cancelLaunch(): void;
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

/** Where a session belongs: a chat (it runs in that chat's composer), or no chat (full screen). */
export interface VoiceModeScope {
  readonly environmentId: EnvironmentId | null;
  readonly threadId: string | null;
  readonly title: string | null;
  readonly expectedBotId?: string | null;
  readonly botName?: string | null;
  readonly botVoice?: string | null;
}

export interface VoiceModeSnapshot {
  readonly runtime: VoiceRuntimeState;
  readonly scope: VoiceModeScope | null;
  readonly view: VoiceSessionView;
}

export interface VoiceApprovalChatTarget {
  readonly environmentId: string;
  readonly threadId: string;
  readonly runId?: string | null;
  readonly requestId?: string | null;
}

export interface VoiceModeControllerDeps<TConn extends { readonly environmentId: string }> {
  readonly native: VoiceRuntimeNativeModule | null;
  readonly pickConnection: (preferredEnvironmentId: string | null) => TConn | null;
  readonly fetchSocketUrl: (prepared: TConn, signal?: AbortSignal) => Promise<string>;
  readonly saveTranscript: (
    prepared: TConn,
    threadId: string,
    message: VoiceTranscriptMessage,
  ) => Promise<void>;
  /** A cut reply as the chat shows it: only what had been said. */
  readonly saidText?: (threadId: string, messageId: string) => string | null;
  readonly currentOrbStyle: () => string;
  readonly playHaptic: (haptic: VoiceHaptic) => void;
  readonly linkToPath: (href: string) => void;
  readonly activityLabel: (input: {
    readonly phase: VoiceActivityPhase;
    readonly muted: boolean;
    readonly reconnecting: boolean;
    readonly hasPendingApproval: boolean;
  }) => string | Promise<string>;
  readonly messages: {
    readonly connectToMachine: () => string;
    readonly connectToChatMachine: () => string;
    readonly couldntConnectPrefix: () => string;
  };
  readonly devRuntimeUrl?: string;
  readonly devInject?: string;
  readonly devSilent?: boolean;
  readonly now?: () => number;
}

const TRANSCRIPT_SAVE_DELAY_MS = 800;
const IDLE_CHECK_MS = 30_000;
const ACTIVITY_CAPTION_EVERY_MS = 1000;
/** A start waits 10 s for its machine: Control Center can launch the app from nothing. */
const CONNECTION_POLL_MS = 250;
const CONNECTION_POLLS = 40;
const RECONNECT_BACKOFF_MS = [500, 1_000, 2_000, 4_000, 5_000] as const;

export function voiceReconnectDelayMs(attempt: number): number {
  const index = Math.max(0, Math.min(attempt - 1, RECONNECT_BACKOFF_MS.length - 1));
  return RECONNECT_BACKOFF_MS[index] ?? 5_000;
}

/** Builds the validated chat path carrying `runId` and `requestId` for a pending approval/question. */
export function buildVoiceApprovalChatHref(approval: VoiceApprovalChatTarget): string | null {
  const environmentId = approval.environmentId.trim();
  const threadId = approval.threadId.trim();
  const runId = typeof approval.runId === "string" ? approval.runId.trim() : "";
  const requestId = typeof approval.requestId === "string" ? approval.requestId.trim() : "";
  if (!environmentId || !threadId || !runId || !requestId) return null;
  return `/threads/${encodeURIComponent(environmentId)}/${encodeURIComponent(threadId)}?runId=${encodeURIComponent(runId)}&requestId=${encodeURIComponent(requestId)}`;
}

const viewOf = (runtime: VoiceRuntimeState) =>
  deriveVoiceSessionView(voiceRuntimeSessionInput(runtime));

export function createVoiceModeController<TConn extends { readonly environmentId: string }>(
  deps: VoiceModeControllerDeps<TConn>,
) {
  const { native } = deps;
  const now = () => (deps.now ? deps.now() : Date.now());
  const devRuntimeUrl = deps.devRuntimeUrl ?? "";
  const devInject = deps.devInject ?? "";
  const devSilent = deps.devSilent === true;

  let snapshot: VoiceModeSnapshot = {
    runtime: VOICE_RUNTIME_CLOSED,
    scope: null,
    view: viewOf(VOICE_RUNTIME_CLOSED),
  };
  const listeners = new Set<() => void>();

  /** Monotonic client epoch; bumped on every Start, Resume and End to reject stale tickets/events. */
  let generation = 0;
  let sessionId = "";
  let sessionHost: string | null = null;
  let pendingIntent: symbol | null = null;
  let answerTimer: ReturnType<typeof setTimeout> | null = null;
  let idleTimer: ReturnType<typeof setInterval> | null = null;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let initialConnectAbort: AbortController | null = null;
  let reconnectAbort: AbortController | null = null;
  interface DirtyTurn {
    readonly scope: VoiceModeScope;
    readonly threadId: string;
    message: VoiceTranscriptMessage;
    timer: ReturnType<typeof setTimeout> | null;
    sending: boolean;
    retry: boolean;
  }
  const dirtyTurns = new Map<string, DirtyTurn>();

  let activitySent: VoiceActivityContent | null = null;
  let activityDismissedEpoch: number | null = null;
  let activityStartedAt = 0;
  let activityTimer: ReturnType<typeof setTimeout> | null = null;

  function commit(runtime: VoiceRuntimeState, scope: VoiceModeScope | null = snapshot.scope) {
    const previous = snapshot;
    const view = viewOf(runtime);
    snapshot = { runtime, scope, view };
    const haptic = voiceHapticFor(previous, snapshot);
    if (haptic) deps.playHaptic(haptic);
    if (runtime.turns !== previous.runtime.turns) scheduleTranscriptSaves(previous.runtime.turns);
    // Preserve/rearm the idle watchdog across transient recoverable errors; stop only on close,
    // pause, or terminal idle teardown.
    if (!runtime.open || runtime.paused || runtime.status === "idle") clearIdleWatch();
    else if (idleTimer === null) startIdleWatch();
    if (!runtime.open || !runtime.reconnecting) clearReconnectWork();
    syncActivity();
    for (const listener of listeners) listener();
  }

  // A session paused because nobody spoke is over to the person: its Lock Screen clock would run on.
  const activityOver = (runtime: VoiceRuntimeState) =>
    isVoiceRuntimeTerminated(runtime) || runtime.pausedBy === "idle";

  function sendActivity() {
    activityTimer = null;
    if (!native || activityOver(snapshot.runtime)) return;
    if (activityDismissedEpoch === snapshot.runtime.epoch) return;
    const content = voiceActivityContent(snapshot.runtime, snapshot.view);
    if (activitySent && JSON.stringify(activitySent) === JSON.stringify(content)) return;
    activitySent = content;
    const label = deps.activityLabel({
      phase: content.phase,
      muted: content.muted,
      reconnecting: snapshot.runtime.reconnecting,
      hasPendingApproval: snapshot.runtime.pendingApproval !== null,
    });
    const present = (text: string) => {
      if (activitySent === content)
        native.presentActivity({ ...content, label: text, startedAt: activityStartedAt });
    };
    if (typeof label === "string") present(label);
    else void label.then(present);
  }

  function refreshActivityLabel() {
    if (!activitySent) return;
    if (activityTimer) clearTimeout(activityTimer);
    activitySent = null;
    sendActivity();
  }

  function syncActivity() {
    if (!native?.supportsLiveActivities) return;
    if (activityOver(snapshot.runtime)) {
      if (activityTimer) clearTimeout(activityTimer);
      activityTimer = null;
      if (activitySent !== null || activityDismissedEpoch !== snapshot.runtime.epoch) {
        native.dismissActivity();
      }
      activityDismissedEpoch = snapshot.runtime.epoch;
      activitySent = null;
      return;
    }
    if (activityDismissedEpoch === snapshot.runtime.epoch) return;
    if (activitySent === null) activityStartedAt = now();
    const next = voiceActivityContent(snapshot.runtime, snapshot.view);
    if (voiceActivityUrgent(activitySent, next)) {
      if (activityTimer) clearTimeout(activityTimer);
      sendActivity();
    } else {
      activityTimer ??= setTimeout(sendActivity, ACTIVITY_CAPTION_EVERY_MS);
    }
  }

  function clearInitialConnectWork() {
    initialConnectAbort?.abort();
    initialConnectAbort = null;
  }

  function clearReconnectWork() {
    if (reconnectTimer !== null) clearTimeout(reconnectTimer);
    reconnectTimer = null;
    reconnectAbort?.abort();
    reconnectAbort = null;
  }

  function clearIdleWatch() {
    if (idleTimer !== null) clearInterval(idleTimer);
    idleTimer = null;
  }

  function startIdleWatch() {
    if (idleTimer !== null) return;
    idleTimer = setInterval(() => {
      if (voiceRuntimeIdle(snapshot.runtime, now())) {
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
    clearInitialConnectWork();
    clearReconnectWork();
  }

  function scheduleReconnect(epoch: number, attempt: number, deadlineAt: number, reason?: string) {
    clearReconnectWork();
    const remaining = deadlineAt - now();
    if (remaining <= 0) {
      if (epoch === generation && snapshot.runtime.open) {
        native?.stop();
        commit(
          reduceVoiceRuntime(
            snapshot.runtime,
            { type: "status", status: "idle", mode: null, reason: "expired", epoch },
            now(),
          ),
        );
      }
      return;
    }
    const baseDelay =
      reason === "route-policy-changed" && attempt === 1 ? 0 : voiceReconnectDelayMs(attempt);
    const delay = Math.min(baseDelay, remaining);
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      void attemptReconnect(epoch, attempt, deadlineAt);
    }, delay);
  }

  function sessionConnection(scope: VoiceModeScope) {
    if (sessionHost === null) return voiceConnectionForScope(scope, deps.pickConnection);
    const prepared = deps.pickConnection(sessionHost);
    return prepared?.environmentId === sessionHost ? prepared : null;
  }

  async function attemptReconnect(epoch: number, attempt: number, deadlineAt: number) {
    const scope = snapshot.scope;
    if (
      epoch !== generation ||
      !scope ||
      !snapshot.runtime.open ||
      !snapshot.runtime.reconnecting ||
      snapshot.runtime.paused ||
      snapshot.runtime.micBlocked
    ) {
      return;
    }
    if (now() >= deadlineAt) {
      native?.stop();
      commit(
        reduceVoiceRuntime(
          snapshot.runtime,
          { type: "status", status: "idle", mode: null, reason: "expired", epoch },
          now(),
        ),
      );
      return;
    }
    if (devRuntimeUrl) {
      native?.reconnect({ url: devRuntimeUrl, epoch });
      return;
    }
    const prepared = sessionConnection(scope);
    if (!prepared) {
      scheduleReconnect(epoch, attempt + 1, deadlineAt);
      return;
    }
    const controller = new AbortController();
    reconnectAbort = controller;
    try {
      const url = await deps.fetchSocketUrl(prepared, controller.signal);
      if (
        epoch !== generation ||
        !snapshot.runtime.open ||
        !snapshot.runtime.reconnecting ||
        now() >= deadlineAt
      ) {
        return;
      }
      native?.reconnect({ url, epoch });
    } catch {
      if (
        epoch !== generation ||
        !snapshot.runtime.open ||
        !snapshot.runtime.reconnecting ||
        snapshot.runtime.paused
      ) {
        return;
      }
      scheduleReconnect(epoch, attempt + 1, deadlineAt);
    } finally {
      if (reconnectAbort === controller) reconnectAbort = null;
    }
  }

  function startNative(url: string, scope: VoiceModeScope, epoch: number) {
    const expectedBotId = normalizeExpectedBotId(scope.expectedBotId);
    const botName = normalizeVoiceText(scope.botName);
    const voiceId = normalizeVoiceText(scope.botVoice);
    native?.start({
      url,
      sessionId,
      mode: "handsfree",
      voiceMode: "live",
      endpointPreset: snapshot.runtime.endpointPreset,
      bargeIn: true,
      activeThreadId: scope.threadId,
      ...(expectedBotId ? { expectedBotId } : {}),
      ...(botName ? { botName } : {}),
      ...(voiceId ? { voiceId } : {}),
      muted: snapshot.runtime.muted,
      epoch,
      ...(devInject ? { inject: devInject } : {}),
      ...(devSilent ? { silent: true } : {}),
    });
  }

  async function connect(scope: VoiceModeScope, epoch: number) {
    if (devRuntimeUrl) return startNative(devRuntimeUrl, scope, epoch);
    let prepared = sessionConnection(scope);
    for (let poll = 0; !prepared && poll < CONNECTION_POLLS; poll += 1) {
      await new Promise((resolve) => setTimeout(resolve, CONNECTION_POLL_MS));
      if (epoch !== generation || !snapshot.runtime.open) return;
      prepared = sessionConnection(scope);
    }
    if (!prepared) {
      commit(
        reduceVoiceRuntime(
          snapshot.runtime,
          {
            type: "error",
            epoch,
            fatal: true,
            message:
              scope.threadId === null
                ? deps.messages.connectToMachine()
                : deps.messages.connectToChatMachine(),
          },
          now(),
        ),
      );
      return;
    }
    clearInitialConnectWork();
    const controller = new AbortController();
    initialConnectAbort = controller;
    try {
      const url = await deps.fetchSocketUrl(prepared, controller.signal);
      if (epoch !== generation || !snapshot.runtime.open) return;
      sessionHost = prepared.environmentId;
      startNative(url, scope, epoch);
    } catch (error) {
      if (epoch !== generation || !snapshot.runtime.open) return;
      commit(
        reduceVoiceRuntime(
          snapshot.runtime,
          {
            type: "error",
            epoch,
            fatal: true,
            message: `${deps.messages.couldntConnectPrefix()} ${plainErrorText(error, mSource)}`,
          },
          now(),
        ),
      );
    } finally {
      if (initialConnectAbort === controller) initialConnectAbort = null;
    }
  }

  /** The id a turn's message is saved and shown under. */
  function transcriptId(turn: VoiceRuntimeTurn): string {
    return `voice-ios-${sessionId}-${turn.id}`;
  }

  function transcriptMessage(turn: VoiceRuntimeTurn): VoiceTranscriptMessage {
    return {
      id: transcriptId(turn),
      role: turn.role,
      text: turn.text,
      at: new Date(turn.at).toISOString(),
      ...(turn.cut ? { cut: true as const } : {}),
    };
  }

  async function saveTurn(entry: DirtyTurn) {
    if (entry.timer !== null) clearTimeout(entry.timer);
    entry.timer = null;
    if (entry.sending) {
      entry.retry = true;
      return;
    }
    const prepared = voiceConnectionForScope(entry.scope, deps.pickConnection);
    if (!prepared) return;
    const message = entry.message;
    const said = message.cut ? deps.saidText?.(entry.threadId, message.id) : null;
    entry.sending = true;
    try {
      await deps.saveTranscript(
        prepared,
        entry.threadId,
        said ? { ...message, text: said } : message,
      );
      if (message === entry.message) dirtyTurns.delete(message.id);
    } catch {
      // Keep this revision for the next ready event or End.
    } finally {
      entry.sending = false;
      if (entry.retry && dirtyTurns.has(message.id)) {
        entry.retry = false;
        void saveTurn(entry);
      }
    }
  }

  function scheduleTranscriptSaves(previous: readonly VoiceRuntimeTurn[]) {
    const scope = snapshot.scope;
    // What is said to a bot is sent to it, so its chat holds the real messages already.
    if (!scope?.threadId || scope.expectedBotId) return;
    for (const turn of snapshot.runtime.turns.slice(-3)) {
      if (previous.includes(turn) || !turn.text.trim()) continue;
      const message = transcriptMessage(turn);
      const entry: DirtyTurn = dirtyTurns.get(message.id) ?? {
        scope,
        threadId: scope.threadId,
        message,
        timer: null,
        sending: false,
        retry: false,
      };
      entry.message = message;
      dirtyTurns.set(message.id, entry);
      if (entry.timer !== null) clearTimeout(entry.timer);
      entry.timer = setTimeout(() => void saveTurn(entry), TRANSCRIPT_SAVE_DELAY_MS);
    }
  }

  function flushTranscriptSaves() {
    for (const entry of dirtyTurns.values()) void saveTurn(entry);
  }

  function retryTranscriptSaves() {
    for (const entry of dirtyTurns.values()) {
      if (entry.timer === null) void saveTurn(entry);
    }
  }

  function onRuntimeEvent(event: VoiceRuntimeEvent) {
    if (!snapshot.runtime.open) return;
    const next = reduceVoiceRuntime(snapshot.runtime, event, now());
    if (next === snapshot.runtime) return;
    if (next.answering && !snapshot.runtime.answering) {
      if (answerTimer !== null) clearTimeout(answerTimer);
      answerTimer = setTimeout(() => {
        answerTimer = null;
        commit(settleVoiceAnswer(snapshot.runtime));
      }, VOICE_ANSWER_SETTLE_MS);
    }
    commit(next);
    if (event.type === "ready" || event.type === "reconnected") retryTranscriptSaves();
    if (event.type === "reconnecting" && next.reconnecting && next.reconnectDeadlineAt !== null) {
      scheduleReconnect(next.epoch, next.reconnectAttempt, next.reconnectDeadlineAt, event.reason);
    }
  }

  function startVoiceMode(scope: VoiceModeScope) {
    if (!native || !voiceScopeComplete(scope)) return;
    pendingIntent = null;
    const normalizedScope: VoiceModeScope = {
      environmentId: scope.environmentId,
      threadId: scope.threadId,
      title: scope.title,
      expectedBotId: normalizeExpectedBotId(scope.expectedBotId),
      botName: normalizeVoiceText(scope.botName),
      botVoice: normalizeVoiceText(scope.botVoice),
    };
    if (snapshot.runtime.open && sameVoiceScope(snapshot.scope, normalizedScope)) {
      if (
        isVoiceRuntimeTerminated(snapshot.runtime) ||
        snapshot.runtime.paused ||
        snapshot.runtime.error !== null
      ) {
        resumeVoiceMode();
      }
      return;
    }
    if (snapshot.runtime.open) endVoiceMode();
    native.prewarmOrb(deps.currentOrbStyle());
    generation += 1;
    const epoch = generation;
    activityDismissedEpoch = null;
    sessionId = `${now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    sessionHost = null;
    commit(openVoiceRuntime(VOICE_RUNTIME_CLOSED, now(), { epoch }), normalizedScope);
    startIdleWatch();
    void connect(normalizedScope, epoch);
  }

  function resumeVoiceMode() {
    const scope = snapshot.scope;
    if (!native || !scope || !snapshot.runtime.open) return;
    clearInitialConnectWork();
    clearReconnectWork();
    generation += 1;
    const epoch = generation;
    activityDismissedEpoch = null;
    activitySent = null;
    // Skip redundant async `native.stop()` when native already tore down so its async
    // `VoiceActivityLink.dismiss()` never races after `presentActivity()` below.
    if (!isVoiceRuntimeTerminated(snapshot.runtime) && !snapshot.runtime.paused) {
      native.stop();
    }
    commit(openVoiceRuntime(snapshot.runtime, now(), { epoch }));
    startIdleWatch();
    void connect(scope, epoch);
  }

  /**
   * Handles a Control Center / Action button / Live Activity `start` intent.
   * `StartVoiceModeIntent` presents a "Connecting…" Live Activity before posting `start`, so every
   * branch either starts/restarts cleanly, resyncs an active session's Live Activity, or dismisses
   * the placeholder Live Activity so it is never left stranded.
   */
  async function handleStartIntent(
    resolveScope: () => Promise<VoiceModeScope> | VoiceModeScope,
  ): Promise<void> {
    if (!native) return;
    const current = snapshot.runtime;
    if (current.open) {
      if (isVoiceRuntimeTerminated(current) || current.paused || current.error !== null) {
        if (snapshot.scope && voiceScopeComplete(snapshot.scope)) {
          resumeVoiceMode();
          return;
        }
      } else {
        activitySent = null;
        syncActivity();
        return;
      }
    }
    const intent = Symbol();
    pendingIntent = intent;
    let scope: VoiceModeScope;
    try {
      scope = await resolveScope();
    } catch {
      if (pendingIntent === intent) {
        pendingIntent = null;
        native.dismissActivity();
      }
      return;
    }
    if (pendingIntent !== intent) return;
    pendingIntent = null;
    if (!voiceScopeComplete(scope)) {
      native.dismissActivity();
      return;
    }
    startVoiceMode(scope);
  }

  function endVoiceMode() {
    pendingIntent = null;
    if (!snapshot.runtime.open) {
      native?.dismissActivity();
      return;
    }
    generation += 1;
    clearTimers();
    native?.stop();
    flushTranscriptSaves();
    commit(closeVoiceRuntime(), null);
  }

  function toggleVoiceMute() {
    if (!snapshot.runtime.open) return;
    const muted = !snapshot.runtime.muted;
    native?.setMuted(muted);
    commit(muteVoiceRuntime(snapshot.runtime, muted));
  }

  function stopVoiceSpeech() {
    if (!snapshot.runtime.open) return;
    native?.stopSpeech();
    commit(stopVoiceSpeechState(snapshot.runtime));
  }

  function cancelVoiceWork(taskId: string) {
    if (!taskId || !canSendVoiceCommand(snapshot.runtime)) return;
    native?.cancelWork(taskId);
    commit(markVoiceWorkCancelling(snapshot.runtime, taskId));
  }

  function cancelVoiceLaunch() {
    native?.cancelLaunch();
    commit({ ...snapshot.runtime, pendingLaunch: false, pendingLaunchId: null, launchLine: null });
  }

  function openVoiceApprovalChat(approval: VoiceApprovalChatTarget): boolean {
    const href = buildVoiceApprovalChatHref(approval);
    if (href === null) return false;
    const environmentId = EnvironmentId.make(approval.environmentId.trim());
    const threadId = ThreadId.make(approval.threadId.trim());
    const runId = approval.runId!.trim();
    const requestId = approval.requestId!.trim();
    requestThreadRequestFocus(scopedThreadKey(environmentId, threadId), { runId, requestId });
    deps.linkToPath(href);
    return true;
  }

  function subscribe(listener: () => void) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }

  function getSnapshot(): VoiceModeSnapshot {
    return snapshot;
  }

  native?.addListener("onVoiceEvent", (event) => {
    onRuntimeEvent(event);
  });

  return {
    startVoiceMode,
    resumeVoiceMode,
    handleStartIntent,
    refreshActivityLabel,
    retryTranscriptSaves,
    endVoiceMode,
    toggleVoiceMute,
    stopVoiceSpeech,
    cancelVoiceWork,
    cancelVoiceLaunch,
    openVoiceApprovalChat,
    subscribe,
    getSnapshot,
    transcriptId,
    onRuntimeEvent,
  };
}
