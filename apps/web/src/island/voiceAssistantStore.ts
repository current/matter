import { msg, getMessages } from "gt-react";
import { useSyncExternalStore } from "react";
import { mSource as m } from "gt-react";
import type {
  IslandVoiceAssistantState,
  IslandVoiceAssistantTurn,
  IslandVoicePanelMode,
} from "../../../../matter/island/types";
import type {
  VoiceAssistantClientAction,
  VoiceAssistantHistoryMessage,
  VoiceAssistantInteractionMode,
  VoiceAssistantToolResult,
  VoiceAssistantTurnRequest,
  VoiceAssistantTurnResponse,
  VoiceBriefingKind,
  VoiceBriefingRequest,
  VoiceBriefingResponse,
  VoiceServerTtsPreferences,
  VoiceSpeakRequest,
  VoiceThreadLaunch,
  VoiceAssistantSettings,
  VoiceWorkspaceContext,
} from "../../../../matter/voice-assistant/types";
import {
  isVoiceStop,
  voiceLocalCommand,
  type VoiceLocalCommand,
} from "../../../../matter/voice-assistant/voiceLocalCommand";
import { isVoiceAssent } from "../../../../matter/voice-assistant/voiceAssent";
import { MATTER_VOICE_ENDPOINTS } from "../../../../packages/contracts/src/matterVoiceSession";
import { matterApiFetch } from "../addons/matterApi";
import { matterErrorText } from "../addons/matterErrorText";
import { readPrimaryEnvironmentId } from "../state/environments";
import { getIslandSettings } from "./islandSettingsStore";
import { asMatterApiConfig } from "./voiceApiConfig";
import {
  nativeVoiceRuntime,
  onNativeVoiceEvent,
  onVoiceHelperReady,
  probeNativeVoiceRuntime,
  reportNativeOverlayPainted,
  type NativeVoiceLatency,
} from "./voiceNativeRuntime";
import {
  canCancelVoiceWork,
  updateVoiceWork,
  withVoiceWorkTitle,
} from "../../../../matter/voice-assistant/voiceSessionView";
import type { MatterVoiceWork } from "@t3tools/contracts/matterVoiceSession";
import { withoutSpeechTags } from "@t3tools/shared/matterSpeechTags";
import type { VoiceBridgeEvent } from "../../../../matter/voice-assistant/runtimeProtocol";
import { playMatterAudioCue } from "../speech/matterAudioCues";
import {
  speechSections,
  subscribeVoiceThreadRelays,
  voiceThreadRelay,
  type VoiceRelayOutcome,
  type VoiceRelayProgress,
  type VoiceRelayRequest,
  type VoiceRelaySaid,
  type VoiceThreadRelay,
} from "./voiceThreadRelay";
import { toastManager } from "../components/ui/toast";
import {
  createDeepgramFluxCapture,
  createHandsFreeVadCapture,
  createVoiceTtsPlayer,
  microphoneProblem,
  openVoicePlayback,
  unlockVoicePlayback,
  type HandsFreeVadCapture,
  type VoiceTtsApiConfig,
  type VoiceTtsPlayer,
} from "./voiceModeAudio";

const MAX_RECENT_TURNS = 16;
const MAX_QUEUED_BRIEFINGS = 12;

export interface VoiceAssistantThreadScope {
  readonly environmentId: string;
  readonly threadId: string;
  readonly title: string;
}

export interface VoiceAssistantStoreState extends IslandVoiceAssistantState {
  readonly work: readonly MatterVoiceWork[];
  readonly notice: "idle-warning" | "reconnecting" | null;
  /** What went wrong with the last turn while the session goes on; gone after a moment. */
  readonly problem: string | null;
  readonly origin: "global" | "thread" | null;
  readonly sessionOpen: boolean;
  /** When this session opened (epoch ms): its captions never show words from an earlier one. */
  readonly openedAt: number;
  readonly inputLevel: number;
  /** Active thread when Voice Mode is launched from inside a thread; null means all workspace. */
  readonly scopedThread: VoiceAssistantThreadScope | null;
  /** Thread that opened the current Voice Mode session, so switching to All workspace is reversible. */
  readonly originThread: VoiceAssistantThreadScope | null;
  /** Set while the desktop's native runtime runs the session; feeds the live latency readout. */
  readonly nativeLatency: NativeVoiceLatency | null;
  /** Push-to-talk over other apps (the hotkey panel), hands-free in the chat. */
  readonly inputMode: "handsfree" | "ptt";
  /** macOS or the browser refused the microphone. */
  readonly micBlocked: boolean;
  /** The user cut in and the reply stopped; cleared by their next words. */
  readonly interrupted: boolean;
  /** A thread launch the spoken "say stop to cancel" window can still stop. */
  readonly pendingLaunch: boolean;
  /** The user paused listening in an open session (not a muted one, and not one still starting). */
  readonly paused: boolean;
  /** The microphone is opening: no words are heard yet, so the session shows Connecting. */
  readonly voiceRoute?: "live" | "takeTurns" | "clip" | null;
  /** Words on their way into the chat, by the id their turn gets here, until its machine has them. */
  readonly sendingWords?: {
    readonly id: string;
    readonly text: string;
    /** The turn the chat's own message for them names. */
    readonly turn?: number;
  } | null;
  readonly connecting: boolean;
  /** No speech-to-text works here (no Deepgram key, no on-device or server speech). */
  readonly voiceInputMissing: boolean;
  /** Where a bot's Talk stands while it waits on the bot's answer; null when it isn't waiting. */
  readonly relayStatus: VoiceRelayProgress | null;
  /**
   * In a bot's Talk, what its chat waits on you for right now (its subagents' requests included,
   * the newest first, an approval before a question); null for nothing.
   */
  readonly relayWaiting: "approval" | "question" | null;
  /**
   * What a bot's Talk leaves on the orb's line after it spoke it: the reply was code, the run
   * ended with no answer to read out (`missing`, or `stopped` when it failed or was interrupted),
   * or the bot is still working past the wait. Stays a moment, or (`timeout`) until that run ends.
   * `unreachable`: words were kept back because a machine the bot has work on did not answer.
   */
  readonly relayNotice: "code" | "missing" | "stopped" | "timeout" | "unreachable" | null;
}

export interface VoiceAssistantHostBridge {
  readonly dictationActive?: () => boolean;
  readonly getWorkspaceContext: () => VoiceWorkspaceContext;
  /** The thread the main window is showing, if any; Voice Mode opens there. */
  readonly getRoutedThread?: () => VoiceAssistantThreadScope | null;
  readonly executeClientAction: (action: VoiceAssistantClientAction) => Promise<void> | void;
  readonly transcribePcm: (pcm16k: Float32Array, sampleRate: 16000) => Promise<string>;
  readonly getApiBaseUrlAndHeaders: () => Promise<VoiceTtsApiConfig> | VoiceTtsApiConfig;
  readonly getMicrophoneId?: () => Promise<string> | string;
  readonly fetchImpl?: typeof fetch;
  readonly createVadCapture?: typeof createHandsFreeVadCapture;
  readonly createFluxCapture?: typeof createDeepgramFluxCapture;
  readonly createTtsPlayer?: typeof createVoiceTtsPlayer;
  readonly createChunkPlayer?: (options: VoiceChunkPlayerOptions) => VoiceChunkPlayer;
  /** Whether any speech-to-text works here; null while that is still unknown. */
  readonly canTranscribe?: () => boolean | null;
}

export type FastPathIntent =
  | {
      readonly kind: "pause-hands-free";
      readonly spokenReply: string;
      readonly displayReply: string;
    }
  | {
      readonly kind: "cancel-speech";
      readonly spokenReply: null;
      readonly displayReply: string;
    };

const BRIEFING_PRIORITY: Record<VoiceBriefingKind, number> = {
  approval: 4,
  question: 3,
  failed: 2,
  limited: 2,
  completed: 1,
};

const PAUSE_HANDS_FREE_PHRASES = new Set([
  "stop listening",
  "pause voice mode",
  "pause listening",
  "mute",
  "mute mic",
  "mute microphone",
  "turn off voice mode",
]);

