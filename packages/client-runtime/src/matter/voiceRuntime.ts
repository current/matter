// Voice Mode on a native runtime (the phone's audio module, like the desktop helper): how its
// events become the session the screen draws. The shape it hands out is the `VoiceSessionInput`
// that matter/voice-assistant/voiceSessionView.ts turns into states and captions, so every
// surface agrees on what Listening, Thinking, Speaking, Muted and Paused mean.

import { withoutSpeechTags } from "@t3tools/shared/matterSpeechTags";
import { msg } from "gt-i18n";

export type VoiceRuntimeStatus = "idle" | "connecting" | "listening" | "thinking" | "speaking";
export type VoiceEndpointPreset = "fast" | "balanced" | "patient";
export type VoiceEffectiveMode = "live" | "takeTurns";
export type VoiceTurnOutcome = "drained" | "interrupted" | "failed" | "cancelled";
export type VoiceWorkStatus =
  | "queued"
  | "running"
  | "needsInput"
  | "cancelling"
  | "cancelled"
  | "completed"
  | "failed";

export interface VoiceRuntimeTurn {
  readonly id: number;
  readonly role: "user" | "assistant";
  readonly text: string;
  /** Epoch ms the turn started; the chat sorts by it. */
  readonly at: number;
  /** The reply was cut off by your words. */
  readonly cut?: true;
  /** Your words reached nobody. */
  readonly unsent?: true;
  /** The host's own number for this turn. */
  readonly serverTurn?: number;
}

export type VoiceRouteKind =
  | "speaker"
  | "receiver"
  | "bluetooth"
  | "headphones"
  | "car"
  | "airplay"
  | "other";

export interface VoiceRuntimeRoute {
  readonly output: string;
  readonly kind: VoiceRouteKind;
  readonly processingActive?: boolean;
  readonly effectiveMode?: VoiceEffectiveMode;
}

export interface VoiceRuntimeWorkItem {
  readonly taskId: string;
  readonly turnId: number;
  readonly environmentId: string;
  readonly threadId: string;
  readonly runId: string;
  readonly revision: number;
  readonly status: VoiceWorkStatus;
  readonly summary: string;
  readonly requestId?: string;
}

export interface VoiceRuntimeApproval {
  readonly taskId: string;
  readonly environmentId: string;
  readonly threadId: string;
  readonly runId: string;
  readonly requestId: string;
  readonly text: string;
}

export interface VoiceRuntimeState {
  /** Voice Mode is on screen, from Start until End, whether or not audio runs. */
  readonly open: boolean;
  /** Monotonic local session epoch; stale events from prior epochs are rejected. */
  readonly epoch: number;
  readonly protocolVersion: 1 | 2;
  readonly status: VoiceRuntimeStatus;
  readonly mode: "handsfree" | "ptt";
  readonly effectiveMode: VoiceEffectiveMode;
  readonly processingActive: boolean;
  readonly endpointPreset: VoiceEndpointPreset;
  readonly captureReady: boolean;
  readonly recognitionReady: boolean;
  readonly playbackReady: boolean;
  readonly muted: boolean;
  /**
   * The session stopped while still on screen: a call or Siri took the audio, or nobody spoke for
   * a while. Resume starts it again; it is never inferred from a quiet mic.
   */
  readonly paused: boolean;
  readonly pausedBy: "interruption" | "idle" | null;
  /** The interruption ended and iOS says the session may take the audio back. */
  readonly resumable: boolean;
  readonly reconnecting: boolean;
  readonly reconnectAttempt: number;
  readonly reconnectDeadlineAt: number | null;
  /** Unacknowledged audio dropped during a reconnect outage; cleared on next speech or close. */
  readonly audioGapMs: number;
  readonly idleWarning: boolean;
  readonly liveTranscript: string;
  readonly lastUserText: string;
  readonly lastReply: string;
  readonly turns: ReadonlyArray<VoiceRuntimeTurn>;
  /** The assistant turn the current reply text writes into, or null before the first reply chunk. */
  readonly replyTurnId: number | null;
  /** The server's turn that reply came from: a line it speaks on its own starts a new one. */
  readonly replyServerTurn: number | null;
  /**
   * A final transcript arrived; show Thinking until the runtime takes it up (or 1.5 s pass). What
   * it still says about an earlier turn doesn't end that.
   */
  readonly answering: boolean;
  readonly interrupted: boolean;
  readonly pendingLaunch: boolean;
  readonly pendingLaunchId: string | null;
  /** The spoken launch line while a thread launch can still be cancelled. */
  readonly launchLine: string | null;
  readonly workItems: ReadonlyArray<VoiceRuntimeWorkItem>;
  /** Local pending cancel requests tracked separately from authoritative server workItems. */
  readonly cancellingTaskIds: ReadonlyArray<string>;
  readonly pendingApproval: VoiceRuntimeApproval | null;
  readonly activeTurnId: number | null;
  readonly activeGenerationId: number | null;
  readonly lastTurnOutcome: VoiceTurnOutcome | null;
  readonly error: string | null;
  readonly micBlocked: boolean;
  readonly route: VoiceRuntimeRoute | null;
  /** Epoch ms of the last speech or reply, for ending a forgotten session. */
  readonly lastActivityAt: number;
  readonly latency: {
    readonly connectMs: number | null;
    readonly micReadyMs: number | null;
    readonly endToAudibleMs: number | null;
    readonly model: string | null;
  };
  readonly nextTurnId: number;
}

