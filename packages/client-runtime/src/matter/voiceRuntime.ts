// Voice Mode on a native runtime (the phone's audio module, like the desktop helper): how its
// events become the session the screen draws. The shape it hands out is the `VoiceSessionInput`
// that matter/voice-assistant/voiceSessionView.ts turns into states and captions, so every
// surface agrees on what Listening, Thinking, Speaking, Muted and Paused mean.

import { msg } from "gt-i18n";

export type VoiceRuntimeStatus = "idle" | "connecting" | "listening" | "thinking" | "speaking";

export interface VoiceRuntimeTurn {
  readonly id: number;
  readonly role: "user" | "assistant";
  readonly text: string;
  /** Epoch ms the turn started; the chat sorts by it. */
  readonly at: number;
  /** The reply was cut off by your words. */
  readonly cut?: true;
}

export type VoiceRouteKind =
  | "speaker"
  | "receiver"
  | "bluetooth"
  | "headphones"
  | "car"
  | "airplay"
  | "other";

export interface VoiceRuntimeState {
  /** Voice Mode is on screen, from Start until End, whether or not audio runs. */
  readonly open: boolean;
  readonly status: VoiceRuntimeStatus;
  readonly mode: "handsfree" | "ptt";
  readonly muted: boolean;
  /**
   * The session stopped while still on screen: a call or Siri took the audio, or nobody spoke for
   * a while. Resume starts it again; it is never inferred from a quiet mic.
   */
  readonly paused: boolean;
  readonly pausedBy: "interruption" | "idle" | null;
  /** The interruption ended and iOS says the session may take the audio back. */
  readonly resumable: boolean;
  readonly liveTranscript: string;
  readonly lastUserText: string;
  readonly lastReply: string;
  readonly turns: ReadonlyArray<VoiceRuntimeTurn>;
  /** The assistant turn the current reply text writes into, or null before the first reply chunk. */
  readonly replyTurnId: number | null;
  /** The server's turn that reply came from: a line it speaks on its own starts a new one. */
  readonly replyServerTurn: number | null;
  /** A final transcript arrived; show Thinking until the runtime says so (or 1.5 s pass). */
  readonly answering: boolean;
  readonly interrupted: boolean;
  readonly pendingLaunch: boolean;
  /** The spoken launch line while a thread launch can still be cancelled. */
  readonly launchLine: string | null;
  readonly error: string | null;
  readonly micBlocked: boolean;
  readonly route: { readonly output: string; readonly kind: VoiceRouteKind } | null;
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

export type VoiceRuntimeEvent =
  | {
      readonly type: "status";
      readonly status: VoiceRuntimeStatus;
      readonly mode: "handsfree" | "ptt" | null;
      /** Why an idle status came: a request, an error, the system's interruption, a closed socket. */
      readonly reason?: string;
    }
  | { readonly type: "transcript"; readonly text: string; readonly final: boolean }
  | { readonly type: "reply"; readonly text: string; readonly turnId?: number | null }
  | { readonly type: "interrupted" }
  | { readonly type: "mic-permission"; readonly permission: "granted" | "denied" | "undetermined" }
  | {
      readonly type: "confirm";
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
  | { readonly type: "error"; readonly message: string }
  | { readonly type: "system"; readonly kind: "interrupted" | "resumable" | "ended" }
  | { readonly type: "route"; readonly output: string; readonly kind: string }
  | { readonly type: "vad"; readonly speech: boolean };

/** A session nobody speaks in for this long ends itself (as on desktop). */
export const VOICE_IDLE_END_MS = 10 * 60_000;
/** How long Thinking shows after your words before the runtime confirms it. */
export const VOICE_ANSWER_SETTLE_MS = 1_500;
const MAX_TURNS = 40;

const ROUTE_KINDS: ReadonlySet<string> = new Set([
  "speaker",
  "receiver",
  "bluetooth",
  "headphones",
  "car",
  "airplay",
]);

export const VOICE_RUNTIME_CLOSED: VoiceRuntimeState = {
  open: false,
  status: "idle",
  mode: "handsfree",
  muted: false,
  paused: false,
  pausedBy: null,
  resumable: false,
  liveTranscript: "",
  lastUserText: "",
  lastReply: "",
  turns: [],
  replyTurnId: null,
  replyServerTurn: null,
  answering: false,
  interrupted: false,
  pendingLaunch: false,
  launchLine: null,
  error: null,
  micBlocked: false,
  route: null,
  lastActivityAt: 0,
  latency: { connectMs: null, micReadyMs: null, endToAudibleMs: null, model: null },
  nextTurnId: 1,
};

/** Start (or Resume): the session is open and connecting; captions and history carry over. */
export function openVoiceRuntime(state: VoiceRuntimeState, nowMs: number): VoiceRuntimeState {
  return {
    ...state,
    open: true,
    status: "connecting",
    paused: false,
    pausedBy: null,
    resumable: false,
    error: null,
    micBlocked: false,
    liveTranscript: "",
    answering: false,
    interrupted: false,
    pendingLaunch: false,
    launchLine: null,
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
    liveTranscript: "",
    answering: false,
    pendingLaunch: false,
    launchLine: null,
  };
}

/** Mute drops the words still being heard; the reply keeps playing. */
export function muteVoiceRuntime(state: VoiceRuntimeState, muted: boolean): VoiceRuntimeState {
  return muted ? { ...state, muted, liveTranscript: "" } : { ...state, muted };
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

export function reduceVoiceRuntime(
  state: VoiceRuntimeState,
  event: VoiceRuntimeEvent,
  nowMs: number,
): VoiceRuntimeState {
  if (!state.open) return state;
  switch (event.type) {
    case "status":
      if (event.status === "idle") {
        // A stop we asked for (End, Pause, Resume's restart) is already reflected; only the
        // runtime ending by itself changes the screen here.
        if (event.reason === "request" || event.reason === "restart" || state.paused) return state;
        if (event.reason === "interrupted") return pauseVoiceRuntime(state, "interruption");
        return {
          ...state,
          status: "idle",
          liveTranscript: "",
          answering: false,
          pendingLaunch: false,
          // A socket that closed without an error still needs a way back.
          error:
            state.error ??
            (event.reason === "closed" ? msg("Voice Mode lost its connection.") : null),
        };
      }
      return {
        ...state,
        status: event.status,
        ...(event.mode ? { mode: event.mode } : {}),
        // A live status means the session runs on, so a passing error from the server goes.
        error: null,
        ...(event.status === "speaking" ? { interrupted: false, lastActivityAt: nowMs } : {}),
        ...(event.status === "thinking" || event.status === "speaking" ? { answering: false } : {}),
        micBlocked: false,
      };
    case "transcript": {
      if (state.muted) return state;
      if (!event.final) return { ...state, liveTranscript: event.text, lastActivityAt: nowMs };
      const text = event.text.trim();
      const next = text ? withTurn(state, "user", text, nowMs) : state;
      return {
        ...next,
        liveTranscript: "",
        lastUserText: text || state.lastUserText,
        replyTurnId: null,
        interrupted: false,
        answering: state.status === "listening",
        lastActivityAt: nowMs,
      };
    }
    case "reply": {
      const serverTurn = event.turnId ?? null;
      const newServerTurn =
        serverTurn !== null &&
        state.replyServerTurn !== null &&
        serverTurn !== state.replyServerTurn;
      if (state.replyTurnId === null || newServerTurn) {
        const next = withTurn(state, "assistant", event.text, nowMs);
        return {
          ...next,
          replyTurnId: next.nextTurnId - 1,
          replyServerTurn: serverTurn,
          lastReply: event.text,
        };
      }
      const id = state.replyTurnId;
      return {
        ...state,
        lastReply: event.text,
        turns: state.turns.map((turn) => (turn.id === id ? { ...turn, text: event.text } : turn)),
      };
    }
    case "interrupted": {
      const id = state.replyTurnId;
      return {
        ...state,
        interrupted: true,
        turns:
          id === null
            ? state.turns
            : state.turns.map((turn) => (turn.id === id ? { ...turn, cut: true as const } : turn)),
      };
    }
    case "mic-permission":
      return event.permission === "granted"
        ? { ...state, micBlocked: false }
        : { ...state, micBlocked: true, status: "idle" };
    case "confirm":
      return {
        ...state,
        pendingLaunch: event.outcome === null,
        launchLine: event.outcome === null ? event.text || state.launchLine : null,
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
      return { ...state, error: event.message, liveTranscript: "", answering: false };
    case "system":
      if (event.kind === "interrupted") return pauseVoiceRuntime(state, "interruption");
      if (event.kind === "resumable" && state.pausedBy === "interruption")
        return { ...state, resumable: true };
      return state;
    case "route":
      return {
        ...state,
        route: {
          output: event.output,
          kind: ROUTE_KINDS.has(event.kind) ? (event.kind as VoiceRouteKind) : "other",
        },
      };
    case "vad":
      return event.speech ? { ...state, lastActivityAt: nowMs } : state;
  }
}

/** Whether an open, running session has gone unspoken long enough to end itself. */
export function voiceRuntimeIdle(state: VoiceRuntimeState, nowMs: number): boolean {
  return (
    state.open &&
    !state.paused &&
    state.status === "listening" &&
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
    approval: null,
    mode: state.mode,
  } as const;
}
