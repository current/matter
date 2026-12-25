import type {
  MatterVoiceCommand,
  MatterVoiceStart,
  MatterVoiceReady,
  MatterVoiceWork,
  MatterVoiceOutcome,
} from "../../packages/contracts/src/matterVoiceSession.ts";
import type {
  MatterGlobalVoiceActionRequest,
  MatterGlobalVoiceActionCancel,
  MatterGlobalVoiceActionResult,
  MatterGlobalVoiceProgress,
  MatterGlobalVoiceStart,
  MatterGlobalVoiceCapabilities,
} from "../../packages/contracts/src/matterGlobalVoice.ts";
// Voice Mode runtime wire formats, shared by the native helper's stdio, Electron main and the server.
// Times are epoch milliseconds with sub-millisecond precision: every process sits on the same Mac,
// so the wall clock is the one shared clock and no offsets are exchanged.

/** Reply audio the server streams: 24 kHz mono signed 16-bit little-endian. */
export const VOICE_PLAYBACK_SAMPLE_RATE = 24_000;

/**
 * Helper stdio framing, both directions: `u32 LE length` of what follows, `u8 kind`, payload.
 * - kind 1: UTF-8 JSON control message.
 * - kind 2 (helper → main): mic frame: `f64 LE capturedAt` then PCM (16 kHz, see above).
 * - kind 3 (main → helper): reply audio: `u32 LE turnId` then PCM (24 kHz, see above).
 */
export const VOICE_FRAME_JSON = 1;
export const VOICE_FRAME_MIC = 2;
export const VOICE_FRAME_PLAYBACK = 3;

export type VoiceHotkeyMode = "right-option" | "off";

export type VoiceNativeActionKind =
  | "open_app"
  | "open_url"
  | "set_volume"
  | "media"
  | "clipboard_read"
  | "focus_app";

export interface VoiceNativeAction {
  readonly kind: VoiceNativeActionKind;
  /** open_app / focus_app: app name; open_url: URL; media: "play_pause" | "next" | "previous". */
  readonly target?: string;
  /** set_volume: 0–100; volume "up"/"down" steps are resolved by the server first. */
  readonly level?: number;
}

/** Helper → main. */
export type VoiceHelperEvent =
  | { readonly type: "escape"; readonly sessionId: string }
  | { readonly type: "escape-support"; readonly sessionId: string; readonly supported: boolean }
  | {
      readonly type: "hello";
      readonly version: string;
      readonly hotkey: "event-tap" | "poll" | "off";
      readonly outputLatencyMs: number;
      readonly inputLatencyMs: number;
      readonly micPermission: "granted" | "denied" | "undetermined";
      readonly apps: ReadonlyArray<string>;
    }
  /** `at` is the key event's own timestamp; `kind` follows the gesture rules in the helper. */
  | {
      readonly type: "hotkey";
      readonly kind: "toggle" | "ptt-down" | "ptt-up" | "ptt-cancel";
      readonly at: number;
    }
  /** First frame delivered after `startCapture`; `requestedAt` echoes the request. */
  | {
      readonly type: "mic-ready";
      readonly requestedAt: number;
      readonly engineStartedAt: number;
      readonly firstFrameAt: number;
      readonly source: "mic" | "inject";
    }
  | {
      readonly type: "mic-stopped";
      readonly at: number;
      readonly reason: "request" | "inject-end" | "error";
    }
  /** Local VAD on the echo-cancelled signal. `speechEnd` carries the last voiced frame's time. */
  | { readonly type: "vad"; readonly state: "speech" | "silence"; readonly at: number }
  /** VAD heard speech while a reply played; the helper has already ducked playback. */
  | { readonly type: "barge-in"; readonly at: number; readonly playedMs: number }
  | {
      readonly type: "playback";
      readonly turnId: number;
      readonly event: "started" | "drained" | "stalled" | "flushed";
      readonly at: number;
      /** started: when the first sample reaches the speaker (at + output latency). */
      readonly audibleAt?: number;
      /** Milliseconds of this turn's audio played so far. */
      readonly playedMs: number;
      readonly stallMs?: number;
    }
  /** About 15 Hz while capturing or playing, for the voice wave. */
  | {
      readonly type: "level";
      readonly input: number;
      readonly output: number;
      readonly playedMs?: number;
    }
  | {
      readonly type: "action-result";
      readonly id: string;
      readonly ok: boolean;
      readonly summary: string;
      readonly startedAt: number;
      readonly finishedAt: number;
    }
  | { readonly type: "pong"; readonly sentAt: number; readonly at: number }
  | { readonly type: "error"; readonly message: string };