export type VoiceRuntimeEvent = (
  | {
      readonly type: "status";
      readonly status: VoiceRuntimeStatus;
      readonly mode: "handsfree" | "ptt" | null;
      /** Why an idle status came: a request, an error, the system's interruption, a closed socket. */
      readonly reason?: string;
    }
  | {
      readonly type: "ready";
      readonly version: 1 | 2;
      readonly mode: VoiceEffectiveMode;
      readonly processingActive: boolean;
      readonly routeClass?: string;
      readonly captureReady: boolean;
      readonly recognitionReady: boolean;
      readonly playbackReady: boolean;
      readonly muted: boolean;
      readonly serverEpoch?: number;
    }
  | {
      readonly type: "reconnecting";
      readonly attempt: number;
      readonly deadlineAt: number;
      readonly reason?: string;
    }
  | { readonly type: "reconnected" }
  | { readonly type: "audio-gap"; readonly droppedMs: number }
  | { readonly type: "idle-warning" }
  | { readonly type: "work"; readonly work: VoiceRuntimeWorkItem }
  | {
      readonly type: "turn";
      readonly turnId: number;
      readonly generationId?: number;
      readonly state: VoiceRuntimeStatus | "done" | "cancelled";
      readonly outcome?: VoiceTurnOutcome;
    }
  | { readonly type: "transcript"; readonly text: string; readonly final: boolean }
  | { readonly type: "reply"; readonly text: string; readonly turnId?: number | null }
  | { readonly type: "interrupted" }
  | { readonly type: "mic-permission"; readonly permission: "granted" | "denied" | "undetermined" }
  | {
      readonly type: "confirm";
      readonly id?: string;
      readonly turnId?: number;
      readonly text: string;
      readonly deadlineAt: number;
      readonly outcome: string | null;
    }
  | {
      readonly type: "session";
      readonly micReadyMs: number | null;
      readonly connectMs: number | null;
      readonly model: string | null;
    }
  | {
      readonly type: "latency";
      readonly turn: { readonly endToAudibleMs: number | null; readonly model: string | null };
    }
  | {
      readonly type: "error";
      readonly message: string;
      readonly fatal?: boolean;
      /**
       * `idle`: the host ended a session nobody spoke in; nothing failed. `unsent:<turnId>`: that
       * turn's words were kept out of the chat, and the voice says why.
       */
      readonly code?: "idle" | `unsent:${number}`;
    }
  | { readonly type: "system"; readonly kind: "interrupted" | "resumable" | "ended" }
  | {
      readonly type: "route";
      readonly output: string;
      readonly kind: string;
      readonly processingActive?: boolean;
      readonly effectiveMode?: VoiceEffectiveMode;
      readonly captureReady?: boolean;
    }
  | { readonly type: "vad"; readonly speech: boolean }
) & {
  readonly epoch?: number;
};