function normalizeCommandPhrase(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/^[.,!?;:"'()[\]\s]+|[.,!?;:"'()[\]\s]+$/g, "")
    .replace(/\s+/g, " ")
    .replace(/^(hey Matter|ok Matter|okay Matter|Matter)\s+/i, "")
    .replace(/\s+please$/i, "")
    .trim();
}

/** Local commands answered at once: pause listening, and stop what is being said. */
export function tryFastPathIntent(utterance: string): FastPathIntent | null {
  const normalized = normalizeCommandPhrase(utterance);
  if (!normalized) return null;

  if (PAUSE_HANDS_FREE_PHRASES.has(normalized)) {
    return {
      kind: "pause-hands-free",
      spokenReply: "Paused listening.",
      displayReply: "Paused voice mode.",
    };
  }

  if (isVoiceStop(utterance)) {
    return {
      kind: "cancel-speech",
      spokenReply: null,
      displayReply: "Cancelled.",
    };
  }

  return null;
}

function emptyWorkspaceContext(): VoiceWorkspaceContext {
  return {
    activeEnvironmentId: null,
    activeThreadId: null,
    activeRoute: null,
    mainWindowFocused: true,
    composerFocused: false,
    projects: [],
    threads: [],
    pendingApprovals: [],
    pendingQuestions: [],
  };
}

function createInitialState(): VoiceAssistantStoreState {
  return {
    mode: getIslandSettings().voiceAssistant.defaultMode,
    phase: "idle",
    handsFreeActive: false,
    muted: false,
    speaking: false,
    outputLevel: 0,
    inputLevel: 0,
    liveTranscript: "",
    statusLabel: null,
    lastReply: null,
    lastToolResults: [],
    recentTurns: [],
    activeBriefingLabel: null,
    pendingBriefingCount: 0,
    error: null,
    work: [],
    notice: null,
    problem: null,
    origin: null,
    sessionOpen: false,
    openedAt: 0,
    scopedThread: null,
    originThread: null,
    nativeLatency: null,
    inputMode: "handsfree",
    micBlocked: false,
    interrupted: false,
    pendingLaunch: false,
    paused: false,
    connecting: false,
    voiceInputMissing: false,
    relayStatus: null,
    relayWaiting: null,
    relayNotice: null,
  };
}

/**
 * Applies an explicit in-thread Voice Mode scope onto a workspace snapshot so the server always
 * sees the scoped thread as primary context (even when older than the recent-threads window).
 */
export function applyThreadScopeToWorkspaceContext(
  context: VoiceWorkspaceContext,
  scopedThread: VoiceAssistantThreadScope | null,
): VoiceWorkspaceContext {
  if (!scopedThread) return context;
  const matchesScope = (thread: VoiceWorkspaceContext["threads"][number]) =>
    thread.environmentId === scopedThread.environmentId &&
    thread.threadId === scopedThread.threadId;
  const hasScopedThread = context.threads.some(matchesScope);
  const threads = hasScopedThread
    ? context.threads.map((thread) => ({ ...thread, isActive: matchesScope(thread) }))
    : [
        {
          environmentId: scopedThread.environmentId,
          threadId: scopedThread.threadId,
          title: scopedThread.title,
          projectId: null,
          projectTitle: null,
          status: "idle" as const,
          updatedAt: new Date().toISOString(),
          latestUserMessage: null,
          latestAssistantMessage: null,
          isActive: true,
        },
        ...context.threads.map((thread) => ({ ...thread, isActive: false })),
      ];
  return {
    ...context,
    activeEnvironmentId: scopedThread.environmentId,
    activeThreadId: scopedThread.threadId,
    threads,
  };
}

function nextTurnId(): string {
  turnSequence += 1;
  return `va-${Date.now()}-${turnSequence}`;
}

function fallbackBriefingResponse(req: VoiceBriefingRequest): VoiceBriefingResponse {
  const scope = req.projectTitle ? ` in ${req.projectTitle}` : "";
  switch (req.kind) {
    case "approval": {
      const detailSuffix = req.detail ? ` to run ${req.detail}` : "";
      return {
        spokenText: m(
          msg`${{ threadTitle: req.threadTitle }}${{ scope }} needs approval${{ detailSuffix }}. Review it in chat.`,
        ),
        shortLabel: m(msg`Approval: ${{ threadTitle: req.threadTitle }}`),
        expectFollowUp: true,
      };
    }
    case "question": {
      const prompt = req.questionPrompts?.[0];
      const promptSuffix = prompt ? ` ${prompt}` : "";
      return {
        spokenText: m(
          msg`${{ threadTitle: req.threadTitle }}${{ scope }} has a question.${{ promptSuffix }}`,
        ),
        shortLabel: m(msg`Question: ${{ threadTitle: req.threadTitle }}`),
        expectFollowUp: true,
      };
    }
    case "failed": {
      const detailSuffix = req.detail ? ` ${req.detail}` : "";
      return {
        spokenText: m(
          msg`${{ threadTitle: req.threadTitle }}${{ scope }} failed.${{ detailSuffix }}`,
        ),
        shortLabel: m(msg`Failed: ${{ threadTitle: req.threadTitle }}`),
        expectFollowUp: false,
      };
    }
    case "limited":
      return {
        spokenText: m(msg`${{ threadTitle: req.threadTitle }}${{ scope }} hit a usage limit.`),
        shortLabel: m(msg`Limit: ${{ threadTitle: req.threadTitle }}`),
        expectFollowUp: false,
      };
    case "completed": {
      const total = req.count ?? 1;
      const extraCount = total - 1;
      return {
        spokenText:
          extraCount > 0
            ? m(
                msg`${{ threadTitle: req.threadTitle }} and ${{ extraCount: String(extraCount) }} more${{ scope }} finished.`,
              )
            : m(msg`${{ threadTitle: req.threadTitle }}${{ scope }} finished.`),
        shortLabel:
          extraCount > 0
            ? m(msg`${{ count: String(total) }} threads finished`)
            : m(msg`Finished: ${{ threadTitle: req.threadTitle }}`),
        expectFollowUp: false,
      };
    }
  }
}

/** The chat a briefing is about, and the request it announces, if it announces one. */
export interface VoiceBriefingTarget {
  readonly environmentId: string;
  readonly threadId: string;
  readonly requestId: string | null;
}

interface QueuedBriefing {
  readonly request: VoiceBriefingRequest;
  readonly target: VoiceBriefingTarget | null;
  readonly priority: number;
  readonly sequence: number;
}

let state: VoiceAssistantStoreState = createInitialState();
const listeners = new Set<() => void>();
let hostBridge: VoiceAssistantHostBridge | null = null;
let vadCapture: HandsFreeVadCapture | null = null;
let ttsPlayer: VoiceTtsPlayer | null = null;
let activeAbortController: AbortController | null = null;
let activeTurnCounter = 0;
let activeTurnRunning = false;
let activeBriefingRunning = false;
let userSpeaking = false;
let interruption = 0;
let quietUntil = 0;
let resumeAnswer: (() => void) | undefined;

function finishUserSpeech() {
  if (!userSpeaking) return;
  userSpeaking = false;
  quietUntil = Date.now() + 400;
  resumeAnswer?.();
}

async function waitForQuiet(stamp: number, signal: AbortSignal) {
  while (!signal.aborted && stamp === interruption && (userSpeaking || Date.now() < quietUntil)) {
    await new Promise<void>((resolve) => {
      const timer = userSpeaking ? undefined : setTimeout(resolve, quietUntil - Date.now());
      resumeAnswer = () => {
        clearTimeout(timer);
        resolve();
      };
    });
    resumeAnswer = undefined;
  }
}
/**
 * What Talk's bot waits on you for now, as this app shows it: its chat's live requests, or what
 * its run last said.
 */
function talkWaiting(relay: VoiceThreadRelay): VoiceRelayRequest | null {
  const live = relay.waiting();
  if (live) return live;
  return state.relayStatus === "approval" || state.relayStatus === "question"
    ? { kind: state.relayStatus, id: null, asker: null }
    : null;
}

function noteSpeechStart(): void {
  userSpeaking = true;
}

/** A turn heard that ended with no words to hand on: what waited for it to end may speak now. */
function noteSpeechEnd(): void {
  finishUserSpeech();
  void drainBriefingQueue();
}

// A bot's Talk follows what its chat waits on you for, whatever the spoken briefings say: the line
// that a card waits ("Rex needs your OK on the card.") is a safety notice, not a briefing.
let talkWatch: { readonly relay: VoiceThreadRelay; readonly off: () => void } | null = null;
/** The chat Talk is open in. What Talk knows of its requests lasts as long as Talk stays there. */
let talkScopeKey: string | null = null;
/** The request Talk last knew of, to tell a new one from one whose id only just loaded. */
let talkWaitKnown: VoiceRelayRequest | null = null;
/** A new request came in, or words were said to one, and its line is still to be said. */
let talkLineOwed = false;
/** Words were kept back because the bot's host could not check a linked machine: say so once. */
let talkUnreachableOwed = false;
/** Counts Talk's sessions: what a send of an earlier one comes back with is not this one's news. */
let talkSession = 0;
/** The request ids this app shows waiting, and those it saw stop waiting. */
let talkShownIds = new Set<string>();
let talkResolvedIds = new Set<string>();
/** Requests whose line Talk owed or said, by id: one back on top after a newer one is no news. */
let talkAnnounced = new Set<string>();
/** The request whose line is being said; the line stops if that request stops waiting. */
let talkLineFor: VoiceRelayRequest | null = null;
/** When each card Talk saw was up (epoch ms; `to` null while it still is), newest last. */
let talkWaitSpans: Array<{ readonly from: number; to: number | null }> = [];
const TALK_WAIT_SPANS_KEPT = 20;

let pinnedSpeech: Pick<VoiceThreadRelay, "voice" | "apiConfig"> | null = null;
function talkRelay(): VoiceThreadRelay | null {
  return voiceThreadRelay(state.sessionOpen ? state.scopedThread : null);
}

/** Whether a card was up at any moment in which words begun in [from, to] may have started. */
function talkCardWasUp(from: number, to: number): boolean {
  return talkWaitSpans.some((span) => span.from <= to && (span.to === null || span.to >= from));
}

function resetTalkRequests(): void {
  talkWaitKnown = null;
  talkLineOwed = false;
  talkUnreachableOwed = false;
  talkSession += 1;
  talkShownIds = new Set();
  talkResolvedIds = new Set();
  talkWaitSpans = [];
  talkAnnounced = new Set();
}

/** Follows the relay of the chat Talk is open in, for as long as it is open there. */
function syncTalkWatch(): void {
  const scope = state.sessionOpen ? state.scopedThread : null;
  const key = scope ? `${scope.environmentId}\u0000${scope.threadId}` : null;
  const relay = talkRelay();
  if (key !== talkScopeKey) {
    pinnedSpeech = relay ? { voice: relay.voice, apiConfig: relay.apiConfig } : null;
    talkScopeKey = key;
    resetTalkRequests();
  }
  // The chat's relay registering again (its page re-rendered, its voice changed) keeps what Talk
  // knew of its requests.
  if (talkWatch && talkWatch.relay !== relay) {
    talkWatch.off();
    talkWatch = null;
  }
  if (relay && !talkWatch) talkWatch = { relay, off: relay.watchWaiting(syncTalkWaiting) };
  syncTalkWaiting();
}

/** Notes what Talk's chat waits on now; a request new since the last look owes its line. */
function syncTalkWaiting(): void {
  // Between one relay of the chat and the next, nothing is known to change.
  const shown = talkWatch ? talkWaiting(talkWatch.relay) : null;
  if (talkWatch) {
    const ids = new Set(talkWatch.relay.waitingIds());
    for (const id of talkShownIds) if (!ids.has(id)) talkResolvedIds.add(id);
    talkShownIds = ids;
  }
  const now = shown;
  const cleared = state.relayWaiting !== null && now === null;
  if (state.relayWaiting !== (now?.kind ?? null)) emit({ relayWaiting: now?.kind ?? null });
  if (!talkWatch) return;
  // A card was up while the relay showed one: in this app, or on a linked machine by its host.
  const span = talkWaitSpans.at(-1);
  if (shown === null) {
    if (span?.to === null) span.to = Date.now();
  } else if (!span || span.to !== null) {
    talkWaitSpans = [
      ...talkWaitSpans.slice(1 - TALK_WAIT_SPANS_KEPT),
      { from: Date.now(), to: null },
    ];
  }
  if (now === null) {
    talkWaitKnown = null;
    talkLineOwed = false;
    // The bot works again: its silence counts from here.
    if (cleared) armRelayUpdate(RELAY_UPDATE_MS);
  } else {
    if (talkRequestIsNews(now)) talkLineOwed = true;
    if (now.id !== null) talkAnnounced.add(now.id);
    talkWaitKnown = now;
  }
  // A line about a request answered or replaced meanwhile stops, even before its sound arrives.
  if (talkLineFor && !sameTalkRequest(talkLineFor, now)) {
    talkLineFor = null;
    ttsPlayer?.stop();
  }
  if (talkLineOwed) void drainBriefingQueue();
}

/**
 * Whether `now` owes a line: a request Talk hasn't announced. An id that only just loaded is the
 * request Talk knew without one; one known only to the summaries after a known one is another.
 */
function talkRequestIsNews(now: VoiceRelayRequest): boolean {
  const known = talkWaitKnown;
  if (now.id !== null) {
    return !talkAnnounced.has(now.id) && !(known?.kind === now.kind && known.id === null);
  }
  return known === null || known.kind !== now.kind || known.id !== null;
}

/** Whether `now` may still be the request `line` is about. */
function sameTalkRequest(line: VoiceRelayRequest, now: VoiceRelayRequest | null): boolean {
  return now !== null && now.kind === line.kind && (line.id === null || now.id === line.id);
}

/** The request Talk's line is about; its id is null until the app has loaded it. */
export function talkWaitingRequest(): VoiceRelayRequest | null {
  return talkWaitKnown;
}

/** Whether Talk can speak now: its microphone isn't opening, and nothing else is heard or said. */
function canSpeakTalkLine(): boolean {
  return (
    !state.connecting &&
    !openCueDeferred &&
    !activeTurnRunning &&
    !activeBriefingRunning &&
    !userSpeaking &&
    state.phase !== "transcribing" &&
    !state.speaking
  );
}

/**
 * Says the owed line once, for the newest request still waiting; one answered meanwhile goes
 * unsaid. Every reminder takes this one path, so two causes of it never say it twice.
 */
async function sayOwedTalkLine(): Promise<void> {
  const relay = talkWatch?.relay;
  if (!(talkLineOwed || talkUnreachableOwed) || !relay || !canSpeakTalkLine()) return;
  // Why the last words were kept back is said first; a card's line follows on the next turn.
  const unreachable = talkUnreachableOwed;
  talkUnreachableOwed = false;
  if (!unreachable) talkLineOwed = false;
  const now = unreachable ? null : (talkWaiting(relay) ?? talkWaitKnown);
  if (!unreachable && !now) return;
  activeBriefingRunning = true;
  talkLineFor = now;
  try {
    await speakForRelay(
      relay,
      now ? talkWaitLine(now.kind, relay.name) : relayNoticeText("unreachable", relay.name),
    );
  } finally {
    talkLineFor = null;
    activeBriefingRunning = false;
    void drainBriefingQueue();
  }
}

/** Words that reached nobody: they stay in the chat, marked Not sent, on this device only. */
function keepUnsentWords(text: string, id?: string, cut?: true): void {
  appendTurn({ role: "user", text, unsent: true, cut }, id);
  emit({ liveTranscript: "" });
}

/** The last finished words, and so what a turn that is no longer current gave way to. */
let latestUtterance = "";
let turnSequence = 0;
let briefingSequence = 0;
let briefingQueue: QueuedBriefing[] = [];
let activeReply: VoiceChunkPlayer | null = null;
let replyHoldTimer: ReturnType<typeof setTimeout> | null = null;
let turnStreamUnsupported = false;
// A bot's Talk: the wait on the bot's answer to the last words sent, which outlives the turn so
// approvals, briefings and new words can be heard meanwhile.
const relayJobs = new Map<AbortController, VoiceRelayProgress>();
let answers = Promise.resolve();
let captureEpoch = 0;
export function voiceCaptureEpoch() {
  return captureEpoch;
}
let relayWatch: AbortController | null = null;
let relayUpdateTimer: ReturnType<typeof setTimeout> | null = null;
// The wait whose bot has yet to be said to be still working, and the relay that says it.
let relayUpdateFor: { readonly watch: AbortController; readonly relay: VoiceThreadRelay } | null =
  null;
// The run a timed-out wait still follows, to take its notice down when the answer lands.
const lateJobs = new Set<AbortController>();
let relayNoticeWatch: AbortController | null = null;
// A bot's Talk cues "ready" once the microphone is live, not when the session opens.
let openCueDeferred = false;
// Bumps when hands-free stops, so a transcript still on its way from before End is dropped.
let handsFreeSession = 0;

const RELAY_NOTICE_MS = 6000;
let relayNoticeTimer: ReturnType<typeof setTimeout> | null = null;

function setRelayNotice(
  notice: VoiceAssistantStoreState["relayNotice"],
  watch: AbortController | null = null,
): void {
  relayNoticeWatch = watch;
  if (relayNoticeTimer !== null) clearTimeout(relayNoticeTimer);
  // "The code is in the chat." is said once and then makes room for "Listening" again; only the
  // timeout's line stays, until its run ends.
  relayNoticeTimer =
    notice === null || notice === "timeout"
      ? null
      : setTimeout(() => setRelayNotice(null), RELAY_NOTICE_MS);
  if (state.relayNotice !== notice) emit({ relayNotice: notice });
}

function emit(patch: Partial<VoiceAssistantStoreState>): void {
  if (patch.sessionOpen && !state.sessionOpen)
    patch = { lastReply: null, ...patch, openedAt: Date.now() };
  if (patch.sessionOpen !== undefined && patch.origin === undefined)
    patch = { ...patch, origin: patch.sessionOpen ? "thread" : null };
  if (patch.speaking === false && state.speaking) spokenAloudEndedAt = Date.now();
  // A pending launch keeps its line on screen while it plays, so Cancel says what it stops.
  if (patch.statusLabel === null && (patch.pendingLaunch ?? state.pendingLaunch))
    patch = { ...patch, statusLabel: state.statusLabel };
  if (
    (patch.sessionOpen !== undefined && patch.sessionOpen !== state.sessionOpen) ||
    (patch.scopedThread !== undefined &&
      (patch.scopedThread?.environmentId !== state.scopedThread?.environmentId ||
        patch.scopedThread?.threadId !== state.scopedThread?.threadId))
  )
    captureEpoch++;
  if (patch.handsFreeActive === false) {
    patch = { ...patch, connecting: false, work: [], notice: null, problem: null };
    releaseDesktopInput?.();
    releaseDesktopInput = undefined;
    releaseLease?.();
    releaseLease = undefined;
  }
  if (patch.lastReply) patch = { ...patch, lastReply: withoutSpeechTags(patch.lastReply) };
  // New words move on from the last problem.
  if (patch.liveTranscript) patch = { problem: null, ...patch };
  state = { ...state, ...patch };
  if (patch.sessionOpen !== undefined || patch.recentTurns || patch.liveTranscript || patch.work)
    armIdleEnd();
  if (patch.sessionOpen !== undefined || patch.scopedThread !== undefined) syncTalkWatch();
  else if (patch.relayStatus !== undefined) syncTalkWaiting();
  for (const listener of listeners) listener();
}
// A bot's page registers its relay as it mounts, which can be after Talk opened in its chat.
subscribeVoiceThreadRelays(syncTalkWatch);

/** A session nobody has spoken in for this long ends itself, so a forgotten mic never stays open. */
const VOICE_IDLE_END_MS = 10 * 60_000;
let idleEndTimer: ReturnType<typeof setTimeout> | null = null;

function armIdleEnd(): void {
  if (idleEndTimer) clearTimeout(idleEndTimer);
  idleEndTimer = null;
  if (!state.sessionOpen) return;
  idleEndTimer = setTimeout(() => {
    idleEndTimer = null;
    if (!state.sessionOpen) return;
    // A long run in the chat still owes its reply.
    const { scopedThread } = state;
    const owed =
      state.relayStatus === "working" ||
      state.relayStatus === "answer" ||
      state.work.some(
        (job) =>
          job.threadId === scopedThread?.threadId &&
          (job.status === "running" || job.status === "queued"),
      );
    if (state.speaking || userSpeaking || owed) {
      armIdleEnd();
      return;
    }
    endIdleSession();
  }, VOICE_IDLE_END_MS);
}

function endIdleSession(): void {
  setVoiceModeOpen(false);
  toastManager.add({
    type: "info",
    title: m(msg("Voice Mode ended after 10 minutes without talking.")),
  });
}

function isMicPermissionError(error: unknown): boolean {
  return (
    error instanceof Error && (error.name === "NotAllowedError" || error.name === "SecurityError")
  );
}

function appendTurn(
  turn: Omit<IslandVoiceAssistantTurn, "id" | "timestamp">,
  id = nextTurnId(),
): string {
  const entry: IslandVoiceAssistantTurn = {
    id,
    timestamp: Date.now(),
    ...turn,
    text: turn.role === "user" ? turn.text : withoutSpeechTags(turn.text),
  };
  const nextTurns = [...state.recentTurns, entry].slice(-MAX_RECENT_TURNS);
  emit({ recentTurns: nextTurns });
  return entry.id;
}

/** Your newest words, unless the native runtime already took them up as a turn. */
function newestUnnumberedTurn(): IslandVoiceAssistantTurn | undefined {
  const said = state.recentTurns.findLast((turn) => turn.role === "user");
  return said?.nativeTurn === undefined ? said : undefined;
}

/**
 * The desktop's native runtime runs the session, unless the chat in scope relays to its own agent
 * (a bot's Talk): its turns must reach that chat, so it keeps the browser pipeline.
 */
let pinnedNative: ReturnType<typeof nativeVoiceRuntime> = null;
function sessionNative() {
  if (pinnedNative) return pinnedNative;
  if (
    vadCapture ||
    (state.scopedThread && state.scopedThread.environmentId !== readPrimaryEnvironmentId())
  )
    return null;
  return voiceThreadRelay(state.scopedThread) ? null : nativeVoiceRuntime();
}

export function getVoiceApiConfig(): Promise<VoiceTtsApiConfig> | VoiceTtsApiConfig {
  return getApiConfig();
}

function getApiConfig(): Promise<VoiceTtsApiConfig> | VoiceTtsApiConfig {
  if (hostBridge) return hostBridge.getApiBaseUrlAndHeaders();
  return { baseUrl: "", headers: {} };
}

export function getVoiceFetchOverride(): typeof fetch | undefined {
  return hostBridge?.fetchImpl;
}

/** Speech comes from the bot's host during its Talk, where its voice was chosen and previewed. */
function speechApiConfig(): Promise<VoiceTtsApiConfig> | VoiceTtsApiConfig {
  const relay = voiceThreadRelay(state.sessionOpen ? state.scopedThread : null);
  return (pinnedSpeech ?? relay)?.apiConfig ?? getApiConfig();
}

function ensureTtsPlayer(): VoiceTtsPlayer {
  if (ttsPlayer) return ttsPlayer;
  const factory = hostBridge?.createTtsPlayer ?? createVoiceTtsPlayer;
  ttsPlayer = factory({
    getApiConfig: speechApiConfig,
    ...(hostBridge?.fetchImpl ? { fetchImpl: hostBridge.fetchImpl } : {}),
    onOutputLevel: (level) => {
      if (state.outputLevel === level) return;
      emit({ outputLevel: level });
    },
    onSpeakingChange: (speaking) => {
      vadCapture?.setSpeakingDuck(speaking);
      if (state.speaking !== speaking) {
        emit({ speaking });
      }
    },
  });
  return ttsPlayer;
}

function idlePhaseForMode(): IslandVoiceAssistantState["phase"] {
  // Waiting on a bot that works, or on its answer to land, the orb keeps thinking between
  // everything else it says.
  if (relayWatch !== null && (state.relayStatus === "working" || state.relayStatus === "answer")) {
    return "thinking";
  }
  return state.handsFreeActive ? "listening" : "idle";
}

function buildHistoryForRequest(): ReadonlyArray<VoiceAssistantHistoryMessage> {
  return state.recentTurns
    .filter((turn) => !turn.unsent)
    .map((turn) => ({
      role: turn.role === "user" ? "user" : "assistant",
      text: turn.text,
      ...(turn.toolResults && turn.toolResults.length > 0
        ? { toolSummary: turn.toolResults.map((r) => `${r.tool}: ${r.summary}`).join("; ") }
        : {}),
    }));
}

function shouldSpeakReply(
  spokenReply: string,
  route: VoiceAssistantTurnResponse["route"],
  effectiveMode: VoiceAssistantInteractionMode,
  speakOverride?: boolean,
): boolean {
  if (!spokenReply.trim()) return false;
  const voiceSettings = getIslandSettings().voiceAssistant;
  if (voiceSettings.ttsProvider === "off") return false;
  if (speakOverride !== undefined) return speakOverride;
  if (route === "dictation") return false;
  return (
    effectiveMode === "voice-mode" || effectiveMode === "assistant" || voiceSettings.speakReplies
  );
}

/** Provider-specific speak fields: ElevenLabs uses its own voice id, model, and voice settings. */
export function buildVoiceSpeakOptions(
  settings: VoiceAssistantSettings,
): Omit<VoiceSpeakRequest, "text"> {
  const elevenlabsVoiceSettings = {
    stability: settings.elevenlabsStability,
    similarityBoost: settings.elevenlabsSimilarityBoost,
    style: settings.elevenlabsStyle,
    speed: settings.elevenlabsSpeed,
    useSpeakerBoost: settings.elevenlabsUseSpeakerBoost,
  };
  if (settings.ttsProvider === "elevenlabs") {
    return {
      provider: "elevenlabs",
      voice: settings.elevenlabsCustomVoiceId || settings.elevenlabsVoice,
      model: settings.elevenlabsModel,
      speed: settings.ttsSpeed,
      elevenlabsVoiceSettings,
    };
  }
  return {
    provider: settings.ttsProvider,
    ...(settings.ttsVoice ? { voice: settings.ttsVoice } : {}),
    ...(settings.ttsProvider === "auto"
      ? { model: settings.elevenlabsModel, elevenlabsVoiceSettings }
      : {}),
    speed: settings.ttsSpeed,
  };
}

/**
 * Server defaults for clients that send no provider (the iPhone app). The Deepgram voice is
 * only sent when ttsVoice is a Deepgram voice, so an OpenAI or macOS pick doesn't clear it.
 */
export function buildServerTtsPreferences(
  settings: VoiceAssistantSettings,
): Partial<VoiceServerTtsPreferences> {
  const deepgramVoice =
    settings.ttsProvider === "auto" || settings.ttsProvider === "deepgram"
      ? settings.ttsVoice.startsWith("aura-2-") || settings.ttsVoice === ""
        ? { deepgramVoice: settings.ttsVoice }
        : {}
      : {};
  return {
    ttsProvider: settings.ttsProvider,
    elevenlabsModel: settings.elevenlabsModel,
    elevenlabsVoice: settings.elevenlabsVoice,
    customVoiceId: settings.elevenlabsCustomVoiceId,
    customVoiceName: settings.elevenlabsCustomVoiceId ? settings.elevenlabsCustomVoiceName : "",
    stability: settings.elevenlabsStability,
    similarityBoost: settings.elevenlabsSimilarityBoost,
    style: settings.elevenlabsStyle,
    speed: settings.elevenlabsSpeed,
    useSpeakerBoost: settings.elevenlabsUseSpeakerBoost,
    ...deepgramVoice,
  };
}

export async function syncVoiceTtsPreferencesToServer(
  apiConfig: VoiceTtsApiConfig,
  settings: VoiceAssistantSettings = getIslandSettings().voiceAssistant,
  fetchImpl?: typeof fetch,
): Promise<VoiceServerTtsPreferences | null> {
  try {
    const response = await matterApiFetch(
      asMatterApiConfig(apiConfig),
      "/api/mattr/voice-assistant/config",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(buildServerTtsPreferences(settings)),
        ...(fetchImpl ? { fetchImpl } : {}),
      },
    );
    if (!response.ok) return null;
    return (await response.json()) as VoiceServerTtsPreferences;
  } catch {
    return null;
  }
}