/** Main → helper. */
export type VoiceHelperCommand =
  | { readonly type: "escape-session"; readonly sessionId: string | null }
  | {
      readonly type: "config";
      readonly hotkey: VoiceHotkeyMode;
      readonly prebufferMs: number;
      /** Tests: play every reply through the whole path at zero volume. */
      readonly silentOutput?: boolean;
    }
  /** `inject`: a 16 kHz mono 16-bit WAV streamed in real time instead of the mic (tests only). */
  | { readonly type: "start-capture"; readonly requestedAt: number; readonly inject?: string }
  | { readonly type: "stop-capture" }
  /** Stop a turn's audio now and drop what is buffered. */
  | { readonly type: "flush"; readonly turnId: number }
  /** No more audio is coming for this turn; report `drained` once it has played. */
  | { readonly type: "end-of-turn-audio"; readonly turnId: number }
  | { readonly type: "duck"; readonly gain: number }
  | { readonly type: "unduck" }
  | { readonly type: "action"; readonly id: string; readonly action: VoiceNativeAction }
  | { readonly type: "ping"; readonly sentAt: number }
  | { readonly type: "quit" };

/** v1 sends raw PCM. With start.voice.version 2 each mic frame starts with a u32 LE
 * micSeq, starting at one and continuing after ready.voice.micSeq on resume.
 * Reply audio keeps the turn prefix. Each turn has one generation with the same ID. */
export function encodeVoiceMicFrame(micSeq: number, pcm: Uint8Array) {
  return encodeTurnAudio(micSeq, pcm);
}

export type VoiceRuntimeClientMessage =
  | typeof MatterVoiceCommand.Type
  | MatterGlobalVoiceActionResult
  | ({
      readonly type: "start";
      readonly voice?: MatterVoiceStart;
      readonly mode: "handsfree" | "ptt";
      /** Installed app names from the helper, for keyterms and command matching. */
      readonly apps: ReadonlyArray<string>;
      readonly activeThreadId?: string | null;
    } & (MatterGlobalVoiceStart | { readonly origin?: "thread" }))
  | { readonly type: "ptt-end"; readonly throughMicSeq?: number; readonly at: number }
  /** The helper's local VAD heard speech begin; far earlier than the first transcript. */
  | { readonly type: "speech-start"; readonly at: number }
  | {
      readonly type: "barge-in";
      readonly candidateId?: string;
      readonly generationId?: number;
      readonly at: number;
      readonly playedMs: number;
    }
  | {
      readonly type: "playback";
      readonly generationId?: number;
      readonly playedSamples?: number;
      readonly turnId: number;
      readonly event: "started" | "drained" | "flushed" | "stalled";
      readonly at: number;
      readonly playedMs: number;
    }
  | {
      readonly type: "action-result";
      readonly id: string;
      readonly ok: boolean;
      readonly summary: string;
    }
  | { readonly type: "cancel" }
  /** The on-screen Cancel for a pending thread launch. */
  | { readonly type: "cancel-launch" }
  | { readonly type: "stop" };

export type VoiceTurnState = "listening" | "thinking" | "speaking" | "done" | "cancelled";