/** A session nobody speaks in for this long ends itself (as on desktop). */
export const VOICE_IDLE_END_MS = 10 * 60_000;
/** How long Thinking shows after your words before the runtime confirms it. */
export const VOICE_ANSWER_SETTLE_MS = 1_500;
const MAX_TURNS = 40;
const MAX_WORK_ITEMS = 32;

const ROUTE_KINDS: ReadonlySet<string> = new Set([
  "speaker",
  "receiver",
  "bluetooth",
  "headphones",
  "car",
  "airplay",
]);

export function isHeadphoneVoiceRoute(kind: string): boolean {
  return kind === "headphones" || kind === "bluetooth";
}

/** Aligns with Slice A server: `live` requires both `processingActive` and `bargeIn`. */
export function resolveEffectiveVoiceMode(input: {
  readonly requestedMode: VoiceEffectiveMode;
  readonly routeKind: string;
  readonly processingActive: boolean;
  readonly bargeIn: boolean;
}): VoiceEffectiveMode {
  if (input.requestedMode === "takeTurns" || !input.bargeIn || !input.processingActive) {
    return "takeTurns";
  }
  return "live";
}

function isVoiceWorkTerminal(status: VoiceWorkStatus): boolean {
  return status === "completed" || status === "failed" || status === "cancelled";
}

export function effectiveVoiceWorkStatus(
  item: VoiceRuntimeWorkItem,
  cancellingTaskIds: ReadonlyArray<string>,
): VoiceWorkStatus {
  if (!isVoiceWorkTerminal(item.status) && cancellingTaskIds.includes(item.taskId)) {
    return "cancelling";
  }
  return item.status;
}

export function canSendVoiceCommand(state: VoiceRuntimeState): boolean {
  return (
    state.open &&
    !state.paused &&
    !state.reconnecting &&
    state.status !== "idle" &&
    state.status !== "connecting"
  );
}

export function isVoiceRuntimeTerminated(state: VoiceRuntimeState): boolean {
  return !state.open || (!state.paused && (state.status === "idle" || state.micBlocked));
}

export function activeVoiceWorkItems(
  state: VoiceRuntimeState,
): ReadonlyArray<VoiceRuntimeWorkItem> {
  return state.workItems.filter((item) => !isVoiceWorkTerminal(item.status));
}

/**
 * Selects up to `maxVisible` (default 4, matching Slice A's 4 concurrent jobs) work items,
 * keeping every active job visible and filling remaining slots with recent terminal items.
 */
export function selectVisibleVoiceWorkItems(
  items: ReadonlyArray<VoiceRuntimeWorkItem>,
  maxVisible = 4,
): ReadonlyArray<VoiceRuntimeWorkItem> {
  if (items.length <= maxVisible) return items;
  const active = items.filter((item) => !isVoiceWorkTerminal(item.status));
  if (active.length >= maxVisible) return active.slice(-maxVisible);
  const terminal = items.filter((item) => isVoiceWorkTerminal(item.status));
  const kept = new Set<string>([
    ...active.map((item) => item.taskId),
    ...terminal.slice(-(maxVisible - active.length)).map((item) => item.taskId),
  ]);
  return items.filter((item) => kept.has(item.taskId));
}

function derivePendingApproval(
  workItems: ReadonlyArray<VoiceRuntimeWorkItem>,
  cancellingTaskIds: ReadonlyArray<string> = [],
): VoiceRuntimeApproval | null {
  const waiting = workItems.find(
    (item) =>
      item.status === "needsInput" &&
      !cancellingTaskIds.includes(item.taskId) &&
      typeof item.requestId === "string" &&
      item.requestId.trim().length > 0 &&
      item.runId.trim().length > 0,
  );
  if (!waiting?.requestId) return null;
  return {
    taskId: waiting.taskId,
    environmentId: waiting.environmentId,
    threadId: waiting.threadId,
    runId: waiting.runId,
    requestId: waiting.requestId,
    text: waiting.summary,
  };
}