/** A bot's own voice wins over Voice Mode's: always ElevenLabs, with the user's tuning. */
export function buildRelaySpeakOptions(
  settings: VoiceAssistantSettings,
  voice: string | null,
): Omit<VoiceSpeakRequest, "text"> {
  if (voice === null || settings.ttsProvider === "off") return buildVoiceSpeakOptions(settings);
  return buildVoiceSpeakOptions({
    ...settings,
    ttsProvider: "elevenlabs",
    elevenlabsVoice: voice,
    elevenlabsCustomVoiceId: "",
    elevenlabsCustomVoiceName: "",
  });
}

async function speakText(text: string, voice: string | null = null): Promise<void> {
  const trimmed = text.trim();
  if (!trimmed) return;
  const voiceSettings = getIslandSettings().voiceAssistant;
  if (voiceSettings.ttsProvider === "off") return;

  const player = ensureTtsPlayer();
  startSpeakingAloud(trimmed);
  emit({ phase: "speaking", speaking: true });
  vadCapture?.setSpeakingDuck(true);
  try {
    const played = await player.speak({
      text: trimmed,
      ...buildRelaySpeakOptions(voiceSettings, voice),
    });
    if (played === "failed")
      noteProblem(m(msg("Couldn't say that aloud. It's in the chat to read.")));
  } finally {
    vadCapture?.setSpeakingDuck(false);
    if (state.speaking || state.outputLevel !== 0) {
      emit({ speaking: false, outputLevel: 0 });
    }
  }
}

/** One line of the server's `/turn-stream` NDJSON, mirrored from `apps/server/src/voiceAssistant`. */
type VoiceTurnStreamEvent =
  | {
      readonly type: "tool_result";
      readonly toolCalls: ReadonlyArray<VoiceAssistantToolResult>;
      readonly actions: ReadonlyArray<VoiceAssistantClientAction>;
    }
  | { readonly type: "text_delta"; readonly text: string }
  | {
      readonly type: "audio_chunk";
      readonly seq: number;
      readonly text: string;
      readonly contentType: string;
      readonly audioBase64: string;
    }
  | {
      readonly type: "done";
      readonly reply: string;
      readonly displayReply: string;
      readonly route: VoiceAssistantTurnResponse["route"];
      readonly expectFollowUp: boolean;
      readonly actions: ReadonlyArray<VoiceAssistantClientAction>;
      readonly toolCalls: ReadonlyArray<VoiceAssistantToolResult>;
    }
  | { readonly type: "error"; readonly message: string };

const TURN_STREAM_EVENT_TYPES = new Set([
  "tool_result",
  "text_delta",
  "audio_chunk",
  "done",
  "error",
]);

function parseTurnStreamLine(line: string): VoiceTurnStreamEvent | null {
  const trimmed = line.trim();
  if (!trimmed) return null;
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (
      typeof parsed === "object" &&
      parsed !== null &&
      TURN_STREAM_EVENT_TYPES.has((parsed as { readonly type?: unknown }).type as string)
    ) {
      return parsed as VoiceTurnStreamEvent;
    }
  } catch {}
  return null;
}