/** Server → main: reply PCM as binary frames (`u32 LE turnId` + PCM), plus these. */
export type VoiceRuntimeServerMessage = (
  | MatterVoiceWork
  | { readonly type: "ping" | "idle-warning" | "mic-ack"; readonly micSeq: number }
  | MatterGlobalVoiceActionRequest
  | MatterGlobalVoiceActionCancel
  | MatterGlobalVoiceProgress
  | {
      readonly type: "ready";
      readonly voice?: MatterVoiceReady;
      readonly capabilities?: MatterGlobalVoiceCapabilities;
      readonly at: number;
      readonly sttReadyAt: number;
      readonly ttsReadyAt: number;
      readonly model: string;
    }
  | {
      readonly type: "transcript";
      readonly kind: "update" | "eager" | "resumed" | "final";
      readonly text: string;
      readonly at: number;
    }
  | {
      readonly type: "turn";
      readonly turnId: number;
      readonly state: VoiceTurnState;
      readonly outcome?: typeof MatterVoiceOutcome.Type;
      readonly at: number;
      readonly userText?: string;
    }
  /** The reply's text so far, as it is sent to speech. */
  | { readonly type: "reply"; readonly turnId: number; readonly text: string }
  | {
      readonly type: "action";
      readonly turnId: number;
      readonly id: string;
      readonly action: VoiceNativeAction;
    }
  /** A pending delegation; it starts at `deadlineAt` unless the user says stop. */
  | {
      readonly type: "confirm";
      readonly turnId: number;
      readonly id: string;
      readonly text: string;
      readonly deadlineAt: number;
      readonly outcome?: "started" | "cancelled" | "failed";
    }
  | { readonly type: "end-of-turn-audio"; readonly turnId: number }
  | { readonly type: "flush"; readonly turnId: number }
  /** What the words after a barge-in were: only `interrupt` stops the reply; the rest unduck it. */
  | {
      readonly type: "barge-in-result";
      readonly candidateId?: string;
      readonly outcome: "interrupt" | "backchannel" | "echo" | "noise";
      readonly at: number;
    }
  | {
      readonly type: "metrics";
      readonly turnId: number;
      readonly eagerAt: number | null;
      readonly endOfTurnAt: number | null;
      readonly llmStartAt: number | null;
      readonly firstTokenAt: number | null;
      readonly firstPhraseAt: number | null;
      readonly ttsFirstAudioAt: number | null;
      readonly speculative: boolean;
      readonly route: string;
      readonly model: string | null;
      readonly costUsd: number | null;
    }
  /**
   * `idle`: nobody spoke for ten minutes and the session ended itself; nothing went wrong.
   * `unsent:<turnId>`: that turn's words reached nobody, so the chat keeps them marked Not sent.
   * The turn is part of the code because the phone's native layer passes on only code and message.
   */
  | {
      readonly type: "error";
      readonly message: string;
      readonly fatal: boolean;
      readonly code?: "idle" | `unsent:${number}`;
    }
) & {
  readonly sessionId?: string;
  readonly epoch?: number;
  readonly eventSeq?: number;
  readonly generationId?: number;
};

/** Electron main → renderer: what the Voice Mode surfaces draw. */
export type VoiceBridgeStatus = "idle" | "connecting" | "listening" | "thinking" | "speaking";

/** One turn's latencies for the live readout; every value is milliseconds or null. */
export interface VoiceBridgeTurnLatency {
  readonly turnId: number;
  readonly route: string;
  readonly model: string | null;
  readonly speculative: boolean;
  /** Last voiced mic frame (helper VAD) to Flux's end of turn. */
  readonly endpointMs: number | null;
  readonly firstTokenMs: number | null;
  readonly ttsFirstAudioMs: number | null;
  /** Last voiced mic frame to the reply's first sample reaching the speaker. */
  readonly endToAudibleMs: number | null;
  readonly costUsd: number | null;
}

export type VoiceCaptureConflict = {
  readonly reason: "dictation" | "global-voice" | "other-window";
};