function upsertWorkItem(
  items: ReadonlyArray<VoiceRuntimeWorkItem>,
  incoming: VoiceRuntimeWorkItem,
): ReadonlyArray<VoiceRuntimeWorkItem> | null {
  const index = items.findIndex((item) => item.taskId === incoming.taskId);
  if (index >= 0) {
    const existing = items[index]!;
    // Server increments revision on every transition; reject stale or conflicting equal revisions.
    if (incoming.revision <= existing.revision) return null;
    const next = items.slice();
    next[index] = incoming;
    return next;
  }
  const next = [...items, incoming];
  if (next.length <= MAX_WORK_ITEMS) return next;
  const evictIndex = next.findIndex((item) => isVoiceWorkTerminal(item.status));
  if (evictIndex >= 0) {
    next.splice(evictIndex, 1);
    return next;
  }
  return next.slice(-MAX_WORK_ITEMS);
}

export const VOICE_RUNTIME_CLOSED: VoiceRuntimeState = {
  open: false,
  epoch: 0,
  protocolVersion: 1,
  status: "idle",
  mode: "handsfree",
  effectiveMode: "live",
  processingActive: true,
  endpointPreset: "balanced",
  captureReady: false,
  recognitionReady: false,
  playbackReady: false,
  muted: false,
  paused: false,
  pausedBy: null,
  resumable: false,
  reconnecting: false,
  reconnectAttempt: 0,
  reconnectDeadlineAt: null,
  audioGapMs: 0,
  idleWarning: false,
  liveTranscript: "",
  lastUserText: "",
  lastReply: "",
  turns: [],
  replyTurnId: null,
  replyServerTurn: null,
  answering: false,
  interrupted: false,
  pendingLaunch: false,
  pendingLaunchId: null,
  launchLine: null,
  workItems: [],
  cancellingTaskIds: [],
  pendingApproval: null,
  activeTurnId: null,
  activeGenerationId: null,
  lastTurnOutcome: null,
  error: null,
  micBlocked: false,
  route: null,
  lastActivityAt: 0,
  latency: { connectMs: null, micReadyMs: null, endToAudibleMs: null, model: null },
  nextTurnId: 1,
};

/** Start (or Resume): the session is open and connecting; captions and history carry over. */
export function openVoiceRuntime(
  state: VoiceRuntimeState,
  nowMs: number,
  options?: {
    readonly epoch?: number;
    readonly endpointPreset?: VoiceEndpointPreset;
  },
): VoiceRuntimeState {
  return {
    ...state,
    open: true,
    epoch: options?.epoch ?? state.epoch + 1,
    status: "connecting",
    endpointPreset: options?.endpointPreset ?? state.endpointPreset,
    captureReady: false,
    recognitionReady: false,
    playbackReady: false,
    paused: false,
    pausedBy: null,
    resumable: false,
    reconnecting: false,
    reconnectAttempt: 0,
    reconnectDeadlineAt: null,
    audioGapMs: 0,
    idleWarning: false,
    error: null,
    micBlocked: false,
    liveTranscript: "",
    answering: false,
    interrupted: false,
    pendingLaunch: false,
    pendingLaunchId: null,
    launchLine: null,
    cancellingTaskIds: [],
    // The server replays the attached lease's jobs after ready, including recovered work.
    workItems: [],
    pendingApproval: null,
    lastActivityAt: nowMs,
  };
}

/** End: everything goes, and words still being heard are dropped, not kept as a stale bubble. */
export function closeVoiceRuntime(): VoiceRuntimeState {
  return VOICE_RUNTIME_CLOSED;
}

export function pauseVoiceRuntime(
  state: VoiceRuntimeState,
  by: "interruption" | "idle",
): VoiceRuntimeState {
  return {
    ...state,
    status: "idle",
    paused: true,
    pausedBy: by,
    resumable: false,
    reconnecting: false,
    reconnectAttempt: 0,
    reconnectDeadlineAt: null,
    idleWarning: false,
    liveTranscript: "",
    answering: false,
    pendingLaunch: false,
    pendingLaunchId: null,
    launchLine: null,
    cancellingTaskIds: [],
    pendingApproval: derivePendingApproval(state.workItems),
  };
}

/** Mute drops the words still being heard and any unacknowledged gap; the reply keeps playing. */
export function muteVoiceRuntime(state: VoiceRuntimeState, muted: boolean): VoiceRuntimeState {
  return muted ? { ...state, muted, liveTranscript: "", audioGapMs: 0 } : { ...state, muted };
}