function decodeBase64Bytes(data: string): Uint8Array {
  const binary = atob(data);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

/** Plays streamed reply sentences back to back; `done` settles once `end()`ed audio drains. */
export interface VoiceChunkPlayer {
  readonly done: Promise<"finished" | "stopped">;
  enqueue(bytes: Uint8Array, contentType: string): void;
  end(): void;
  pause(): void;
  resume(): void;
  stop(): void;
}

export interface VoiceChunkPlayerOptions {
  readonly onOutputLevel: (level: number) => void;
}

/** Decodes each sentence as it arrives and schedules it right after the previous one. */
function createWebAudioChunkPlayer(options: VoiceChunkPlayerOptions): VoiceChunkPlayer {
  const lease = openVoicePlayback();
  if (lease === null) throw new Error("AudioContext is unavailable.");
  const ctx = lease.context;
  const analyser = ctx.createAnalyser();
  analyser.fftSize = 256;
  analyser.connect(ctx.destination);
  const timeData = new Uint8Array(analyser.fftSize);
  const sources = new Set<AudioBufferSourceNode>();
  let chain: Promise<void> = Promise.resolve();
  let nextStart = 0;
  let drained = false;
  let settled = false;
  let held = false;
  let meter: ReturnType<typeof setInterval> | null = null;
  const { promise: done, resolve } = Promise.withResolvers<"finished" | "stopped">();

  const settle = (outcome: "finished" | "stopped") => {
    if (settled) return;
    settled = true;
    if (meter !== null) clearInterval(meter);
    meter = null;
    options.onOutputLevel(0);
    analyser.disconnect();
    lease.release();
    resolve(outcome);
  };
  const maybeFinish = () => {
    if (drained && sources.size === 0) settle("finished");
  };
  const startMeter = () => {
    if (meter !== null) return;
    let smoothed = 0;
    meter = setInterval(() => {
      analyser.getByteTimeDomainData(timeData);
      let energy = 0;
      for (const sample of timeData) energy += ((sample - 128) / 128) ** 2;
      smoothed = smoothed * 0.6 + Math.min(1, Math.sqrt(energy / timeData.length) * 3.8) * 0.4;
      options.onOutputLevel(smoothed);
    }, 50);
  };

  return {
    done,
    enqueue(bytes) {
      if (settled || drained) return;
      const decoding = ctx.decodeAudioData(bytes.slice().buffer).catch(() => null);
      chain = chain.then(async () => {
        const running = await lease.ready;
        // Sound the browser blocks never plays, so its turn ends instead of waiting on it.
        if (!running && !held) settle("stopped");
        const buffer = await decoding;
        if (!buffer || settled) return;
        const source = ctx.createBufferSource();
        source.buffer = buffer;
        source.connect(analyser);
        const when = Math.max(ctx.currentTime + 0.02, nextStart);
        source.start(when);
        nextStart = when + buffer.duration;
        sources.add(source);
        startMeter();
        source.onended = () => {
          sources.delete(source);
          maybeFinish();
        };
      });
    },
    end() {
      chain = chain.then(() => {
        drained = true;
        maybeFinish();
      });
    },
    pause() {
      if (settled) return;
      held = true;
      void ctx.suspend().catch(() => undefined);
    },
    resume() {
      if (settled) return;
      held = false;
      void ctx.resume().catch(() => undefined);
    },
    stop() {
      for (const source of sources) {
        source.onended = null;
        try {
          source.stop(0);
        } catch {}
      }
      sources.clear();
      settle("stopped");
    },
  };
}

const COMMAND_WORDS = new Set([
  "stop",
  "wait",
  "hold",
  "cancel",
  "pause",
  "hey",
  "quiet",
  "enough",
  "shush",
]);

const spokenWords = (text: string) =>
  text
    .toLowerCase()
    .split(/[^\p{L}\p{N}']+/u)
    .filter((word) => word.length > 0);

/**
 * `text` without the echo of `speaking` (its own sound back through the mic) at its start and
 * end: a run of two words or more that runs, in order, inside it. Words said over the reply come
 * after its echo, or before it. Unchanged when it holds no such run.
 */
export function withoutEcho(text: string, speaking: string): string {
  const said = ` ${spokenWords(speaking).join(" ")} `;
  const trimmed = text.trim();
  // Words by their place in the text, so punctuation between two ("file—wait") splits them too.
  const words = [...trimmed.matchAll(/[\p{L}\p{N}']+/gu)];
  const heard = (from: number, to: number) =>
    said.includes(
      ` ${words
        .slice(from, to)
        .flatMap((word) => spokenWords(word[0]))
        .join(" ")} `,
    );
  let start = 0;
  for (let end = 2; end <= words.length && heard(0, end); end++) start = end;
  let stop = words.length;
  for (let from = words.length - 2; from >= start && heard(from, words.length); from--) stop = from;
  if (start === 0 && stop === words.length) return trimmed;
  if (start >= stop) return "";
  const last = words[stop - 1]!;
  const after = last.index + last[0].length;
  const end =
    stop === words.length
      ? trimmed.length
      : after + (/^[^\p{L}\p{N}\s']*/u.exec(trimmed.slice(after))?.[0].length ?? 0);
  return trimmed.slice(words[start]!.index, end);
}

/**
 * Barge-in needs real speech: two words, or one command word like "stop" or "wait", besides the
 * echo of `speaking` (what is being said aloud right now), which interrupts nothing.
 */
export function confirmsSpokenInterruption(text: string, speaking = ""): boolean {
  const words = spokenWords(withoutEcho(text, speaking));
  if (words.length < 2) return words.some((word) => COMMAND_WORDS.has(word));
  return true;
}

/**
 * What of `text` is sent once the echo of `speaking` is taken out: nothing unless two words or
 * more are left (a lone "wait" after the echo cuts the reply but is no message).
 */
export function echoRemainder(text: string, speaking: string): string {
  const rest = withoutEcho(text, speaking);
  return rest !== text.trim() && spokenWords(rest).length < 2 ? "" : rest;
}

/** The text being said aloud, for telling its echo from someone speaking over it. */
let spokenAloud = "";
/** When that speech stopped (epoch ms): Flux can finish an echo's text only after it. */
let spokenAloudEndedAt = 0;
/** What was said just before, whose echo may trail into the next speech, until `echoCarryUntil`. */
let spokenBefore = "";
let echoCarryUntil = 0;
/** How long speech that ended still counts as echo, from when it ended. */
const ECHO_CARRY_MS = 3_000;

function startSpeakingAloud(text: string): void {
  spokenBefore = spokenAloud;
  echoCarryUntil = spokenAloudEndedAt + ECHO_CARRY_MS;
  spokenAloud = text;
}

/** What words heard now may be the echo of. */
function echoSource(): string {
  return Date.now() < echoCarryUntil ? `${spokenBefore} ${spokenAloud}` : spokenAloud;
}

const SUSTAINED_SPEECH_MS = 420;
const MAX_SPEECH_GAP_MS = 140;

/**
 * True when the clip holds at least 420 ms of voiced energy (gaps up to 140 ms allowed), so a
 * car door, cough or keyboard clack picked up while the reply plays never counts as a turn.
 */
export function hasSustainedSpeech(pcm: Float32Array, sampleRate = 16_000): boolean {
  const frameSize = Math.round(sampleRate * 0.02);
  const levels: number[] = [];
  for (let start = 0; start + frameSize <= pcm.length; start += frameSize) {
    let energy = 0;
    for (let index = start; index < start + frameSize; index += 1) {
      energy += (pcm[index] ?? 0) ** 2;
    }
    levels.push(Math.sqrt(energy / frameSize));
  }
  if (levels.length === 0) return false;
  const floor = [...levels].toSorted((a, b) => a - b)[Math.floor(levels.length * 0.1)] ?? 0;
  const threshold = Math.max(0.025, floor * 2.6 + 0.008);
  let runMs = 0;
  let gapMs = 0;
  for (const level of levels) {
    if (level >= threshold) {
      runMs += 20 + gapMs;
      gapMs = 0;
      if (runMs >= SUSTAINED_SPEECH_MS) return true;
    } else if (runMs > 0) {
      gapMs += 20;
      if (gapMs > MAX_SPEECH_GAP_MS) {
        runMs = 0;
        gapMs = 0;
      }
    }
  }
  return false;
}

const FALSE_INTERRUPTION_MS = 900;
const VAD_HOLD_SAFETY_MS = 6_000;

function holdReply(timeoutMs: number): void {
  if (replyHoldTimer !== null) clearTimeout(replyHoldTimer);
  activeReply?.pause();
  emit({ outputLevel: 0 });
  replyHoldTimer = setTimeout(releaseReplyHold, timeoutMs);
}

/** A false interruption: the reply picks up where it paused. */
function releaseReplyHold(): void {
  if (replyHoldTimer === null) return;
  clearTimeout(replyHoldTimer);
  replyHoldTimer = null;
  activeReply?.resume();
}

function stopActiveReply(): void {
  if (replyHoldTimer !== null) clearTimeout(replyHoldTimer);
  replyHoldTimer = null;
  const reply = activeReply;
  activeReply = null;
  reply?.stop();
}

function suppressOverlap(startedAt = Date.now()) {
  return (
    !getIslandSettings().voiceAssistant.bargeInEnabled &&
    (state.speaking || (spokenAloudEndedAt > 0 && startedAt < spokenAloudEndedAt + 600))
  );
}
function replyGuardActive(): boolean {
  return (
    (state.speaking || replyHoldTimer !== null) && getIslandSettings().voiceAssistant.bargeInEnabled
  );
}

function streamSpeakOptions(
  mode: VoiceAssistantInteractionMode,
  speakOverride: boolean | undefined,
): Omit<VoiceSpeakRequest, "text"> | null {
  const settings = getIslandSettings().voiceAssistant;
  if (settings.ttsProvider === "off" || settings.ttsProvider === "browser") return null;
  if (speakOverride === false) return null;
  if (
    speakOverride === undefined &&
    mode !== "voice-mode" &&
    mode !== "assistant" &&
    !settings.speakReplies
  ) {
    return null;
  }
  return buildVoiceSpeakOptions(settings);
}

interface TurnRequestResult {
  readonly response: VoiceAssistantTurnResponse;
  /** Client actions already ran as they streamed in. */
  readonly actionsApplied: boolean;
  /** Set when the server streamed reply audio; resolves when it finished or was cut off. */
  readonly reply: VoiceChunkPlayer | null;
}

async function postTurn(
  path: string,
  apiConfig: VoiceTtsApiConfig,
  body: unknown,
  signal: AbortSignal,
): Promise<Response> {
  try {
    return await matterApiFetch(asMatterApiConfig(apiConfig), path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal,
      ...(hostBridge?.fetchImpl ? { fetchImpl: hostBridge.fetchImpl } : {}),
    });
  } catch (error) {
    // fetch rejects with a bare "Failed to fetch" TypeError when the server is unreachable.
    if (signal.aborted || !(error instanceof TypeError)) throw error;
    throw new Error(m(msg("Couldn't reach the voice assistant. Check your connection.")), {
      cause: error,
    });
  }
}

async function failedTurn(response: Response): Promise<never> {
  const errorText = await response.text().catch(() => "");
  throw new Error(errorText || `Voice assistant request failed (${response.status}).`);
}

/**
 * Runs a turn over `/turn-stream`, playing sentences as they are synthesized. Older servers
 * (404/405) are remembered and get the plain `/turn` request instead.
 */
async function requestTurn(input: {
  readonly apiConfig: VoiceTtsApiConfig;
  readonly payload: VoiceAssistantTurnRequest;
  readonly speak: Omit<VoiceSpeakRequest, "text"> | null;
  readonly signal: AbortSignal;
  readonly isCurrent: () => boolean;
}): Promise<TurnRequestResult> {
  if (!turnStreamUnsupported) {
    const response = await postTurn(
      "/api/mattr/voice-assistant/turn-stream",
      input.apiConfig,
      { ...input.payload, speak: input.speak },
      input.signal,
    );
    if (response.status === 404 || response.status === 405) {
      turnStreamUnsupported = true;
    } else {
      if (!response.ok) return failedTurn(response);
      const contentType = response.headers.get("content-type") ?? "";
      if (!contentType.includes("ndjson") || !response.body) {
        return {
          response: (await response.json()) as VoiceAssistantTurnResponse,
          actionsApplied: false,
          reply: null,
        };
      }
      return readTurnStream(response.body, input);
    }
  }
  const response = await postTurn(
    "/api/mattr/voice-assistant/turn",
    input.apiConfig,
    input.payload,
    input.signal,
  );
  if (!response.ok) return failedTurn(response);
  return {
    response: (await response.json()) as VoiceAssistantTurnResponse,
    actionsApplied: false,
    reply: null,
  };
}

async function readTurnStream(
  body: ReadableStream<Uint8Array>,
  input: { readonly signal: AbortSignal; readonly isCurrent: () => boolean },
): Promise<TurnRequestResult> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  const cancel = () => void reader.cancel().catch(() => undefined);
  input.signal.addEventListener("abort", cancel, { once: true });
  let reply: VoiceChunkPlayer | null = null;
  let actionsApplied = false;
  let done: Extract<VoiceTurnStreamEvent, { readonly type: "done" }> | null = null;
  // Speech may fail while the answer still comes; only a stream without one is a failed turn.
  let failure: string | null = null;
  const pendingEvents: VoiceTurnStreamEvent[] = [];

  const handle = async (event: VoiceTurnStreamEvent) => {
    if (!input.isCurrent()) return;
    switch (event.type) {
      case "tool_result":
        if (event.actions.length > 0) {
          actionsApplied = true;
          emit({ phase: "acting", statusLabel: m(msg("Working")) });
          for (const action of event.actions) {
            if (!input.isCurrent()) return;
            await runClientAction(action);
          }
        }
        return;
      case "audio_chunk": {
        if (!reply) {
          const factory = hostBridge?.createChunkPlayer ?? createWebAudioChunkPlayer;
          reply = factory({
            onOutputLevel: (level) => {
              if (state.outputLevel !== level && replyHoldTimer === null) {
                emit({ outputLevel: level });
              }
            },
          });
          activeReply = reply;
          startSpeakingAloud("");
          vadCapture?.setSpeakingDuck(true);
          emit({ phase: "speaking", speaking: true, statusLabel: null });
        }
        spokenAloud += ` ${event.text}`;
        reply.enqueue(decodeBase64Bytes(event.audioBase64), event.contentType);
        return;
      }
      case "done":
        done = event;
        return;
      case "error":
        failure = event.message;
        return;
      case "text_delta":
        return;
    }
  };

  try {
    let buffer = "";
    for (;;) {
      const { value, done: finished } = await reader.read();
      buffer += finished ? decoder.decode() : decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = finished ? "" : (lines.pop() ?? "");
      for (const line of lines) {
        const event = parseTurnStreamLine(line);
        if (event) pendingEvents.push(event);
      }
      while (pendingEvents.length > 0) await handle(pendingEvents.shift()!);
      if (finished) break;
    }
  } catch (error) {
    (reply as VoiceChunkPlayer | null)?.stop();
    throw error;
  } finally {
    input.signal.removeEventListener("abort", cancel);
  }
  const finalPlayer = reply as VoiceChunkPlayer | null;
  finalPlayer?.end();
  const finished = done as Extract<VoiceTurnStreamEvent, { readonly type: "done" }> | null;
  if (!finished) {
    finalPlayer?.stop();
    if (!input.isCurrent()) throw new Error("Voice turn was interrupted.");
    throw new Error(
      failure ?? m(msg("The answer was cut off. Check the connection and ask again.")),
    );
  }
  // With nothing heard yet, the reply is spoken whole instead.
  if (failure !== null && finalPlayer) noteProblem(failure);
  return {
    response: {
      route: finished.route,
      spokenReply: finished.reply,
      displayReply: finished.displayReply,
      expectFollowUp: finished.expectFollowUp,
      toolResults: finished.toolCalls,
      clientActions: finished.actions,
    },
    actionsApplied,
    reply: finalPlayer,
  };
}

async function awaitReply(reply: VoiceChunkPlayer): Promise<void> {
  try {
    await reply.done;
  } finally {
    if (activeReply === reply) {
      activeReply = null;
      if (replyHoldTimer !== null) clearTimeout(replyHoldTimer);
      replyHoldTimer = null;
      vadCapture?.setSpeakingDuck(false);
      if (state.speaking || state.outputLevel !== 0) emit({ speaking: false, outputLevel: 0 });
    }
  }
}

function canRunBriefingNow(): boolean {
  return (
    briefingQueue.length > 0 &&
    !activeTurnRunning &&
    !activeBriefingRunning &&
    !userSpeaking &&
    state.phase !== "transcribing" &&
    !state.speaking
  );
}

function sortBriefingQueue(): void {
  briefingQueue.sort((a, b) => {
    if (b.priority !== a.priority) return b.priority - a.priority;
    return a.sequence - b.sequence;
  });
}

async function drainBriefingQueue(): Promise<void> {
  // In a bot's Talk, the line that a card waits goes before any briefing.
  if (talkLineOwed || talkUnreachableOwed) {
    if (canSpeakTalkLine()) void sayOwedTalkLine();
    return;
  }
  if (!canRunBriefingNow()) return;

  // Talk may have opened on a bot since these were queued, and Talk reads out no briefing.
  if (inQuietTalk()) briefingQueue = [];
  const nextItem = briefingQueue.shift();
  if (!nextItem) {
    emit({ pendingBriefingCount: briefingQueue.length });
    return;
  }

  activeBriefingRunning = true;
  const controller = new AbortController();
  activeAbortController = controller;
  const request = nextItem.request;
  const relay = voiceThreadRelay(state.sessionOpen ? state.scopedThread : null);

  emit({
    pendingBriefingCount: briefingQueue.length,
    activeBriefingLabel: `${request.kind}: ${request.threadTitle}`,
  });

  try {
    let briefingResponse: VoiceBriefingResponse;
    try {
      const apiConfig = await getApiConfig();
      const response = await matterApiFetch(
        asMatterApiConfig(apiConfig),
        "/api/mattr/voice-assistant/briefing",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify(request),
          signal: controller.signal,
          ...(hostBridge?.fetchImpl ? { fetchImpl: hostBridge.fetchImpl } : {}),
        },
      );
      if (response.ok) {
        briefingResponse = (await response.json()) as VoiceBriefingResponse;
      } else {
        briefingResponse = fallbackBriefingResponse(request);
      }
    } catch {
      if (controller.signal.aborted) return;
      briefingResponse = fallbackBriefingResponse(request);
    }

    if (controller.signal.aborted || userSpeaking || activeTurnRunning) return;

    appendTurn({
      role: "briefing",
      text: briefingResponse.spokenText,
    });
    emit({
      activeBriefingLabel: briefingResponse.shortLabel,
      lastReply: briefingResponse.spokenText,
      error: null,
    });

    await speakText(briefingResponse.spokenText, relay?.voice ?? null);

    if (controller.signal.aborted) return;

    emit({
      activeBriefingLabel: null,
      phase: idlePhaseForMode(),
      statusLabel:
        briefingResponse.expectFollowUp && state.handsFreeActive
          ? m(msg("Listening for reply..."))
          : null,
    });
  } finally {
    if (activeAbortController === controller) activeAbortController = null;
    activeBriefingRunning = false;
    void drainBriefingQueue();
  }
}

let nativeUnsubscribe: (() => void) | null = null;
// The phase the native runtime last reported, and the timer that undoes an early Thinking.
let nativeRuntimePhase: string | null = null;
let turnSettleTimer: ReturnType<typeof setTimeout> | null = null;
let nativeReplyTurnId: string | null = null;
let nativeStopSentAt = Number.NEGATIVE_INFINITY;
const NATIVE_STOP_SETTLE_MS = 1500;

let nativeCaptureId = 0;
function sendNativeStop(): void {
  nativeCaptureId++;
  nativeStopSentAt = performance.now();
  void pinnedNative?.command({ type: "stop" });
  pinnedNative = null;
}

export function endpointPreset(ms: number) {
  return ms === 1200 ? "fast" : ms >= 2500 ? "patient" : "balanced";
}
/** One turn failed. A session still listening says so for a moment; without one it is the error. */
function turnFailed(problem: string): void {
  if (!state.handsFreeActive) {
    emit({ phase: "error", statusLabel: null, error: problem });
    return;
  }
  emit({ phase: idlePhaseForMode(), statusLabel: null, liveTranscript: "" });
  noteProblem(problem);
}

function noteProblem(problem: string): void {
  clearTimeout(problemTimer);
  emit({ problem });
  problemTimer = setTimeout(() => emit({ problem: null }), PROBLEM_MS);
}

const PROBLEM_MS = 10_000;
let problemTimer: ReturnType<typeof setTimeout> | undefined;

function captureError(result: unknown) {
  if (result === false) return m(msg("Could not start hands-free voice mode."));
  if (typeof result !== "object" || !result || !("reason" in result)) return null;
  switch (result.reason) {
    case "global-voice":
      return m(msg("End Global Voice Mode first."));
    case "other-window":
      return m(msg("Voice Mode is active in another window."));
    case "dictation":
      return m(msg("Finish dictation before starting Voice Mode."));
    default:
      return m(msg("Could not start hands-free voice mode."));
  }
}

export function cancelVoiceWork(taskId: string) {
  const job = state.work.find((item) => item.taskId === taskId);
  if (job && canCancelVoiceWork(job) && !state.connecting)
    void pinnedNative?.command({ type: "cancel-work", taskId, captureId: nativeCaptureId });
}

function sendNativeStart(mode: "handsfree" | "ptt"): void {
  nativeStopSentAt = Number.NEGATIVE_INFINITY;
  pinnedNative = sessionNative();
  const captureId = ++nativeCaptureId;
  void sessionNative()
    ?.command({
      type: "start",
      captureId,
      mode,
      bargeIn: getIslandSettings().voiceAssistant.bargeInEnabled,
      endpointPreset: endpointPreset(getIslandSettings().voiceAssistant.silenceTimeoutMs),
      activeThreadId: state.scopedThread?.threadId ?? null,
    })
    .then((result) => {
      return captureError(result);
    })
    .catch(() => captureError(false))
    .then((error) => {
      if (!error || captureId !== nativeCaptureId) return;
      pinnedNative = null;
      emit({ handsFreeActive: false, phase: "error", error });
    });
}

function patchNativeLatency(patch: Partial<NativeVoiceLatency>): void {
  const base: NativeVoiceLatency = state.nativeLatency ?? {
    turn: null,
    micReadyMs: null,
    connectMs: null,
    hotkeyToOverlayMs: null,
    model: null,
  };
  emit({ nativeLatency: { ...base, ...patch } });
}

export function setGlobalVoiceSession(id: string | null) {
  if (id && (state.sessionOpen || state.handsFreeActive)) stopHandsFree({ silent: true });
  if (id)
    emit({
      origin: "global",
      sessionOpen: false,
      scopedThread: null,
      originThread: null,
      liveTranscript: "",
    });
  else if (state.origin === "global") emit({ origin: null });
}

/** Maps the native runtime's events onto the store, so the bar and the island draw them unchanged. */
function applyNativeVoiceEvent(event: VoiceBridgeEvent): void {
  if (state.origin === "global" || ("captureId" in event && event.captureId !== nativeCaptureId))
    return;
  switch (event.type) {
    case "work": {
      const job = event.title
        ? event
        : withVoiceWorkTitle(event, hostBridge?.getWorkspaceContext().threads);
      emit({ work: updateVoiceWork(state.work, job) });
      return;
    }
    case "reconnecting":
    case "idle-warning":
      emit({ notice: event.type });
      return;
    case "status":
      if (event.status === "idle") {
        pinnedNative = null;
        emit({
          handsFreeActive: false,
          speaking: false,
          sendingWords: null,
          // It stopped without an error or a Mute: the session waits on Resume.
          paused: state.sessionOpen && state.phase !== "error" && !state.muted,
          phase: state.phase === "error" ? "error" : "idle",
          inputLevel: 0,
          outputLevel: 0,
          statusLabel: null,
          interrupted: false,
          pendingLaunch: false,
        });
      } else {
        // A status already on its way when Mute or Pause stopped the runtime would undo them.
        if (performance.now() - nativeStopSentAt < NATIVE_STOP_SETTLE_MS) return;
        // Back to listening after a turn: its words were dealt with, or dropped as no turn.
        const settled = event.status === "listening" && nativeRuntimePhase === "thinking";
        nativeRuntimePhase = event.status;
        emit({
          ...(settled && state.sendingWords?.turn !== undefined ? { sendingWords: null } : {}),
          handsFreeActive: true,
          connecting: event.status === "connecting",
          ...(event.status !== "connecting" && state.notice === "reconnecting"
            ? { notice: null }
            : {}),
          paused: false,
          mode: "voice-mode",
          speaking: event.status === "speaking",
          phase: event.status === "connecting" ? "listening" : event.status,
          statusLabel: null,
          micBlocked: false,
          ...(event.status === "connecting" ? { error: null } : {}),
          ...(event.mode ? { inputMode: event.mode } : {}),
          ...(event.status === "speaking" ? { interrupted: false } : {}),
        });
      }
      return;
    case "hotkey":
      if (state.micBlocked && (event.kind === "toggle" || event.kind === "ptt-down")) {
        // The runtime refused to open the mic; keep the session open on its blocked state.
        emit({ sessionOpen: true, mode: "voice-mode" });
        return;
      }
      if (event.kind === "toggle" || event.kind === "ptt-down")
        nativeStopSentAt = Number.NEGATIVE_INFINITY;
      if ((event.kind === "toggle" || event.kind === "ptt-down") && !state.sessionOpen) {
        const scope = routedThreadScope();
        emit({
          sessionOpen: true,
          mode: "voice-mode",
          scopedThread: scope,
          originThread: scope,
          handsFreeActive: true,
        });
        reportNativeOverlayPainted();
      } else if (event.kind === "toggle" && state.sessionOpen) {
        // The helper has already stopped the session; the second double tap also puts the bar away.
        emit({ sessionOpen: false });
      }
      return;
    case "transcript":
      if (event.text.trim() && state.notice === "idle-warning") emit({ notice: null });
      if (event.final) {
        // In a chat the words are the chat's own message, so Voice Mode only holds them until
        // that shows, unless they were for Voice Mode itself.
        const inChat = state.scopedThread !== null;
        const command = inChat ? voiceLocalCommand(event.text) : null;
        if (command) {
          emit({ liveTranscript: "" });
          runLocalCommand(command);
          return;
        }
        const id = appendTurn({
          role: "user",
          text: event.text,
          ...(inChat ? { relayed: true } : {}),
        });
        if (inChat) emit({ sendingWords: { id, text: event.text }, liveTranscript: "" });
        nativeReplyTurnId = null;
        // A finished turn is being answered: show Thinking now rather than a Listening blip
        // before the runtime says so, and go back if it never does (a turn the rules dropped).
        const answering = state.phase === "listening";
        emit({
          liveTranscript: "",
          interrupted: false,
          ...(answering ? { phase: "thinking" } : {}),
        });
        if (answering || inChat) {
          if (turnSettleTimer !== null) clearTimeout(turnSettleTimer);
          turnSettleTimer = setTimeout(() => {
            turnSettleTimer = null;
            if (nativeRuntimePhase === "listening" && state.phase === "thinking")
              emit({ phase: "listening" });
            if (state.sendingWords?.id === id && state.sendingWords.turn === undefined)
              emit({ sendingWords: null });
          }, 1500);
        }
      } else {
        emit({ liveTranscript: event.text });
      }
      return;
    case "turn": {
      const said = newestUnnumberedTurn();
      if (said)
        emit({
          recentTurns: state.recentTurns.map((turn) =>
            turn === said ? { ...turn, nativeTurn: event.turnId } : turn,
          ),
          ...(said.id === state.sendingWords?.id
            ? { sendingWords: { ...state.sendingWords, turn: event.turnId } }
            : {}),
        });
      return;
    }
    case "interrupted":
      emit({ interrupted: true });
      return;
    case "mic-permission":
      emit({ micBlocked: event.permission !== "granted" });
      return;
    case "reply": {
      // An earlier turn's reply says nothing of words the runtime has yet to take up.
      if (state.sendingWords?.turn !== undefined) emit({ sendingWords: null });
      if (nativeReplyTurnId === null) {
        appendTurn({
          role: "assistant",
          text: event.text,
          ...(state.scopedThread ? { relayed: true } : {}),
        });
        nativeReplyTurnId = state.recentTurns.at(-1)?.id ?? null;
      } else {
        emit({
          recentTurns: state.recentTurns.map((turn) =>
            turn.id === nativeReplyTurnId ? { ...turn, text: withoutSpeechTags(event.text) } : turn,
          ),
        });
      }
      emit({ lastReply: event.text });
      return;
    }
    case "level":
      emit({ inputLevel: event.input, outputLevel: event.output });
      return;
    case "confirm":
      emit({
        pendingLaunch: event.outcome === null,
        ...(event.text ? { statusLabel: event.text } : {}),
      });
      return;
    case "session":
      if ("epoch" in event && typeof event.epoch === "number") captureEpoch++;
      if ("voiceMode" in event && (event.voiceMode === "live" || event.voiceMode === "takeTurns"))
        emit({ voiceRoute: event.voiceMode });
      patchNativeLatency({
        micReadyMs: event.micReadyMs,
        connectMs: event.connectMs,
        ...(event.model ? { model: event.model } : {}),
      });
      return;
    case "latency":
      patchNativeLatency({
        turn: event.turn,
        ...(event.turn.model ? { model: event.turn.model } : {}),
      });
      return;
    case "overlay":
      patchNativeLatency({ hotkeyToOverlayMs: event.hotkeyToOverlayMs });
      return;
    case "ended":
      endIdleSession();
      return;
    case "error":
      if (event.unsentTurn !== undefined) {
        // The runtime says why aloud; the words stay in the chat, marked Not sent.
        const said =
          state.recentTurns.findLast((turn) => turn.nativeTurn === event.unsentTurn) ??
          newestUnnumberedTurn();
        emit({
          ...(said !== undefined && said.id === state.sendingWords?.id
            ? { sendingWords: null }
            : {}),
          recentTurns: state.recentTurns.map((turn) =>
            turn === said ? { ...turn, unsent: true } : turn,
          ),
        });
        return;
      }
      if (state.sendingWords) emit({ sendingWords: null });
      if (event.fatal === false) turnFailed(event.message);
      else emit({ phase: "error", error: event.message, liveTranscript: "" });
      return;
  }
}

export function getVoiceAssistantState(): VoiceAssistantStoreState {
  return state;
}

export function toIslandVoiceAssistantState(
  current: VoiceAssistantStoreState = state,
): IslandVoiceAssistantState {
  return {
    mode: current.mode,
    phase: current.phase,
    handsFreeActive: current.handsFreeActive,
    muted: current.muted,
    speaking: current.speaking,
    outputLevel: current.outputLevel,
    liveTranscript: current.liveTranscript,
    statusLabel: current.statusLabel,
    lastReply: current.lastReply,
    lastToolResults: current.lastToolResults,
    recentTurns: current.recentTurns,
    activeBriefingLabel: current.activeBriefingLabel,
    pendingBriefingCount: current.pendingBriefingCount,
    error: current.error,
  };
}

export function subscribeVoiceAssistantState(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useVoiceAssistantState(): VoiceAssistantStoreState {
  return useSyncExternalStore(
    subscribeVoiceAssistantState,
    getVoiceAssistantState,
    getVoiceAssistantState,
  );
}

/** Re-renders only when the selected slice changes; the full state emits at audio-level rate. */
export function useVoiceAssistantSelector<T>(select: (state: VoiceAssistantStoreState) => T): T {
  return useSyncExternalStore(
    subscribeVoiceAssistantState,
    () => select(state),
    () => select(state),
  );
}

/** Voice Mode opened before the host registered: start listening once it does. */
let autoStartPending = false;

function requestAutoStart(
  options: { readonly autoStartHandsFree?: boolean } | undefined,
  muted = false,
) {
  if (options?.autoStartHandsFree === false || state.handsFreeActive) return;
  if (hostBridge === null) {
    autoStartPending = true;
    emit({ connecting: true });
    return;
  }
  void startHandsFree({ muted });
}

export function registerHostBridge(bridge: VoiceAssistantHostBridge): () => void {
  hostBridge = bridge;
  vadCapture?.refreshInput?.();
  const probe = () =>
    void probeNativeVoiceRuntime().then((native) => {
      if (hostBridge !== bridge) return;
      if (native && !nativeUnsubscribe)
        nativeUnsubscribe = onNativeVoiceEvent(applyNativeVoiceEvent);
      if (autoStartPending && hostBridge === bridge) {
        autoStartPending = false;
        if (state.sessionOpen && !state.handsFreeActive) void startHandsFree();
      }
    });
  probe();
  const offReady = onVoiceHelperReady(probe);
  globalThis.addEventListener?.("focus", probe);
  if (ttsPlayer) {
    ttsPlayer.stop();
    ttsPlayer = null;
  }
  return () => {
    offReady?.();
    globalThis.removeEventListener?.("focus", probe);
    if (hostBridge === bridge) {
      hostBridge = null;
      if (ttsPlayer) {
        ttsPlayer.stop();
        ttsPlayer = null;
      }
    }
  };
}

export function setVoiceAssistantMode(mode: IslandVoicePanelMode): void {
  if (state.mode === mode) return;
  emit({ mode });
}

function routedThreadScope(): VoiceAssistantThreadScope | null {
  return hostBridge?.getRoutedThread?.() ?? null;
}

function microphoneTaken() {
  if (state.origin === "global") return true;
  if (!hostBridge?.dictationActive?.()) return false;
  void getMessages().then((resolve) =>
    toastManager.add({
      type: "info",
      title: resolve(msg("Finish dictation before starting Voice Mode.")),
    }),
  );
  return true;
}

/**
 * Opens Voice Mode in the chat on screen (scoped to the routed thread, else all workspace) and
 * starts listening; closing ends the hands-free session too.
 */
export function setVoiceModeOpen(
  open: boolean,
  options?: { readonly autoStartHandsFree?: boolean },
): void {
  if (open && microphoneTaken()) return;
  if (open) {
    if (state.sessionOpen) return;
    const scope = routedThreadScope();
    if (scope !== null) {
      openThreadVoiceMode(scope, options);
      return;
    }
    unlockVoicePlayback();
    emit({ sessionOpen: true, mode: "voice-mode", scopedThread: null, originThread: null });
    playMatterAudioCue("voice-mode-open");
    requestAutoStart(options);
    return;
  }
  autoStartPending = false;
  if (!state.sessionOpen) return;
  stopHandsFree({ silent: true });
  emit({ sessionOpen: false, micBlocked: false, interrupted: false, pendingLaunch: false });
  playMatterAudioCue("voice-mode-close");
}

/**
 * Opens Voice Mode pre-scoped to a specific thread (triggered from inside a thread's composer).
 * Starts hands-free immediately when a host bridge is connected unless opted out.
 */
export function openThreadVoiceMode(
  scope: VoiceAssistantThreadScope,
  options?: { readonly autoStartHandsFree?: boolean },
): void {
  if (microphoneTaken()) return;
  const wasOpen = state.sessionOpen;
  const switchingScope =
    state.scopedThread?.environmentId !== scope.environmentId ||
    state.scopedThread?.threadId !== scope.threadId;
  const relay = voiceThreadRelay(scope);
  // Every way into a bot's Talk passes here, so a paused bot can't be talked to from any of them.
  if (relay?.blocked && !(wasOpen && !switchingScope)) {
    toastManager.add({ type: "info", title: relay.blocked });
    return;
  }

  unlockVoicePlayback();
  if (switchingScope && wasOpen) stopHandsFree({ silent: true });
  emit({
    sessionOpen: true,
    mode: "voice-mode",
    scopedThread: scope,
    originThread: scope,
    ...(switchingScope
      ? {
          recentTurns: [],
          lastReply: null,
          lastToolResults: [],
          liveTranscript: "",
          error: null,
        }
      : {}),
  });
  if (switchingScope) setRelayNotice(null);
  if (relay && !wasOpen && relay.voiceNote) {
    toastManager.add({ type: "info", title: relay.voiceNote });
  }
  if (!wasOpen) {
    // Talk's ready cue waits for the microphone: before that, words would go unheard.
    if (relay && options?.autoStartHandsFree !== false) openCueDeferred = true;
    else playMatterAudioCue("voice-mode-open");
  }
  requestAutoStart(options);
}

/** Switches the active Voice Mode session between a thread scope and All workspace (`null`). */
export function setVoiceAssistantScopedThread(scope: VoiceAssistantThreadScope | null): void {
  if (state.origin === "global") return;
  if (
    state.scopedThread?.environmentId === scope?.environmentId &&
    state.scopedThread?.threadId === scope?.threadId &&
    state.scopedThread?.title === scope?.title
  ) {
    return;
  }
  const changed =
    state.scopedThread?.threadId !== scope?.threadId ||
    state.scopedThread?.environmentId !== scope?.environmentId;
  // Still opening counts too: a chat that takes the session in as it starts must not end it.
  const { muted } = state;
  const restart = changed && (state.handsFreeActive || state.connecting);
  if (restart) stopHandsFree({ silent: true });
  emit({
    scopedThread: scope,
    ...(scope !== null ? { originThread: scope } : {}),
  });
  if (restart) requestAutoStart(undefined, muted);
}

/** The on-screen Cancel while a spoken thread launch can still be stopped. */
export function cancelVoiceLaunch(): void {
  if (pinnedNative) void pinnedNative.command({ type: "cancel-launch" });
  else bargeInVoiceAssistant();
  emit({ pendingLaunch: false });
}

/** Starts the session again after an error, in the mode it had. */
export function retryVoiceSession(): void {
  // Words heard before the session stopped belong to no turn any more.
  emit({ phase: "idle", error: null, micBlocked: false, liveTranscript: "" });

  const { muted } = state;
  stopHandsFree({ silent: true });
  void startHandsFree({ muted });
}

/** System Settings › Privacy › Microphone; only the Mac app can open it. */
export function canOpenVoiceMicSettings(): boolean {
  return nativeVoiceRuntime() !== null;
}

export function openVoiceMicSettings(): void {
  void nativeVoiceRuntime()?.command({ type: "open-mic-settings" });
}

export function clearVoiceAssistantHistory(): void {
  emit({
    recentTurns: [],
    lastReply: null,
    lastToolResults: [],
    liveTranscript: "",
    error: null,
  });
}

export function bargeInVoiceAssistant(): void {
  interruption++;
  resumeAnswer?.();
  if (sessionNative() && state.handsFreeActive) void sessionNative()?.command({ type: "cancel" });
  ttsPlayer?.stop();
  stopActiveReply();
  if (activeAbortController) {
    activeAbortController.abort();
    activeAbortController = null;
  }
  activeTurnCounter += 1;
  activeTurnRunning = false;
  activeBriefingRunning = false;
  vadCapture?.setSpeakingDuck(false);
  emit({
    // The native runtime says so itself.
    interrupted: state.interrupted || (!sessionNative() && state.speaking),
    speaking: false,
    pendingLaunch: false,
    outputLevel: 0,
    activeBriefingLabel: null,
    statusLabel: null,
    phase: idlePhaseForMode(),
  });
}

/** Counts each Mute: words heard before one are dropped, however late their text comes back. */
let muteCount = 0;

export function toggleVoiceAssistantMute(): void {
  const native = sessionNative();
  if (state.muted) {
    if (native && state.handsFreeActive) {
      emit({ muted: false, paused: false });
      void native.command({ type: "mute", muted: false });
      return;
    }
    const capture = vadCapture;
    const reopening = capture?.setMuted(false);
    if (reopening && capture) {
      // Mute closed the Flux stream: until a new one is open nothing is heard, so the session says
      // Connecting rather than look live and lose the first words.
      emit({ muted: false, paused: false, connecting: true });
      // Muted again meanwhile, the stream still opens; it stops Connecting all the same.
      void reopening.then(() => {
        if (vadCapture === capture && capture.isActive()) captureLive();
      });
    } else {
      emit({ muted: false, paused: false });
      if (state.connecting && capture?.isActive()) captureLive();
    }
    if (!state.handsFreeActive) void startHandsFree();
    return;
  }
  // Mute wins over Paused, and the words still being heard go with it.
  muteCount += 1;
  // Muted, you couldn't say stop.
  if (state.pendingLaunch) cancelVoiceLaunch();
  if (native) void native.command({ type: "mute", muted: true });
  vadCapture?.setMuted(true);
  finishUserSpeech();
  emit({ muted: true, paused: false, inputLevel: 0, liveTranscript: "" });
  // A request that came in while you spoke still gets read out.
  void drainBriefingQueue();
}

/** The microphone is open and heard: the session stops Connecting, and Talk cues it's ready. */
function captureLive(): void {
  if (state.connecting) emit({ connecting: false });
  if (openCueDeferred) {
    openCueDeferred = false;
    playMatterAudioCue("voice-mode-open");
  }
  // A card already waiting when Talk opened, or one that came in while it reconnected, is said now.
  void drainBriefingQueue();
}

async function startVadCapture(): Promise<void> {
  const factory = hostBridge?.createVadCapture ?? createHandsFreeVadCapture;
  vadCapture?.stop();

  emit({ voiceRoute: "clip" });
  const capture = factory({
    allowOverlap: () => getIslandSettings().voiceAssistant.bargeInEnabled,
    getMicrophoneId: () => hostBridge?.getMicrophoneId?.() ?? "",
    getSilenceTimeoutMs: () =>
      MATTER_VOICE_ENDPOINTS[endpointPreset(getIslandSettings().voiceAssistant.silenceTimeoutMs)]
        .quietMs,
    onLevel: (level) => {
      if (state.inputLevel === level) return;
      emit({ inputLevel: level });
    },
    onSpeechStart: () => {
      if (suppressOverlap()) return;
      noteSpeechStart();
      // Energy alone only pauses the reply; the utterance decides whether it was a turn.
      if (replyGuardActive()) holdReply(VAD_HOLD_SAFETY_MS);
      if (state.phase === "idle" || state.phase === "listening") {
        emit({ phase: "listening", statusLabel: m(msg("Listening...")) });
      }
    },
    onSpeechEnd: noteSpeechEnd,
    onUtterance: (pcm16k, sampleRate, startedAt) => {
      if (suppressOverlap(startedAt)) return;
      finishUserSpeech();
      if (!state.handsFreeActive || state.muted) return;
      if (replyGuardActive()) {
        void handleUtteranceDuringReply(pcm16k, sampleRate, startedAt);
        return;
      }
      void handleCapturedUtterance(pcm16k, sampleRate, startedAt);
    },
    onError: (message, cause) => {
      if (vadCapture === capture) captureFailed(message, cause);
    },
  });
  await runCapture(capture);
}

/** Listening is over until Retry; the session stays open and says what went wrong. */
function captureFailed(message: string, cause: unknown): void {
  finishUserSpeech();
  if (state.liveTranscript) keepUnsentWords(state.liveTranscript, undefined, true);
  vadCapture = null;
  emit({
    handsFreeActive: false,
    connecting: false,
    inputLevel: 0,
    phase: "error",
    statusLabel: null,
    micBlocked: isMicPermissionError(cause),
    error: message,
  });
}

async function runCapture(capture: HandsFreeVadCapture): Promise<void> {
  vadCapture = capture;
  // Muted before or while it opened, it stays muted.
  if (state.muted) capture.setMuted(true);
  try {
    await capture.start();
  } catch (error) {
    if (vadCapture === capture) captureFailed(microphoneProblem(error), error);
    return;
  }
  if (vadCapture !== capture) capture.stop();
  else if (capture.isActive() || state.muted) captureLive();
}

let startingCapture: number | undefined;
let leaseRequest: Promise<void> | undefined;
let releaseLease: (() => void) | undefined;
let releaseDesktopInput: (() => void) | undefined;
/** Opens the microphone; the session reads Connecting from here until it hears or says why not. */
async function startHandsFree(options?: { readonly muted?: boolean }): Promise<void> {
  if (
    microphoneTaken() ||
    state.handsFreeActive ||
    releaseLease ||
    startingCapture === captureEpoch
  )
    return;
  unlockVoicePlayback();
  const muted = options?.muted ?? false;
  if (typeof window === "undefined" || !globalThis.navigator?.locks) return startCapture(muted);
  const epoch = captureEpoch;
  const session = handsFreeSession;
  // The lock is held for as long as the microphone is, so a second start waiting on it wakes at
  // Pause or End, which it must not undo.
  const stale = () =>
    epoch !== captureEpoch ||
    session !== handsFreeSession ||
    state.handsFreeActive ||
    releaseLease !== undefined;
  emit({ connecting: true, paused: false });
  if (leaseRequest) await leaseRequest;
  if (stale()) return;
  leaseRequest = navigator.locks.request("matter-voice-capture", { ifAvailable: true }, (lock) => {
    if (stale()) return;
    if (!lock) {
      emit({
        phase: "error",
        connecting: false,
        error: captureError({ reason: "other-window" }),
      });
      return;
    }
    const held = Promise.withResolvers<void>();
    releaseLease = held.resolve;
    void startCapture(muted).finally(() => {
      if (releaseLease === held.resolve && !state.handsFreeActive) {
        releaseLease = undefined;
        held.resolve();
      }
    });
    return held.promise;
  });
}

async function startCapture(muted: boolean): Promise<void> {
  if (microphoneTaken()) {
    emit({ connecting: false, paused: state.sessionOpen });
    return;
  }
  if (state.handsFreeActive && vadCapture?.isActive()) return;
  const native = sessionNative();
  if (native) {
    if (!state.sessionOpen) playMatterAudioCue("voice-mode-open");
    emit({
      handsFreeActive: true,
      muted,
      paused: false,
      connecting: true,
      mode: "voice-mode",
      phase: "listening",
      error: null,
    });
    sendNativeStart("handsfree");
    if (muted) void native.command({ type: "mute", muted });
    return;
  }

  const desktop = nativeVoiceRuntime();
  if (desktop) {
    const captureId = ++nativeCaptureId;
    const epoch = captureEpoch;
    startingCapture = epoch;
    const acquired = await desktop
      .command({ type: "browser-acquire", captureId })
      .catch(() => false);
    if (startingCapture === epoch) startingCapture = undefined;
    const release = () =>
      void desktop.command({ type: "browser-release", captureId }).catch(() => undefined);
    if (epoch !== captureEpoch || captureId !== nativeCaptureId) {
      if (acquired === true) release();
      return;
    }
    const error = captureError(acquired);
    if (error) {
      emit({ phase: "error", handsFreeActive: false, connecting: false, error });
      return;
    }
    if (acquired) releaseDesktopInput = release;
  }
  const playOpenCue = !state.sessionOpen;
  vadCapture?.stop();
  if (hostBridge?.canTranscribe?.() === false) {
    openCueDeferred = false;
    emit({ voiceInputMissing: true, connecting: false, handsFreeActive: false, phase: "idle" });
    return;
  }
  emit({
    handsFreeActive: true,
    muted,
    paused: false,
    mode: "voice-mode",
    phase: "listening",
    liveTranscript: "",
    statusLabel: m(msg("Listening...")),
    error: null,
    micBlocked: false,
    voiceInputMissing: false,
    connecting: true,
  });
  if (playOpenCue) {
    playMatterAudioCue("voice-mode-open");
  }

  const shouldTryFlux =
    hostBridge?.createFluxCapture !== undefined || hostBridge?.createVadCapture === undefined;

  if (!shouldTryFlux) {
    await startVadCapture();
    return;
  }

  const fluxFactory = hostBridge?.createFluxCapture ?? createDeepgramFluxCapture;
  let interim: { text: string; since: number } | undefined;
  // A stream that worked and dropped is opened once more before clips take over.
  let reopens = 0;
  const capture = fluxFactory({
    onProcessing: (active) =>
      emit({
        voiceRoute:
          active && getIslandSettings().voiceAssistant.bargeInEnabled ? "live" : "takeTurns",
      }),
    getApiConfig,
    getEndpointPreset: () => endpointPreset(getIslandSettings().voiceAssistant.silenceTimeoutMs),
    allowOverlap: () => getIslandSettings().voiceAssistant.bargeInEnabled,
    getMicrophoneId: () => hostBridge?.getMicrophoneId?.() ?? "",
    ...(hostBridge?.fetchImpl ? { fetchImpl: hostBridge.fetchImpl } : {}),
    onLevel: (level) => {
      if (state.inputLevel === level) return;
      emit({ inputLevel: level });
    },
    onSpeechStart: () => {
      interim = undefined;
      if (suppressOverlap()) return;
      noteSpeechStart();
      // StartOfTurn pauses the reply; only real words (see onLiveTranscript) cancel it.
      if (replyGuardActive()) holdReply(FALSE_INTERRUPTION_MS);
      if (state.phase === "idle" || state.phase === "listening") {
        emit({ phase: "listening", statusLabel: m(msg("Listening...")) });
      }
    },
    onLiveTranscript: (transcript) => {
      if (suppressOverlap()) return;
      if (!state.handsFreeActive || state.muted) return;
      if (replyGuardActive()) {
        if (!confirmsSpokenInterruption(transcript, echoSource())) {
          if (transcript.trim()) holdReply(FALSE_INTERRUPTION_MS);
          return;
        }
        const words = spokenWords(transcript);
        const explicit = words.some((word) => COMMAND_WORDS.has(word));
        if (!explicit) {
          const now = performance.now();
          if (!interim || !transcript.startsWith(interim.text))
            interim = { text: transcript, since: now };
          if (now - interim.since < 300) {
            holdReply(FALSE_INTERRUPTION_MS);
            return;
          }
        }
        // Confirmed: cut the reply but keep this Flux turn, so its first words still count.
        bargeInVoiceAssistant();
      }
      emit({
        liveTranscript: transcript,
        ...(state.phase === "idle" || state.phase === "listening"
          ? { phase: "listening", statusLabel: transcript ? null : m(msg("Listening...")) }
          : {}),
      });
    },
    onFinalTranscript: (transcript, startedAt, earliestStart) => {
      interim = undefined;
      reopens = 0;
      if (suppressOverlap(startedAt)) return;
      finishUserSpeech();
      if (!state.handsFreeActive || state.muted) return;
      let trimmed = transcript.trim();
      if (replyGuardActive()) {
        if (!confirmsSpokenInterruption(trimmed, echoSource())) {
          releaseReplyHold();
          return;
        }
        bargeInVoiceAssistant();
        // Only the words said over the reply are sent, not its echo before or after them.
        trimmed = echoRemainder(trimmed, echoSource());
      } else if (startedAt < spokenAloudEndedAt && withoutEcho(trimmed, echoSource()) !== trimmed) {
        // Begun while the reply was spoken, its text come only after the reply ended, and
        // holding the reply's words: their echo is dropped, the rest sent if still real speech.
        if (!confirmsSpokenInterruption(trimmed, echoSource())) {
          emit({ phase: "listening", statusLabel: null, liveTranscript: "" });
          void drainBriefingQueue();
          return;
        }
        trimmed = echoRemainder(trimmed, echoSource());
      }
      if (!trimmed) {
        emit({ phase: "listening", statusLabel: null, liveTranscript: "" });
        void drainBriefingQueue();
        return;
      }
      void submitVoiceAssistantUtterance(trimmed, {
        modeOverride: "voice-mode",
        startedAt,
        ...(earliestStart === undefined ? {} : { earliestStart }),
      });
    },
    onSpeechEnd: noteSpeechEnd,
    onFallbackToVad: () => {
      if (vadCapture !== capture || !state.handsFreeActive) return;
      finishUserSpeech();
      if (state.phase === "listening" && state.liveTranscript) {
        keepUnsentWords(state.liveTranscript, undefined, true);
      }
      if (!state.connecting && reopens++ === 0) {
        emit({ connecting: true });
        void runCapture(capture);
        return;
      }
      vadCapture = null;
      void startVadCapture();
    },
    onError: (message, cause) => {
      if (vadCapture === capture) captureFailed(message, cause);
    },
  });
  await runCapture(capture);
}

function stopHandsFree(options?: { readonly silent?: boolean }): void {
  releaseLease?.();
  releaseLease = undefined;
  const playCloseCue = !options?.silent && state.handsFreeActive && !state.sessionOpen;
  if (pinnedNative) sendNativeStop();
  userSpeaking = false;
  if (vadCapture) {
    vadCapture.stop();
    vadCapture = null;
  }
  ttsPlayer?.stop();
  stopActiveReply();
  if (activeAbortController) {
    activeAbortController.abort();
    activeAbortController = null;
  }
  activeTurnCounter += 1;
  handsFreeSession += 1;
  activeTurnRunning = false;
  activeBriefingRunning = false;
  endRelayWatch();
  setRelayNotice(null);
  openCueDeferred = false;

  const nextMode =
    state.mode === "voice-mode" ? getIslandSettings().voiceAssistant.defaultMode : state.mode;

  emit({
    handsFreeActive: false,
    muted: false,
    paused: false,
    interrupted: false,
    speaking: false,
    outputLevel: 0,
    inputLevel: 0,
    // Words heard but not yet a turn are dropped, not left as a stale bubble.
    liveTranscript: "",
    mode: nextMode,
    phase: "idle",
    statusLabel: null,
    activeBriefingLabel: null,
    connecting: false,
    relayStatus: null,
    voiceRoute: null,
    pendingLaunch: false,
  });
  if (playCloseCue) {
    playMatterAudioCue("voice-mode-close");
  }
}

/** Pause and Resume, in an open session. */
export function toggleVoiceAssistantHandsFree(): void {
  if (state.handsFreeActive) {
    stopHandsFree();
    if (state.sessionOpen) emit({ paused: true });
  } else {
    void startHandsFree();
  }
}

async function handleCapturedUtterance(
  pcm16k: Float32Array,
  sampleRate: 16000,
  startedAt: number,
): Promise<void> {
  if (!hostBridge) {
    emit({
      phase: "error",
      statusLabel: null,
      error: m(msg("Voice transcription bridge is not connected.")),
    });
    return;
  }

  emit({ phase: "transcribing", statusLabel: m(msg("Transcribing...")), error: null });
  const session = handsFreeSession;
  const mutes = muteCount;
  try {
    const transcript = (await hostBridge.transcribePcm(pcm16k, sampleRate)).trim();
    // Words heard before End never reach the next session, even one in another bot's chat.
    if (!state.handsFreeActive || session !== handsFreeSession) return;
    // Nor do words cut off by Mute: said before it, they must not reach the bot after it.
    if (mutes !== muteCount || state.muted) {
      emit({ phase: idlePhaseForMode(), statusLabel: null });
      // A request that came in meanwhile still gets read out.
      void drainBriefingQueue();
      return;
    }
    if (!transcript) {
      emit({ phase: "listening", statusLabel: null });
      void drainBriefingQueue();
      return;
    }
    await submitVoiceAssistantUtterance(transcript, { modeOverride: "voice-mode", startedAt });
  } catch (error) {
    if (!state.handsFreeActive || session !== handsFreeSession) return;
    turnFailed(
      error instanceof Error && error.message
        ? error.message
        : m(msg("Could not transcribe audio.")),
    );
  }
}

/** Local-VAD fallback: a clip heard over the reply is a turn only if it holds real speech. */
async function handleUtteranceDuringReply(
  pcm16k: Float32Array,
  sampleRate: 16000,
  startedAt: number,
): Promise<void> {
  if (!hostBridge || !hasSustainedSpeech(pcm16k, sampleRate)) {
    releaseReplyHold();
    return;
  }
  let transcript = "";
  const session = handsFreeSession;
  const mutes = muteCount;
  try {
    transcript = (await hostBridge.transcribePcm(pcm16k, sampleRate)).trim();
  } catch {}
  if (!state.handsFreeActive || session !== handsFreeSession) return;
  if (mutes !== muteCount || state.muted || !/[\p{L}\p{N}]/u.test(transcript)) {
    releaseReplyHold();
    return;
  }
  if (!confirmsSpokenInterruption(transcript, echoSource())) {
    releaseReplyHold();
    return;
  }
  bargeInVoiceAssistant();
  await submitVoiceAssistantUtterance(transcript, { modeOverride: "voice-mode", startedAt });
}

/** A launch waits, cancellable by voice or Cancel, from the moment its line is known. */
async function runClientAction(action: VoiceAssistantClientAction): Promise<void> {
  if (action.type === "launch-thread") emit({ pendingLaunch: true, statusLabel: action.line });
  else await hostBridge?.executeClientAction(action);
}

/** After a launch line has been said, how long "stop" can still keep the thread from starting. */
const LAUNCH_CANCEL_MS = 2_000;

/** True once the line's window has passed with nobody saying stop; words still coming are awaited. */
async function notStopped(isCurrent: () => boolean): Promise<boolean> {
  emit({ phase: "acting" });
  const until = Date.now() + LAUNCH_CANCEL_MS;
  while (isCurrent() && state.pendingLaunch) {
    const hearing = userSpeaking || state.phase === "transcribing";
    if (Date.now() >= until && !hearing) {
      emit({ pendingLaunch: false });
      return true;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return false;
}

async function startLaunches(
  launches: ReadonlyArray<VoiceThreadLaunch>,
  payload: VoiceAssistantTurnRequest,
  signal: AbortSignal,
  isCurrent: () => boolean,
): Promise<void> {
  const response = await postTurn(
    "/api/mattr/voice-assistant/turn",
    await getApiConfig(),
    { ...payload, launches },
    signal,
  );
  if (!response.ok) return failedTurn(response);
  const started = (await response.json()) as VoiceAssistantTurnResponse;
  if (!isCurrent()) return;
  appendTurn({
    role: "assistant",
    text: started.displayReply,
    toolResults: started.toolResults,
  });
  emit({ lastReply: started.displayReply, lastToolResults: started.toolResults });
  if (started.toolResults.some((result) => !result.ok)) await speakText(started.spokenReply);
}

export async function submitVoiceAssistantUtterance(
  text: string,
  options?: {
    readonly modeOverride?: VoiceAssistantInteractionMode;
    readonly speakOverride?: boolean;
    /** When the words began to be heard (epoch ms); in a bot's Talk, ties them to what waited. */
    readonly startedAt?: number;
    /** The earliest the words may have begun, when their start is known only roughly. */
    readonly earliestStart?: number;
  },
): Promise<VoiceAssistantTurnResponse | null> {
  const utterance = text.trim();
  if (!utterance) return null;
  // "Yes, go ahead" to a launch line changes nothing: the thread starts unless you stop it.
  if (state.pendingLaunch && isVoiceAssent(utterance)) {
    emit({ liveTranscript: "" });
    return null;
  }

  latestUtterance = utterance;
  emit({ pendingLaunch: false, interrupted: false });
  ttsPlayer?.stop();
  stopActiveReply();
  if (activeAbortController) {
    activeAbortController.abort();
    activeAbortController = null;
  }

  const turnId = ++activeTurnCounter;
  activeTurnRunning = true;
  activeBriefingRunning = false;

  const rawContext = hostBridge ? hostBridge.getWorkspaceContext() : emptyWorkspaceContext();
  const context = applyThreadScopeToWorkspaceContext(rawContext, state.scopedThread);
  const effectiveMode: VoiceAssistantInteractionMode =
    options?.modeOverride ?? (state.handsFreeActive ? "voice-mode" : state.mode);
  const currentRelay = voiceThreadRelay(state.scopedThread);
  const relay = currentRelay && pinnedSpeech ? { ...currentRelay, ...pinnedSpeech } : currentRelay;
  const command = relay ? voiceLocalCommand(utterance) : null;
  if (command) {
    activeTurnRunning = false;
    emit({ liveTranscript: "", phase: idlePhaseForMode() });
    runLocalCommand(command);
    return null;
  }
  const fastPath =
    effectiveMode === "dictation" && !state.handsFreeActive ? null : tryFastPathIntent(utterance);

  if (fastPath) {
    if (fastPath.kind === "pause-hands-free") {
      activeTurnRunning = false;
      stopHandsFree();
      emit({ lastReply: fastPath.displayReply, paused: state.sessionOpen });
      return {
        route: "direct-reply",
        spokenReply: fastPath.spokenReply,
        displayReply: fastPath.displayReply,
        expectFollowUp: false,
        toolResults: [],
        clientActions: [],
      };
    }

    // A bot may have work of its own to stop, so its "stop" is the bot's to hear.
    if (
      fastPath.kind === "cancel-speech" &&
      !(relay && !relay.chat && /^stop\b\W*$/i.test(utterance))
    ) {
      activeTurnRunning = false;
      bargeInVoiceAssistant();
      emit({ lastReply: fastPath.displayReply, liveTranscript: "" });
      return {
        route: "direct-reply",
        spokenReply: "",
        displayReply: fastPath.displayReply,
        expectFollowUp: false,
        toolResults: [],
        clientActions: [],
      };
    }
  }

  if (relay) {
    const inTalkChat = (request: { readonly environmentId: string; readonly threadId: string }) =>
      request.environmentId === state.scopedThread?.environmentId &&
      request.threadId === state.scopedThread.threadId;
    const waiting =
      talkWaiting(relay)?.kind ??
      (context.pendingApprovals.some(inTalkChat)
        ? "approval"
        : context.pendingQuestions.some(inTalkChat)
          ? "question"
          : null);
    // A request waits now, or stopped waiting after these words began: they were said while its
    // card was up, so they were for it, not the bot. No words go into the chat meanwhile: sent by
    // voice they would queue behind the request, or steer the run that asked, instead of answering.
    const begun = options?.startedAt ?? Date.now();
    if (waiting || talkCardWasUp(options?.earliestStart ?? begun, begun)) {
      activeTurnRunning = false;
      keepUnsentWords(utterance);
      // Words said to a waiting card get its line once more, by the one path its line takes.
      if (waiting) {
        talkWaitKnown ??= { kind: waiting, id: null, asker: null };
        talkLineOwed = true;
      }
      emit({ phase: idlePhaseForMode(), statusLabel: null });
      void drainBriefingQueue();
      return null;
    }
    return submitRelayedUtterance(relay, utterance, turnId);
  }

  const history = buildHistoryForRequest();
  const said = appendTurn({ role: "user", text: utterance });
  const enteredThinking = state.phase !== "thinking";
  emit({
    phase: "thinking",
    liveTranscript: "",
    statusLabel: m(msg("Thinking...")),
    error: null,
  });
  if (enteredThinking && effectiveMode !== "dictation") {
    playMatterAudioCue("voice-mode-thinking");
  }

  const controller = new AbortController();
  activeAbortController = controller;

  try {
    const apiConfig = await getApiConfig();
    const payload: VoiceAssistantTurnRequest = {
      utterance,
      mode: effectiveMode,
      history,
      context,
      confirmLaunches: true,
    };
    const isCurrent = () => turnId === activeTurnCounter && !controller.signal.aborted;
    const {
      response: turnResult,
      actionsApplied,
      reply,
    } = await requestTurn({
      apiConfig,
      payload,
      speak: streamSpeakOptions(effectiveMode, options?.speakOverride),
      signal: controller.signal,
      isCurrent,
    });
    if (!isCurrent()) return null;

    if (!actionsApplied && turnResult.clientActions.length > 0) {
      emit({ phase: "acting", statusLabel: m(msg("Working")) });
      for (const action of turnResult.clientActions) {
        if (!isCurrent()) return null;
        await runClientAction(action);
      }
    }

    if (turnId !== activeTurnCounter || controller.signal.aborted) return null;

    const replyText = turnResult.displayReply || turnResult.spokenReply;
    if (replyText || turnResult.toolResults.length > 0) {
      appendTurn({
        role: "assistant",
        text: replyText,
        ...(turnResult.toolResults.length > 0 ? { toolResults: turnResult.toolResults } : {}),
      });
    }

    emit({
      lastReply: replyText || state.lastReply,
      lastToolResults: turnResult.toolResults,
      statusLabel: null,
      error: null,
    });

    if (reply) {
      await awaitReply(reply);
    } else if (
      shouldSpeakReply(
        turnResult.spokenReply,
        turnResult.route,
        effectiveMode,
        options?.speakOverride,
      )
    ) {
      await speakText(turnResult.spokenReply);
    }

    if (!isCurrent()) return turnResult;
    const launch = turnResult.clientActions.find((action) => action.type === "launch-thread");
    if (launch && (await notStopped(isCurrent))) {
      await startLaunches(launch.launches, payload, controller.signal, isCurrent);
    }
    if (!isCurrent()) return turnResult;

    emit({
      phase: idlePhaseForMode(),
      statusLabel:
        turnResult.expectFollowUp && state.handsFreeActive
          ? m(msg("Listening for follow-up..."))
          : null,
    });
    return turnResult;
  } catch (error) {
    // `postTurn` never got an answer, so the words count as not sent.
    const unreachable = error instanceof Error && error.cause instanceof TypeError;
    if (unreachable)
      emit({
        recentTurns: state.recentTurns.map((turn) =>
          turn.id === said ? { ...turn, unsent: true as const } : turn,
        ),
      });
    if (controller.signal.aborted || turnId !== activeTurnCounter) return null;
    turnFailed(unreachable ? error.message : matterErrorText(error));
    return null;
  } finally {
    if (activeAbortController === controller) activeAbortController = null;
    if (turnId === activeTurnCounter) {
      activeTurnRunning = false;
      void drainBriefingQueue();
    }
  }
}

/** "End" and "mute" said in a chat run Voice Mode, never the chat's agent. */
function runLocalCommand(command: VoiceLocalCommand): void {
  if (command === "end") setVoiceModeOpen(false);
  else if (!state.muted) toggleVoiceAssistantMute();
}

/** How long a bot works in silence before Talk says it is still on it. */
export const RELAY_UPDATE_MS = 8_000;
const RELAY_UPDATE_RETRY_MS = 1_500;
export { speechSections } from "./voiceThreadRelay";

function endRelayWatch(): void {
  if (relayUpdateTimer !== null) clearTimeout(relayUpdateTimer);
  relayUpdateTimer = null;
  relayUpdateFor = null;
  for (const job of relayJobs.keys()) job.abort();
  relayJobs.clear();
  for (const job of lateJobs) job.abort();
  lateJobs.clear();
  resumeAnswer?.();
  quietUntil = 0;
  answers = Promise.resolve();
  relayWatch = null;
}

/**
 * Says once that the bot is still working, after `delay` of its silence. While a request waits
 * on you, in its chat or under it, the bot isn't working: the update holds until that clears.
 */
function armRelayUpdate(delay: number): void {
  if (relayUpdateTimer !== null) clearTimeout(relayUpdateTimer);
  relayUpdateTimer = null;
  const update = relayUpdateFor;
  if (update === null || relayWatch !== update.watch) return;
  relayUpdateTimer = setTimeout(() => {
    relayUpdateTimer = null;
    if (relayUpdateFor !== update || relayWatch !== update.watch) return;
    // Waiting on you, or done and its answer on the way: `syncTalkWaiting` and the bot's progress
    // arm it again once the bot works on.
    if (state.relayStatus !== "working" || state.relayWaiting !== null) return;
    // Something else is being said: the update waits its turn instead of being lost.
    if (state.speaking || userSpeaking || activeTurnRunning || activeBriefingRunning) {
      armRelayUpdate(RELAY_UPDATE_RETRY_MS);
      return;
    }
    relayUpdateFor = null;
    void speakForRelay(update.relay, m(msg("Still working on it.")));
  }, delay);
}

function setRelayProgress(progress: VoiceRelayProgress): void {
  const resumed = progress === "working" && state.relayStatus !== "working";
  emit({ relayStatus: progress });
  // Back at work after it waited on you: its silence counts from here.
  if (resumed) armRelayUpdate(RELAY_UPDATE_MS);
  // Between other speech, the orb follows the bot: thinking while it works, listening for you.
  if (!state.speaking && !activeTurnRunning && !activeBriefingRunning) {
    if (state.phase === "thinking" || state.phase === "listening" || state.phase === "idle") {
      emit({ phase: idlePhaseForMode() });
    }
  }
}

/** What a notice says, aloud and on the orb's line. */
export function relayNoticeText(
  notice: NonNullable<VoiceAssistantStoreState["relayNotice"]>,
  name: string,
): string {
  switch (notice) {
    case "code":
      return m(msg("The code is in the chat."));
    case "missing":
      return m(msg`No answer from ${{ name }} to read out. Check the chat.`);
    case "stopped":
      return m(msg`${{ name }} stopped before answering. Check the chat.`);
    case "timeout":
      return m(msg`Still working. ${{ name }}'s answer will appear in the chat.`);
    case "unreachable":
      return m(
        msg`Not sent. ${{ name }} has work on a machine that isn't answering. Type instead.`,
      );
  }
}

/** What Talk says while its bot waits on you: a request is decided on its card, never by voice. */
export function talkWaitLine(kind: "approval" | "question", name: string): string {
  return kind === "approval"
    ? m(msg`${{ name }} needs your OK on the card.`)
    : m(msg`${{ name }} asked you something. Answer on its card.`);
}

/** Speaks for the bot between its answers (a short update, a timeout), in its voice. */
async function speakForRelay(relay: VoiceThreadRelay, text: string): Promise<void> {
  appendTurn({ role: "briefing", text });
  emit({ lastReply: text });
  await speakText(text, relay.voice);
  if (!state.speaking) emit({ phase: idlePhaseForMode() });
}

/** A bot's Talk: the words go into its chat as a message, and its answer is spoken in its voice. */
async function submitRelayedUtterance(
  relay: VoiceThreadRelay,
  utterance: string,
  turnId: number,
): Promise<VoiceAssistantTurnResponse | null> {
  setRelayNotice(null);
  const enteredThinking = state.phase !== "thinking";
  const words = nextTurnId();
  emit({
    phase: "thinking",
    liveTranscript: "",
    sendingWords: { id: words, text: utterance, turn: turnId },
    statusLabel: null,
    error: null,
    relayStatus: "working",
  });
  if (enteredThinking) playMatterAudioCue("voice-mode-thinking");

  const controller = new AbortController();
  relayJobs.set(controller, "working");
  const isCurrent = () => turnId === activeTurnCounter && !controller.signal.aborted;
  const session = talkSession;
  let sent: Awaited<ReturnType<VoiceThreadRelay["send"]>>;
  // Where the bot stood before the wait took over, such as an approval it asked for at once.
  let early: VoiceRelayProgress | null = null;
  try {
    sent = await relay.send(utterance, {
      signal: controller.signal,
      turnId,
      onSection: (text) => {
        if (!isCurrent() || session !== talkSession || state.speaking || userSpeaking) return;
        const settings = getIslandSettings().voiceAssistant;
        if (settings.ttsProvider !== "off")
          ensureTtsPlayer().prefetch?.({ text, ...buildRelaySpeakOptions(settings, relay.voice) });
      },
      onQuickAnswer: (text) => {
        if (controller.signal.aborted || session !== talkSession) return;
        const stamp = interruption;
        answers = answers
          .then(async () => {
            if (userSpeaking || Date.now() < quietUntil)
              await waitForQuiet(stamp, controller.signal);
            if (!controller.signal.aborted && stamp === interruption)
              await speakRelayResult(relay, { kind: "reply", text }, controller);
          })
          .catch(() => undefined);
      },
      onProgress: (progress) => {
        if (relayJobs.has(controller)) relayJobs.set(controller, progress);
        if (relayWatch === controller) setRelayProgress(progress);
        else early = progress;
      },
    });
  } catch (error) {
    relayJobs.delete(controller);
    if (controller.signal.aborted || talkSession !== session) return null;
    keepUnsentWords(utterance, words);
    if (!isCurrent()) return null;
    emit({ relayStatus: null });
    turnFailed(matterErrorText(error, m(msg("The message wasn't sent."))));
    return null;
  } finally {
    if (state.sendingWords?.id === words) emit({ sendingWords: null });
    if (turnId === activeTurnCounter) activeTurnRunning = false;
  }
  if ("said" in sent) {
    relayJobs.delete(controller);
    if (talkSession !== session) return null;
    const said = sent.said.unsent
      ? null
      : appendTurn({ role: "user", text: utterance, relayed: true }, words);
    if (said === null) keepUnsentWords(utterance, words);
    if (!isCurrent()) return null;
    emit({ relayStatus: null });
    activeTurnRunning = true;
    try {
      await sayRelaySaid(relay, sent.said, utterance, isCurrent);
      // Other words came before the thread started, and nobody said stop: it was asked for in vain.
      if (
        said !== null &&
        sent.said.launch &&
        !isCurrent() &&
        talkSession === session &&
        latestUtterance !== utterance &&
        !isVoiceStop(latestUtterance) &&
        !voiceLocalCommand(latestUtterance)
      )
        emit({
          recentTurns: state.recentTurns.map((turn) =>
            turn.id === said ? { ...turn, unsent: true as const } : turn,
          ),
        });
    } finally {
      if (turnId === activeTurnCounter) activeTurnRunning = false;
    }
    void drainBriefingQueue();
    return null;
  }
  if ("refused" in sent) {
    relayJobs.delete(controller);
    // The bot's host holds a request this client has yet to hear of (or a subagent's): the words
    // stay here unsent, and Talk says where to answer. Its line is said, so the card loading
    // later is not news. Words said since don't lose these: they stay while Talk does. A Talk
    // ended meanwhile, even one opened again on the same bot, hears nothing of it.
    if (talkSession !== session) return null;
    keepUnsentWords(utterance, words);
    if (isCurrent()) emit({ relayStatus: null, phase: idlePhaseForMode() });
    const refused = sent.refused;
    if (refused.kind === "unreachable") {
      setRelayNotice("unreachable");
      talkUnreachableOwed = true;
    } else if (refused.answered || (refused.id !== null && talkResolvedIds.has(refused.id))) {
      // The host answered before it heard what this app saw since: that request was decided on
      // its card. Its line would send you to a card that is gone.
    } else {
      // A request the relay came to show while the words were out owes its line already.
      const shown = talkWatch?.relay.waiting() ?? null;
      if (shown?.kind !== refused.kind || shown.id !== refused.id) talkLineOwed = true;
      if (refused.id !== null) talkAnnounced.add(refused.id);
      talkWaitKnown ??= refused;
    }
    void drainBriefingQueue();
    return null;
  }
  const { outcome } = sent;
  if (session !== talkSession || controller.signal.aborted) {
    relayJobs.delete(controller);
    controller.abort();
    return null;
  }
  appendTurn({ role: "user", text: utterance, relayed: true }, words);
  // Sent: the turn is over, and the wait runs on beside whatever is said next.
  relayJobs.set(controller, early ?? "working");
  relayWatch = controller;
  relayUpdateFor = { watch: controller, relay };
  if (early !== null) setRelayProgress(early);
  armRelayUpdate(RELAY_UPDATE_MS);
  void finishRelayWatch(relay, outcome, controller);
  void drainBriefingQueue();
  return {
    route: "direct-reply",
    spokenReply: "",
    displayReply: "",
    expectFollowUp: false,
    toolResults: [],
    clientActions: [],
  };
}

/** Says what came of words that wait on no reply; a new thread starts unless "stop" follows. */
async function sayRelaySaid(
  relay: VoiceThreadRelay,
  said: VoiceRelaySaid,
  utterance: string,
  isCurrent: () => boolean,
): Promise<void> {
  if (!said.launch) return speakForRelay(relay, said.spoken);
  emit({ pendingLaunch: true, statusLabel: said.spoken });
  await speakForRelay(relay, said.spoken);
  if (!isCurrent() || !(await notStopped(isCurrent))) return;
  const started = await said
    .launch()
    .catch((error) => ({ spoken: matterErrorText(error), unsent: true as const }));
  if (!started.unsent) return;
  keepUnsentWords(utterance);
  if (isCurrent()) await speakForRelay(relay, started.spoken);
}

/** Speaks the bot's answer once its run ends, section by section, or says where it will land. */
async function finishRelayWatch(
  relay: VoiceThreadRelay,
  outcome: Promise<VoiceRelayOutcome | null>,
  controller: AbortController,
): Promise<void> {
  const result = await outcome.catch(() => null);
  if (!relayJobs.has(controller)) return;
  const stamp = interruption;
  answers = answers
    .then(async () => {
      if (result && (userSpeaking || Date.now() < quietUntil))
        await waitForQuiet(stamp, controller.signal);
      if (!relayJobs.delete(controller) || controller.signal.aborted) return;
      if (relayWatch === controller) {
        if (relayUpdateTimer !== null) clearTimeout(relayUpdateTimer);
        relayUpdateTimer = null;
        relayUpdateFor = null;
        relayWatch = Array.from(relayJobs.keys()).at(-1) ?? null;
        emit({ relayStatus: relayWatch ? (relayJobs.get(relayWatch) ?? "working") : null });
      }
      if (result && stamp === interruption) await speakRelayResult(relay, result, controller);
      else if (!state.speaking && !activeTurnRunning) emit({ phase: idlePhaseForMode() });
    })
    .catch(() => undefined);
}

async function speakRelayResult(
  relay: VoiceThreadRelay,
  result: VoiceRelayOutcome,
  controller: AbortController,
) {
  // The answer outranks a briefing still playing; new words or End stop it in turn.
  if (activeBriefingRunning) activeAbortController?.abort();
  if (state.speaking || activeBriefingRunning) ttsPlayer?.stop();
  const turnId = ++activeTurnCounter;
  activeTurnRunning = true;
  activeBriefingRunning = false;
  // Cutting the speech off must not end the watch a timeout keeps on the run.
  const speech = new AbortController();
  activeAbortController = speech;
  const isCurrent = () =>
    turnId === activeTurnCounter && !speech.signal.aborted && !controller.signal.aborted;
  try {
    if (result.kind === "timeout") {
      // The line stays beside the orb after it is said, until the answer lands or new words come.
      setRelayNotice("timeout", controller);
      lateJobs.add(controller);
      void result.settled.then(() => {
        lateJobs.delete(controller);
        if (relayNoticeWatch === controller) setRelayNotice(null);
      });
      // While a request waits on you its line stands: "still working" would say otherwise.
      if (state.relayWaiting !== null) return;
      await speakForRelay(relay, relayNoticeText("timeout", relay.name));
      return;
    }
    if (result.kind === "missing") {
      // A progress note is not the answer: Talk says there is none to read rather than read one.
      const notice = result.stopped ? "stopped" : "missing";
      setRelayNotice(notice);
      await speakForRelay(relay, relayNoticeText(notice, relay.name));
      return;
    }
    const reply = result.text?.trim() ?? "";
    if (!reply) return;
    appendTurn({ role: "assistant", text: reply, relayed: true });
    emit({ lastReply: reply, lastToolResults: [], statusLabel: null, error: null });
    const { sections, more, code } = speechSections(reply);
    for (const [index, section] of sections.entries()) {
      if (!isCurrent()) return;
      const playing = speakText(section, relay.voice);
      const next = sections[index + 1];
      if (next)
        ttsPlayer?.prefetch?.({
          text: next,
          ...buildRelaySpeakOptions(getIslandSettings().voiceAssistant, relay.voice),
        });
      await playing;
    }
    if (!isCurrent()) return;
    if (more) {
      await speakText(m(msg("The rest is in the chat.")), relay.voice);
    } else if (code) {
      // Code is never read aloud, so a reply that is code would otherwise pass in silence.
      setRelayNotice("code");
      await speakForRelay(relay, relayNoticeText("code", relay.name));
    }
  } finally {
    if (activeAbortController === speech) activeAbortController = null;
    if (turnId === activeTurnCounter) {
      activeTurnRunning = false;
      if (!state.speaking) emit({ phase: idlePhaseForMode(), statusLabel: null });
      void drainBriefingQueue();
    }
  }
}

/** Whether the open session is a bot's Talk, which reads out no news of other chats. */
function inQuietTalk(): boolean {
  const relay = talkRelay();
  return relay !== null && !relay.chat;
}

/**
 * Queues a spoken briefing. A bot's Talk takes none: it says how its bot's run ended and what
 * waits on a card itself, and other chats wait for the Inbox.
 */
export function submitQuickBriefing(
  req: VoiceBriefingRequest,
  target: VoiceBriefingTarget | null = null,
): void {
  if (inQuietTalk()) return;
  const entry: QueuedBriefing = {
    target,
    request: req,
    priority: BRIEFING_PRIORITY[req.kind] ?? 1,
    sequence: ++briefingSequence,
  };
  briefingQueue.push(entry);
  sortBriefingQueue();
  if (briefingQueue.length > MAX_QUEUED_BRIEFINGS) {
    briefingQueue = briefingQueue.slice(0, MAX_QUEUED_BRIEFINGS);
  }
  emit({ pendingBriefingCount: briefingQueue.length });
  if (canRunBriefingNow()) {
    void drainBriefingQueue();
  }
}

/** Resets module-level store state cleanly between unit tests. */
export function resetVoiceAssistantStoreForTests(): void {
  stopHandsFree({ silent: true });
  autoStartPending = false;
  nativeStopSentAt = Number.NEGATIVE_INFINITY;
  briefingQueue = [];
  briefingSequence = 0;
  turnSequence = 0;
  activeTurnCounter = 0;
  activeTurnRunning = false;
  activeBriefingRunning = false;
  userSpeaking = false;
  spokenAloud = "";
  spokenAloudEndedAt = 0;
  spokenBefore = "";
  echoCarryUntil = 0;
  turnStreamUnsupported = false;
  talkWatch?.off();
  talkWatch = null;
  talkScopeKey = null;
  pinnedSpeech = null;
  resetTalkRequests();
  talkLineFor = null;
  relayUpdateFor = null;
  hostBridge = null;
  if (ttsPlayer) {
    ttsPlayer.stop();
    ttsPlayer = null;
  }
  state = createInitialState();
  for (const listener of listeners) listener();
}