export type VoiceBridgeEvent =
  | MatterVoiceWork
  | { readonly type: "idle-warning" }
  | { readonly type: "reconnecting"; readonly audioGap: true }
  | {
      readonly type: "status";
      readonly status: VoiceBridgeStatus;
      readonly mode: "handsfree" | "ptt" | null;
    }
  | {
      readonly type: "hotkey";
      readonly kind: "toggle" | "ptt-down" | "ptt-up" | "ptt-cancel";
      readonly at: number;
    }
  | { readonly type: "transcript"; readonly text: string; readonly final: boolean }
  /** The server took the newest finished words up as this turn. */
  | { readonly type: "turn"; readonly turnId: number }
  | { readonly type: "reply"; readonly text: string }
  /** The user cut in and the reply stopped; the next transcript ends it. */
  | { readonly type: "interrupted" }
  | { readonly type: "mic-permission"; readonly permission: "granted" | "denied" | "undetermined" }
  | {
      readonly type: "level";
      readonly input: number;
      readonly output: number;
      readonly playedMs?: number;
    }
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
  | { readonly type: "latency"; readonly turn: VoiceBridgeTurnLatency }
  /** Hotkey press to the Voice Mode bar's first painted frame. */
  | { readonly type: "overlay"; readonly hotkeyToOverlayMs: number }
  /** Nobody spoke for ten minutes. */
  | { readonly type: "ended" }
  /** `fatal: false`: one turn went wrong and the session goes on. */
  | {
      readonly type: "error";
      readonly message: string;
      readonly fatal?: boolean;
      /** The turn whose words reached nobody. */
      readonly unsentTurn?: number;
    };

const textEncoder = new TextEncoder();

/** Encodes one helper stdio frame. */
export function encodeVoiceFrame(kind: number, payload: Uint8Array): Uint8Array {
  const out = new Uint8Array(5 + payload.byteLength);
  const view = new DataView(out.buffer);
  view.setUint32(0, 1 + payload.byteLength, true);
  out[4] = kind;
  out.set(payload, 5);
  return out;
}

export function encodeVoiceJsonFrame(message: VoiceHelperCommand | VoiceHelperEvent): Uint8Array {
  return encodeVoiceFrame(VOICE_FRAME_JSON, textEncoder.encode(JSON.stringify(message)));
}

/** Prefixes reply PCM with its turn id, for the WebSocket and for the helper's kind-3 frames. */
export function encodeTurnAudio(turnId: number, pcm: Uint8Array): Uint8Array {
  const out = new Uint8Array(4 + pcm.byteLength);
  new DataView(out.buffer).setUint32(0, turnId, true);
  out.set(pcm, 4);
  return out;
}

export function decodeTurnAudio(data: Uint8Array): { turnId: number; pcm: Uint8Array } {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  return { turnId: view.getUint32(0, true), pcm: data.subarray(4) };
}

/** Splits a byte stream into helper frames; keeps a partial frame for the next chunk. */
export function createVoiceFrameReader(onFrame: (kind: number, payload: Uint8Array) => void) {
  let pending = new Uint8Array(0);
  return (chunk: Uint8Array) => {
    const joined = new Uint8Array(pending.byteLength + chunk.byteLength);
    joined.set(pending, 0);
    joined.set(chunk, pending.byteLength);
    let offset = 0;
    while (joined.byteLength - offset >= 4) {
      const length = new DataView(joined.buffer, joined.byteOffset + offset, 4).getUint32(0, true);
      if (length < 1 || length > 4 * 1024 * 1024)
        throw new Error(`bad voice frame length ${length}`);
      if (joined.byteLength - offset - 4 < length) break;
      const kind = joined[offset + 4]!;
      onFrame(kind, joined.subarray(offset + 5, offset + 4 + length));
      offset += 4 + length;
    }
    pending = joined.slice(offset);
  };
}