/** Marks the reply being spoken as cut off where the voice stopped. */
function withReplyCut(state: VoiceRuntimeState): VoiceRuntimeState["turns"] {
  const id = state.replyTurnId;
  return id === null
    ? state.turns
    : state.turns.map((turn) => (turn.id === id ? { ...turn, cut: true as const } : turn));
}

/** Stops local spoken output state without cancelling background work or ending the call. */
export function stopVoiceSpeechState(state: VoiceRuntimeState): VoiceRuntimeState {
  if (!state.open) return state;
  return {
    ...state,
    turns: state.status === "speaking" ? withReplyCut(state) : state.turns,
    status: state.status === "speaking" ? "listening" : state.status,
    interrupted: false,
  };
}

/**
 * Tracks a local pending cancel request separately from authoritative server `workItems`.
 * Refuses when offline/reconnecting/paused so unsent cancels never falsely display `cancelling`.
 */
export function markVoiceWorkCancelling(
  state: VoiceRuntimeState,
  taskId: string,
): VoiceRuntimeState {
  if (!canSendVoiceCommand(state) || !taskId) return state;
  const existing = state.workItems.find((item) => item.taskId === taskId);
  if (!existing || isVoiceWorkTerminal(existing.status) || existing.status === "cancelling") {
    return state;
  }
  if (state.cancellingTaskIds.includes(taskId)) return state;
  const cancellingTaskIds = [...state.cancellingTaskIds, taskId];
  return {
    ...state,
    cancellingTaskIds,
    pendingApproval: derivePendingApproval(state.workItems, cancellingTaskIds),
  };
}

export function settleVoiceAnswer(state: VoiceRuntimeState): VoiceRuntimeState {
  return state.answering ? { ...state, answering: false } : state;
}

function withTurn(
  state: VoiceRuntimeState,
  role: VoiceRuntimeTurn["role"],
  text: string,
  nowMs: number,
): VoiceRuntimeState {
  const turn: VoiceRuntimeTurn = { id: state.nextTurnId, role, text, at: nowMs };
  return {
    ...state,
    turns: [...state.turns, turn].slice(-MAX_TURNS),
    nextTurnId: state.nextTurnId + 1,
  };
}

/** Your newest words, unless the host already took them up as a turn. */
function newestUnnumbered(state: VoiceRuntimeState): VoiceRuntimeTurn | undefined {
  const said = state.turns.findLast((turn) => turn.role === "user");
  return said?.serverTurn === undefined ? said : undefined;
}

function withServerTurn(state: VoiceRuntimeState, serverTurn: number) {
  const said = newestUnnumbered(state);
  return said
    ? state.turns.map((turn) => (turn === said ? { ...turn, serverTurn } : turn))
    : state.turns;
}

export function reduceVoiceRuntime(
  state: VoiceRuntimeState,
  event: VoiceRuntimeEvent,
  nowMs: number,
): VoiceRuntimeState {
  if (!state.open) return state;
  if (event.epoch !== undefined && event.epoch !== state.epoch) return state;
  switch (event.type) {
    case "ready": {
      // Adopt server's authoritative `ready.voice.mode` and settle listening status directly.
      return {
        ...state,
        status: "listening",
        protocolVersion: event.version,
        effectiveMode: event.mode,
        processingActive: event.processingActive,
        captureReady: event.captureReady,
        recognitionReady: event.recognitionReady,
        playbackReady: event.playbackReady,
        reconnecting: false,
        reconnectAttempt: 0,
        reconnectDeadlineAt: null,
        cancellingTaskIds: [],
        pendingApproval: derivePendingApproval(state.workItems),
        error: null,
        micBlocked: false,
        idleWarning: false,
        lastActivityAt: nowMs,
      };
    }
    case "reconnecting":
      if (state.paused) return state;
      return {
        ...state,
        status: "connecting",
        reconnecting: true,
        reconnectAttempt: event.attempt,
        reconnectDeadlineAt: event.deadlineAt,
        cancellingTaskIds: [],
        pendingApproval: derivePendingApproval(state.workItems),
        error: null,
        liveTranscript: "",
        answering: false,
      };
    case "reconnected":
      return {
        ...state,
        status: state.status === "connecting" ? "listening" : state.status,
        reconnecting: false,
        reconnectAttempt: 0,
        reconnectDeadlineAt: null,
        error: null,
        idleWarning: false,
        lastActivityAt: nowMs,
      };
    case "audio-gap":
      if (event.droppedMs <= 0) return state;
      return { ...state, audioGapMs: state.audioGapMs + event.droppedMs };
    case "idle-warning":
      return state.idleWarning ? state : { ...state, idleWarning: true };
    case "work": {
      const workItems = upsertWorkItem(state.workItems, event.work);
      if (workItems === null) return state;
      const cancellingTaskIds =
        isVoiceWorkTerminal(event.work.status) || event.work.status === "cancelling"
          ? state.cancellingTaskIds.filter((id) => id !== event.work.taskId)
          : state.cancellingTaskIds;
      const before = state.workItems.find((item) => item.taskId === event.work.taskId);
      return {
        ...state,
        ...(before?.status === event.work.status ? {} : { lastActivityAt: nowMs }),
        workItems,
        cancellingTaskIds,
        pendingApproval: derivePendingApproval(workItems, cancellingTaskIds),
      };
    }
    case "turn": {
      const nextStatus =
        event.state === "done" || event.state === "cancelled"
          ? state.status === "speaking" || state.status === "thinking"
            ? "listening"
            : state.status
          : event.state;
      return {
        ...state,
        status: state.reconnecting ? state.status : nextStatus,
        ...(event.state === "thinking" ? { turns: withServerTurn(state, event.turnId) } : {}),
        activeTurnId: event.turnId,
        activeGenerationId: event.generationId ?? event.turnId,
        ...(event.outcome ? { lastTurnOutcome: event.outcome } : {}),
        answering: state.answering && event.state !== "thinking" && !!newestUnnumbered(state),
        ...(event.state === "speaking" ? { interrupted: false, lastActivityAt: nowMs } : {}),
      };
    }
    case "status":
      if (event.status === "idle") {
        // A stop we asked for (End, Pause, Resume's restart) is already reflected; only the
        // runtime ending by itself changes the screen here.
        if (event.reason === "request" || event.reason === "restart" || state.paused) return state;
        if (event.reason === "interrupted") return pauseVoiceRuntime(state, "interruption");
        return {
          ...state,
          status: "idle",
          reconnecting: false,
          reconnectAttempt: 0,
          reconnectDeadlineAt: null,
          cancellingTaskIds: [],
          pendingApproval: derivePendingApproval(state.workItems),
          idleWarning: false,
          liveTranscript: "",
          answering: false,
          pendingLaunch: false,
          pendingLaunchId: null,
          launchLine: null,
          // A socket that closed without an error still needs a way back.
          error:
            state.error ??
            (event.reason === "closed" || event.reason === "expired"
              ? msg("Voice Mode lost its connection.")
              : null),
        };
      }
      // Playback/assistant status events must never abort an active transport reconnect.
      if (state.reconnecting && event.status !== "connecting") return state;
      return {
        ...state,
        status: event.status,
        ...(event.mode ? { mode: event.mode } : {}),
        // A live status means the session runs on, so a passing error from the server goes.
        error: null,
        ...(event.status === "speaking"
          ? { interrupted: false, idleWarning: false, lastActivityAt: nowMs }
          : {}),
        answering:
          state.answering &&
          event.status !== "thinking" &&
          (event.status !== "speaking" || !!newestUnnumbered(state)),
        micBlocked: false,
      };
    case "transcript": {
      if (state.muted) return state;
      if (!event.final)
        return {
          ...state,
          liveTranscript: event.text,
          audioGapMs: 0,
          idleWarning: false,
          lastActivityAt: nowMs,
        };
      const text = event.text.trim();
      const next = text ? withTurn(state, "user", text, nowMs) : state;
      return {
        ...next,
        liveTranscript: "",
        audioGapMs: 0,
        idleWarning: false,
        lastUserText: text || state.lastUserText,
        replyTurnId: null,
        interrupted: false,
        answering: state.status !== "idle" && state.status !== "connecting",
        lastActivityAt: nowMs,
      };
    }
    case "reply": {
      const text = withoutSpeechTags(event.text);
      const serverTurn = event.turnId ?? null;
      const newServerTurn =
        serverTurn !== null &&
        state.replyServerTurn !== null &&
        serverTurn !== state.replyServerTurn;
      if (state.replyTurnId === null || newServerTurn) {
        const next = withTurn(state, "assistant", text, nowMs);
        return {
          ...next,
          replyTurnId: next.nextTurnId - 1,
          replyServerTurn: serverTurn,
          lastReply: text,
          idleWarning: false,
          lastActivityAt: nowMs,
        };
      }
      const id = state.replyTurnId;
      return {
        ...state,
        lastReply: text,
        idleWarning: false,
        lastActivityAt: nowMs,
        turns: state.turns.map((turn) => (turn.id === id ? { ...turn, text } : turn)),
      };
    }
    case "interrupted":
      return { ...state, interrupted: true, turns: withReplyCut(state) };
    case "mic-permission":
      return event.permission === "granted"
        ? { ...state, micBlocked: false }
        : {
            ...state,
            micBlocked: true,
            status: "idle",
            reconnecting: false,
            reconnectAttempt: 0,
            reconnectDeadlineAt: null,
          };
    case "confirm":
      return {
        ...state,
        pendingLaunch: event.outcome === null,
        pendingLaunchId: event.outcome === null ? (event.id ?? state.pendingLaunchId) : null,
        launchLine: event.outcome === null ? event.text || state.launchLine : null,
        idleWarning: false,
        lastActivityAt: nowMs,
      };
    case "session":
      return {
        ...state,
        latency: {
          ...state.latency,
          connectMs: event.connectMs ?? state.latency.connectMs,
          micReadyMs: event.micReadyMs ?? state.latency.micReadyMs,
          model: event.model ?? state.latency.model,
        },
      };
    case "latency":
      return {
        ...state,
        latency: {
          ...state.latency,
          endToAudibleMs: event.turn.endToAudibleMs,
          model: event.turn.model ?? state.latency.model,
        },
      };
    case "error":
      if (event.code === "idle") return pauseVoiceRuntime(state, "idle");
      if (event.code?.startsWith("unsent:")) {
        const turnId = Number(event.code.slice("unsent:".length));
        const said =
          state.turns.findLast((turn) => turn.serverTurn === turnId) ?? newestUnnumbered(state);
        return {
          ...state,
          turns: state.turns.map((turn) =>
            turn === said ? { ...turn, unsent: true as const } : turn,
          ),
        };
      }
      if (event.fatal === true) {
        return {
          ...state,
          status: "idle",
          error: event.message,
          reconnecting: false,
          reconnectAttempt: 0,
          reconnectDeadlineAt: null,
          cancellingTaskIds: [],
          pendingApproval: derivePendingApproval(state.workItems),
          liveTranscript: "",
          answering: false,
        };
      }
      // Recoverable/transient server error: keep the session and any reconnect active, and
      // revert local pending cancellations whose confirmation failed.
      return {
        ...state,
        error: event.message,
        cancellingTaskIds: [],
        pendingApproval: derivePendingApproval(state.workItems),
        liveTranscript: "",
        answering: false,
      };
    case "system":
      if (event.kind === "interrupted") return pauseVoiceRuntime(state, "interruption");
      if (event.kind === "resumable" && state.pausedBy === "interruption")
        return { ...state, resumable: true };
      return state;
    case "route": {
      const kind: VoiceRouteKind = ROUTE_KINDS.has(event.kind)
        ? (event.kind as VoiceRouteKind)
        : "other";
      const processingActive = event.processingActive ?? state.processingActive;
      const effectiveMode =
        event.effectiveMode ??
        resolveEffectiveVoiceMode({
          requestedMode: state.effectiveMode,
          routeKind: kind,
          processingActive,
          bargeIn: state.effectiveMode !== "takeTurns",
        });
      return {
        ...state,
        processingActive,
        effectiveMode,
        ...(event.captureReady !== undefined ? { captureReady: event.captureReady } : {}),
        route: {
          output: event.output,
          kind,
          ...(event.processingActive !== undefined
            ? { processingActive: event.processingActive }
            : {}),
          ...(event.effectiveMode !== undefined ? { effectiveMode: event.effectiveMode } : {}),
        },
      };
    }
    case "vad":
      return event.speech
        ? { ...state, audioGapMs: 0, idleWarning: false, lastActivityAt: nowMs }
        : state;
  }
}

/**
 * Whether an open, running session has gone without conversation long enough to pause itself.
 * Guards against stuck thinking/speaking/connecting states too, not only listening, and never
 * lets an unresolved background job hold the microphone open indefinitely. Only the run of the
 * chat you are talking in (`chatThreadId`) stops the clock: its reply is still to be spoken.
 */
export function voiceRuntimeIdle(
  state: VoiceRuntimeState,
  nowMs: number,
  chatThreadId: string | null = null,
): boolean {
  const owed = state.workItems.some(
    (item) =>
      item.threadId === chatThreadId && (item.status === "running" || item.status === "queued"),
  );
  return (
    !owed &&
    state.open &&
    !state.paused &&
    !state.reconnecting &&
    state.status !== "idle" &&
    state.lastActivityAt > 0 &&
    nowMs - state.lastActivityAt >= VOICE_IDLE_END_MS
  );
}

/**
 * The fields `deriveVoiceSessionView` reads. Levels stay 0: on the phone the orb reads them
 * natively, so they never cross into JavaScript.
 */
export function voiceRuntimeSessionInput(state: VoiceRuntimeState) {
  const phase =
    state.error !== null
      ? "error"
      : state.status === "thinking" || (state.answering && state.status === "listening")
        ? "thinking"
        : state.status === "speaking"
          ? "speaking"
          : "listening";
  const approval = state.pendingApproval
    ? {
        environmentId: state.pendingApproval.environmentId,
        threadId: state.pendingApproval.threadId,
        requestId: state.pendingApproval.requestId,
        threadTitle: "",
        text: state.pendingApproval.text,
      }
    : null;
  return {
    phase,
    speaking: state.status === "speaking",
    muted: state.muted,
    inputLevel: 0,
    outputLevel: 0,
    liveTranscript: state.liveTranscript,
    lastUserText: state.lastUserText,
    lastReply: state.lastReply,
    statusLabel: state.launchLine,
    error: state.error,
    micBlocked: state.micBlocked,
    interrupted: state.interrupted,
    pendingLaunch: state.pendingLaunch,
    approval,
    mode: state.mode,
  } as const;
}

/** Your finished words until the host has dealt with them: it speaks once they are in the chat. */
export function voiceSendingTurn(state: VoiceRuntimeState): VoiceRuntimeTurn | null {
  const last = state.turns.at(-1);
  const waiting = state.answering || state.status === "thinking";
  return waiting && state.error === null && last?.role === "user" && !last.unsent ? last : null;
}

/** Which of Voice Mode's keys a machine has. */
export interface VoiceModeKeys {
  readonly deepgram: boolean;
  readonly elevenlabs: boolean;
  readonly llm: boolean;
}

/** Reads a machine's `/tts-info`. A server too old to report `llmAvailable` counts as having it. */
export function voiceModeKeys(info: {
  readonly deepgramAvailable?: boolean | undefined;
  readonly elevenlabsAvailable?: boolean | undefined;
  readonly llmAvailable?: boolean | undefined;
}): VoiceModeKeys {
  return {
    deepgram: info.deepgramAvailable === true,
    elevenlabs: info.elevenlabsAvailable === true,
    llm: info.llmAvailable !== false,
  };
}

/**
 * Whether Voice Mode can hold a conversation, so clients offer it only then. The native runtime
 * (Mac app, iOS) refuses to start without all three keys. The browser and Android sessions answer
 * through a signed-in provider and speak with whatever voice there is, so they only have to hear.
 */
export function voiceModeWorks(input: {
  readonly keys: VoiceModeKeys | null;
  readonly nativeRuntime: boolean;
  /** Speech-to-text set up without Deepgram, where the session can use it. */
  readonly otherSpeechToText?: boolean;
}): boolean {
  const { keys } = input;
  if (keys === null) return false;
  if (input.nativeRuntime) return keys.deepgram && keys.elevenlabs && keys.llm;
  return keys.deepgram || input.otherSpeechToText === true;
}

/** The voice server's answer when a key is missing: setup fixes it, trying again doesn't. */
export function isVoiceKeyMissingError(detail: string | null): boolean {
  return detail !== null && /^Voice Mode needs a .+ key\.$/.test(detail);
}
