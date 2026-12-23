import { msg } from "gt-react";
import { mSource as m } from "gt-react";
import { isProofBoundMatterApiConfig, matterApiFetch } from "../addons/matterApi";
import { PcmResampler } from "../speech/pcmResampler";
import type { VoiceSpeakRequest } from "../../../../matter/voice-assistant/types";
import { asMatterApiConfig } from "./voiceApiConfig";

const TARGET_SAMPLE_RATE = 16_000;
const PRE_SPEECH_MS = 400;
const PRE_SPEECH_SAMPLES = Math.round((TARGET_SAMPLE_RATE * PRE_SPEECH_MS) / 1000);
const TRAILING_PAD_MS = 260;
const TRAILING_PAD_SAMPLES = Math.round((TARGET_SAMPLE_RATE * TRAILING_PAD_MS) / 1000);
const MIN_UTTERANCE_MS = 220;
const DEFAULT_SILENCE_TIMEOUT_MS = 1700;
const DEFAULT_MAX_UTTERANCE_MS = 30_000;
const ONSET_MS = 140;
const DUCKED_ONSET_MS = 185;
const SCRIPT_BUFFER_SIZE = 2048;
const FLUX_CHUNK_MS = 80;
const FLUX_CHUNK_SAMPLES = Math.round((TARGET_SAMPLE_RATE * FLUX_CHUNK_MS) / 1000);
const FLUX_DEFAULT_CONNECT_TIMEOUT_MS = 5_000;
/** Local energy this loud for `ONSET_MS` is a voice: the first sign of a turn Flux reports later. */
const FLUX_VOICE_RMS = 0.018;
/** Sound that went quiet this long without Flux starting a turn was noise, not a turn's start. */
const FLUX_VOICE_QUIET_MS = 1200;
/** How far before Flux's StartOfTurn the local onset may put a turn's start. */
const FLUX_ONSET_LEAD_MAX_MS = 4000;
/** How long before Flux's StartOfTurn a voice the microphone's level never marked may have begun. */
const FLUX_START_LAG_MAX_MS = 1500;
const FLUX_WS_PATH = "/api/mattr/voice-assistant/flux";
const FLUX_WS_TICKET_PATH = "/api/auth/websocket-ticket/media";

export type DeepgramFluxTurnEventKind =
  | "StartOfTurn"
  | "Update"
  | "EagerEndOfTurn"
  | "TurnResumed"
  | "EndOfTurn";

export type DeepgramFluxServerMessage =
  | {
      readonly type: "Connected";
      readonly request_id?: string;
    }
  | {
      readonly type: "TurnInfo";
      readonly event: DeepgramFluxTurnEventKind;
      readonly transcript: string;
      readonly turn_index?: number;
      readonly end_of_turn_confidence?: number;
    }
  | {
      readonly type: "Error";
      readonly description?: string;
    };

export interface DeepgramFluxCaptureOptions {
  readonly getEndpointPreset?: () => "fast" | "balanced" | "patient";
  readonly onProcessing?: (active: boolean) => void;
  readonly getApiConfig: () => Promise<VoiceTtsApiConfig> | VoiceTtsApiConfig;
  readonly allowOverlap?: () => boolean;
  readonly getMicrophoneId?: (() => string | Promise<string>) | undefined;
  readonly fetchImpl?: typeof fetch | undefined;
  readonly webSocketImpl?: typeof WebSocket | undefined;
  readonly connectTimeoutMs?: number | undefined;
  readonly onLevel: (level: number) => void;
  readonly onSpeechStart: () => void;
  /** A turn ended with no words in it. */
  readonly onSpeechEnd?: () => void;
  readonly onLiveTranscript: (transcript: string) => void;
  /**
   * `startedAt` is when the turn's speech began (epoch ms), by the earliest sign of it: the
   * microphone's own level, which leads Flux's StartOfTurn, else that event's arrival.
   * `earliestStart` is how much earlier it may have begun when only Flux heard it begin, as its
   * event trails the voice; a start the microphone's level marked stands as it is.
   */
  readonly onFinalTranscript: (
    transcript: string,
    startedAt: number,
    earliestStart?: number,
  ) => void;
  readonly onFallbackToVad: (reason: string) => void;
  readonly onError: (message: string, cause?: unknown) => void;
}

export interface HandsFreeVadCaptureOptions {
  readonly allowOverlap?: () => boolean;
  readonly getMicrophoneId?: (() => string | Promise<string>) | undefined;
  readonly getSilenceTimeoutMs?: (() => number) | undefined;
  readonly silenceTimeoutMs?: number | undefined;
  readonly maxUtteranceMs?: number | undefined;
  readonly onLevel: (level: number) => void;
  readonly onSpeechStart: () => void;
  /** Speech began but was too short to make a clip. */
  readonly onSpeechEnd?: () => void;
  /** `startedAt` is when the clip's first sample was heard (epoch ms). */
  readonly onUtterance: (pcm16k: Float32Array, sampleRate: 16000, startedAt: number) => void;
  readonly onError: (message: string, cause?: unknown) => void;
}

export interface HandsFreeVadCapture {
  readonly refreshInput?: () => void;
  readonly start: () => Promise<void>;
  readonly stop: () => void;
  /**
   * Unmuting a capture that Mute closed opens it again: the promise resolves once the microphone
   * is heard again (or the reopen gave up, which its callbacks report).
   */
  readonly setMuted: (muted: boolean) => void | Promise<void>;
  readonly setSpeakingDuck: (speaking: boolean) => void;
  readonly isActive: () => boolean;
}

export interface VoiceTtsApiConfig {
  readonly baseUrl: string;
  readonly headers?: Readonly<Record<string, string>>;
}

export interface VoiceTtsPlayerOptions {
  readonly getApiConfig: () => Promise<VoiceTtsApiConfig> | VoiceTtsApiConfig;
  readonly fetchImpl?: typeof fetch | undefined;
  readonly onOutputLevel: (level: number) => void;
  readonly onSpeakingChange?: ((speaking: boolean) => void) | undefined;
}

/**
 * How a clip's playback finished: `ended` only when its audio played to its natural end, `stopped`
 * when it was cut off or replaced, `failed` when nothing could be played.
 */
export type VoicePlayback = "ended" | "stopped" | "failed";

export interface VoiceTtsPlayer {
  readonly prefetch?: (request: VoiceSpeakRequest) => void;
  readonly speak: (request: VoiceSpeakRequest) => Promise<VoicePlayback>;
  readonly stop: () => void;
  readonly isSpeaking: () => boolean;
}

function writeAscii(view: DataView, offset: number, text: string): void {
  for (let i = 0; i < text.length; i += 1) {
    view.setUint8(offset + i, text.charCodeAt(i));
  }
}

/** Encodes 16 kHz mono Float32 PCM into a standard 16-bit PCM WAV Blob. */
export function encodeWav16k(pcm: Float32Array): Blob {
  const numChannels = 1;
  const bitsPerSample = 16;
  const bytesPerSample = bitsPerSample / 8;
  const dataByteLength = pcm.length * bytesPerSample;
  const buffer = new ArrayBuffer(44 + dataByteLength);
  const view = new DataView(buffer);

  writeAscii(view, 0, "RIFF");
  view.setUint32(4, 36 + dataByteLength, true);
  writeAscii(view, 8, "WAVE");
  writeAscii(view, 12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, numChannels, true);
  view.setUint32(24, TARGET_SAMPLE_RATE, true);
  view.setUint32(28, TARGET_SAMPLE_RATE * numChannels * bytesPerSample, true);
  view.setUint16(32, numChannels * bytesPerSample, true);
  view.setUint16(34, bitsPerSample, true);
  writeAscii(view, 36, "data");
  view.setUint32(40, dataByteLength, true);

  let offset = 44;
  for (let i = 0; i < pcm.length; i += 1) {
    const sample = Math.max(-1, Math.min(1, pcm[i] ?? 0));
    const int16 = sample < 0 ? Math.round(sample * 0x8000) : Math.round(sample * 0x7fff);
    view.setInt16(offset, int16, true);
    offset += 2;
  }

  return new Blob([buffer], { type: "audio/wav" });
}

function resampleFallbackLinear(input: Float32Array, inputRate: number): Float32Array {
  if (inputRate === TARGET_SAMPLE_RATE || input.length === 0) return input.slice();
  const ratio = inputRate / TARGET_SAMPLE_RATE;
  const outputLength = Math.max(1, Math.round(input.length / ratio));
  const output = new Float32Array(outputLength);
  for (let i = 0; i < outputLength; i += 1) {
    const src = i * ratio;
    const low = Math.floor(src);
    const high = Math.min(input.length - 1, low + 1);
    const frac = src - low;
    output[i] = (input[low] ?? 0) * (1 - frac) + (input[high] ?? 0) * frac;
  }
  return output;
}

function concatFloat32(
  chunks: ReadonlyArray<Float32Array>,
  trimTrailingSamples: number,
): Float32Array {
  let total = 0;
  for (const chunk of chunks) total += chunk.length;
  const keepLength = Math.max(0, total - Math.max(0, trimTrailingSamples));
  const out = new Float32Array(keepLength);
  let offset = 0;
  for (const chunk of chunks) {
    if (offset >= keepLength) break;
    const take = Math.min(chunk.length, keepLength - offset);
    out.set(chunk.subarray(0, take), offset);
    offset += take;
  }
  return out;
}

function computeRms(samples: Float32Array): number {
  if (samples.length === 0) return 0;
  let energy = 0;
  for (let i = 0; i < samples.length; i += 1) {
    const sample = samples[i] ?? 0;
    energy += sample * sample;
  }
  return Math.sqrt(energy / samples.length);
}

function watchInput(
  initial: MediaStream,
  preferred: string,
  getPreferred: HandsFreeVadCaptureOptions["getMicrophoneId"],
  change: (stream: MediaStream) => void,
  failed: (cause?: unknown) => void,
) {
  const devices = navigator.mediaDevices;
  let current = initial;
  let closed = false;
  let switching = false;
  let retryNeeded = false;
  let fresh: ReturnType<typeof setTimeout> | undefined;
  const recover = async () => {
    if (closed) return;
    if (switching) {
      retryNeeded = true;
      return;
    }
    switching = true;
    try {
      const requested = (await getPreferred?.()) ?? "";
      const changed = requested !== preferred;
      const track = current.getAudioTracks?.()[0] ?? current.getTracks()[0];
      const lost = track?.readyState === "ended";
      if (
        !changed &&
        !lost &&
        (!preferred ||
          track?.getSettings?.().deviceId === preferred ||
          !(await devices.enumerateDevices()).some(
            (d) => d.kind === "audioinput" && d.deviceId === preferred,
          ))
      )
        return;
      if (closed) return;
      if (navigator.permissions?.query) {
        const permission = await navigator.permissions
          .query({ name: "microphone" })
          .catch(() => null);
        if (closed) return;
        if (permission && permission.state !== "granted") {
          if (lost) failed(new DOMException("Microphone", "NotAllowedError"));
          return;
        }
      }
      const next = await openHandsFreeMicrophone(requested);
      if (closed) {
        for (const t of next.getTracks()) t.stop();
        return;
      }
      try {
        change(next);
      } catch (error) {
        for (const t of next.getTracks()) t.stop();
        throw error;
      }
      preferred = requested;
      clearTimeout(fresh);
      fresh = setTimeout(() => {
        if (!closed) failed();
      }, 3000);
      for (const t of current.getTracks()) t.stop();
      current = next;
      listen();
    } catch (error) {
      if (!closed && current.getTracks().some((t) => t.readyState === "ended")) failed(error);
    } finally {
      switching = false;
      if (retryNeeded) {
        retryNeeded = false;
        void recover();
      }
    }
  };
  const listen = () => {
    for (const t of current.getTracks()) t.addEventListener("ended", recover, { once: true });
  };
  listen();
  devices.addEventListener?.("devicechange", recover);
  return {
    refresh: recover,
    frame: () => {
      if (fresh !== undefined && current.getAudioTracks?.()[0]?.readyState === "live") {
        clearTimeout(fresh);
        fresh = undefined;
      }
    },
    stop: () => {
      clearTimeout(fresh);
      closed = true;
      devices.removeEventListener?.("devicechange", recover);
    },
  };
}

async function openHandsFreeMicrophone(microphoneId: string): Promise<MediaStream> {
  if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
    throw new Error(m(msg("This browser can't use a microphone here. Open Matter over HTTPS.")));
  }
  const baseAudio: MediaTrackConstraints = {
    echoCancellation: true,
    noiseSuppression: true,
    autoGainControl: true,
  };
  const primary: MediaStreamConstraints = {
    audio: microphoneId ? { ...baseAudio, deviceId: { exact: microphoneId } } : baseAudio,
  };
  try {
    return await navigator.mediaDevices.getUserMedia(primary);
  } catch (error) {
    const name = typeof error === "object" && error !== null && "name" in error ? error.name : "";
    if (!microphoneId || (name !== "OverconstrainedError" && name !== "NotFoundError")) {
      throw error;
    }
    return navigator.mediaDevices.getUserMedia({ audio: baseAudio });
  }
}

/** Why the microphone didn't open, in words that say what to do. */
export function microphoneProblem(error: unknown): string {
  switch (error instanceof Error ? error.name : "") {
    case "NotFoundError":
    case "OverconstrainedError":
      return m(msg("No microphone found. Connect one, then retry."));
    case "NotReadableError":
    case "AbortError":
      return m(msg("Another app is using the microphone. Close it, then retry."));
    case "Error":
      return (error as Error).message;
    default:
      return m(msg("The microphone didn't open. Check it, then retry."));
  }
}

/** False while the browser would still ask: then nothing else may wait on an open connection. */
async function microphoneGranted(): Promise<boolean> {
  const permission = await navigator.permissions?.query?.({ name: "microphone" }).catch(() => null);
  return permission?.state === "granted";
}

/**
 * Continuous hands-free microphone capture with adaptive noise-floor VAD,
 * 400ms pre-speech ring buffer, speaker-ducked barge-in thresholding, and
 * silence-based utterance endpointing at 16 kHz mono Float32 PCM.
 */
export function createHandsFreeVadCapture(
  options: HandsFreeVadCaptureOptions,
): HandsFreeVadCapture {
  let active = false;
  let muted = false;
  let speakingDuck = false;
  let inputWatch: ReturnType<typeof watchInput> | undefined;
  let tailUntil = 0;
  const gated = () =>
    (speakingDuck || performance.now() < tailUntil) &&
    (options.allowOverlap?.() === false ||
      stream?.getAudioTracks?.()[0]?.getSettings?.().echoCancellation !== true);
  let startToken = 0;

  let stream: MediaStream | undefined;
  let audioContext: AudioContext | undefined;
  let sourceNode: MediaStreamAudioSourceNode | undefined;
  let processorNode: ScriptProcessorNode | undefined;
  let muteGainNode: GainNode | undefined;

  let resampler: PcmResampler | null = null;
  let noiseFloor = 0.008;
  let smoothedLevel = 0;
  let inSpeech = false;
  let onsetMs = 0;
  let silenceMs = 0;
  let speechDurationMs = 0;
  let speechStartedAt = 0;
  let preSpeechChunks: Float32Array[] = [];
  let preSpeechSamples = 0;
  let speechChunks: Float32Array[] = [];

  const resetSpeechBuffer = () => {
    inSpeech = false;
    onsetMs = 0;
    silenceMs = 0;
    speechDurationMs = 0;
    speechChunks = [];
  };

  const pushPreSpeech = (chunk: Float32Array) => {
    preSpeechChunks.push(chunk);
    preSpeechSamples += chunk.length;
    while (preSpeechSamples > PRE_SPEECH_SAMPLES && preSpeechChunks.length > 1) {
      const oldest = preSpeechChunks.shift();
      if (oldest) preSpeechSamples -= oldest.length;
    }
  };

  const cleanup = () => {
    active = false;
    resetSpeechBuffer();
    preSpeechChunks = [];
    preSpeechSamples = 0;
    smoothedLevel = 0;
    resampler = null;

    if (processorNode) {
      processorNode.onaudioprocess = null;
      try {
        processorNode.disconnect();
      } catch {}
      processorNode = undefined;
    }
    if (sourceNode) {
      try {
        sourceNode.disconnect();
      } catch {}
      sourceNode = undefined;
    }
    if (muteGainNode) {
      try {
        muteGainNode.disconnect();
      } catch {}
      muteGainNode = undefined;
    }
    inputWatch?.stop();
    inputWatch = undefined;
    if (stream) {
      for (const track of stream.getTracks()) track.stop();
      stream = undefined;
    }
    if (audioContext) {
      const ctx = audioContext;
      audioContext = undefined;
      void ctx.close().catch(() => undefined);
    }
    options.onLevel(0);
  };

  const processPcm16k = (pcm16k: Float32Array) => {
    if (!active || pcm16k.length === 0) return;

    const frameMs = (pcm16k.length / TARGET_SAMPLE_RATE) * 1000;
    const rms = computeRms(pcm16k);
    const targetLevel = muted ? 0 : Math.min(1, rms * 4.2);
    const timeConstant = targetLevel > smoothedLevel ? 0.075 : 0.2;
    const decay = Math.exp(-frameMs / 1000 / timeConstant);
    smoothedLevel = targetLevel + (smoothedLevel - targetLevel) * decay;
    options.onLevel(muted ? 0 : smoothedLevel);

    if (muted || gated()) {
      if (inSpeech) resetSpeechBuffer();
      preSpeechChunks = [];
      preSpeechSamples = 0;
      return;
    }

    const baseThreshold = Math.max(0.018, noiseFloor * 2.6 + 0.008);
    const onsetThreshold = speakingDuck ? Math.max(0.045, baseThreshold * 2.15) : baseThreshold;
    const continueThreshold = Math.max(0.012, noiseFloor * 1.8 + 0.005);

    if (!inSpeech) {
      pushPreSpeech(pcm16k);

      if (!speakingDuck) {
        if (rms < noiseFloor) {
          noiseFloor = Math.max(0.004, noiseFloor * 0.92 + rms * 0.08);
        } else if (rms < baseThreshold) {
          noiseFloor = Math.min(0.045, noiseFloor * 0.985 + rms * 0.015);
        }
      }

      if (rms >= onsetThreshold) {
        onsetMs += frameMs;
        const requiredOnsetMs = speakingDuck ? DUCKED_ONSET_MS : ONSET_MS;
        if (onsetMs >= requiredOnsetMs) {
          inSpeech = true;
          speechChunks = preSpeechChunks.slice();
          speechDurationMs = (preSpeechSamples / TARGET_SAMPLE_RATE) * 1000;
          // The clip opens on the sound kept from before the onset: that is when its words began.
          speechStartedAt = Date.now() - speechDurationMs;
          preSpeechChunks = [];
          preSpeechSamples = 0;
          silenceMs = 0;
          options.onSpeechStart();
        }
      } else {
        onsetMs = Math.max(0, onsetMs - frameMs * 1.5);
      }
      return;
    }

    speechChunks.push(pcm16k);
    speechDurationMs += frameMs;

    if (rms >= continueThreshold) {
      silenceMs = 0;
    } else {
      silenceMs += frameMs;
    }

    const silenceTimeoutMs = Math.max(
      400,
      options.getSilenceTimeoutMs?.() ?? options.silenceTimeoutMs ?? DEFAULT_SILENCE_TIMEOUT_MS,
    );
    const maxUtteranceMs = options.maxUtteranceMs ?? DEFAULT_MAX_UTTERANCE_MS;

    if (silenceMs >= silenceTimeoutMs || speechDurationMs >= maxUtteranceMs) {
      const trailingSilenceSamples = Math.round((silenceMs / 1000) * TARGET_SAMPLE_RATE);
      const trimSamples = Math.max(0, trailingSilenceSamples - TRAILING_PAD_SAMPLES);
      const utterance = concatFloat32(speechChunks, trimSamples);
      const activeSpeechMs = speechDurationMs - silenceMs;
      const startedAt = speechStartedAt;
      resetSpeechBuffer();

      if (activeSpeechMs >= MIN_UTTERANCE_MS && utterance.length > 0) {
        options.onUtterance(utterance, TARGET_SAMPLE_RATE, startedAt);
      } else {
        options.onSpeechEnd?.();
      }
    }
  };

  return {
    start: async () => {
      if (active) return;
      const token = ++startToken;
      try {
        const microphoneId = (await options.getMicrophoneId?.()) ?? "";
        if (token !== startToken) return;
        const mediaStream = await openHandsFreeMicrophone(microphoneId);
        if (token !== startToken) {
          for (const track of mediaStream.getTracks()) track.stop();
          return;
        }
        stream = mediaStream;
        const ctx = new AudioContext();
        audioContext = ctx;
        const inputRate = ctx.sampleRate;
        resampler = inputRate >= TARGET_SAMPLE_RATE ? new PcmResampler(inputRate) : null;

        const source = ctx.createMediaStreamSource(mediaStream);
        sourceNode = source;
        // ScriptProcessorNode keeps 42ms frame granularity without worklet CSP or duration caps.
        const processor = ctx.createScriptProcessor(SCRIPT_BUFFER_SIZE, 1, 1);
        processorNode = processor;
        const zeroGain = ctx.createGain();
        zeroGain.gain.value = 0;
        muteGainNode = zeroGain;

        processor.onaudioprocess = (event) => {
          if (!active) return;
          inputWatch?.frame();
          const channel = event.inputBuffer.getChannelData(0);
          const output = event.outputBuffer.getChannelData(0);
          output.fill(0);
          const resampled = resampler
            ? resampler.push(channel)
            : resampleFallbackLinear(channel, inputRate);
          processPcm16k(resampled);
        };

        inputWatch = watchInput(
          mediaStream,
          microphoneId,
          options.getMicrophoneId,
          (next) => {
            const replacement = ctx.createMediaStreamSource(next);
            replacement.connect(processor);
            sourceNode?.disconnect();
            sourceNode = replacement;
            stream = next;
          },
          (cause) => {
            if (!active) return;
            cleanup();
            options.onError(
              m(msg("The microphone disconnected. Reconnect it, then retry.")),
              cause,
            );
          },
        );

        source.connect(processor);
        processor.connect(zeroGain);
        zeroGain.connect(ctx.destination);
        await ctx.resume();
        if (token !== startToken) {
          cleanup();
          return;
        }
        noiseFloor = 0.008;
        active = true;
      } catch (error) {
        cleanup();
        options.onError(microphoneProblem(error), error);
        throw error;
      }
    },
    stop: () => {
      startToken += 1;
      cleanup();
    },
    refreshInput: () => void inputWatch?.refresh(),
    setMuted: (nextMuted: boolean) => {
      muted = nextMuted;
      if (muted) {
        resetSpeechBuffer();
        smoothedLevel = 0;
        options.onLevel(0);
      }
    },
    setSpeakingDuck: (speaking: boolean) => {
      if (speakingDuck && !speaking)
        tailUntil = performance.now() + 600 + 1000 * (audioContext?.outputLatency || 0);
      speakingDuck = speaking;
    },
    isActive: () => active,
  };
}

const VALID_FLUX_TURN_EVENTS: ReadonlySet<string> = new Set<DeepgramFluxTurnEventKind>([
  "StartOfTurn",
  "Update",
  "EagerEndOfTurn",
  "TurnResumed",
  "EndOfTurn",
]);

function isFluxTurnEventKind(value: unknown): value is DeepgramFluxTurnEventKind {
  return typeof value === "string" && VALID_FLUX_TURN_EVENTS.has(value);
}

/** Parses a Deepgram Flux v2 JSON message forwarded by the Matter Flux WS proxy. */
export function parseDeepgramFluxServerMessage(raw: string): DeepgramFluxServerMessage | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null) return null;
  const obj = parsed as Record<string, unknown>;

  if (obj.type === "Connected") {
    return {
      type: "Connected",
      ...(typeof obj.request_id === "string" ? { request_id: obj.request_id } : {}),
    };
  }

  if (obj.type === "TurnInfo" && isFluxTurnEventKind(obj.event)) {
    return {
      type: "TurnInfo",
      event: obj.event,
      transcript: typeof obj.transcript === "string" ? obj.transcript : "",
      ...(typeof obj.turn_index === "number" && Number.isFinite(obj.turn_index)
        ? { turn_index: obj.turn_index }
        : {}),
      ...(typeof obj.end_of_turn_confidence === "number" &&
      Number.isFinite(obj.end_of_turn_confidence)
        ? { end_of_turn_confidence: obj.end_of_turn_confidence }
        : {}),
    };
  }

  if (obj.type === "Error" || obj.type === "FatalError") {
    const description =
      typeof obj.description === "string"
        ? obj.description
        : typeof obj.message === "string"
          ? obj.message
          : undefined;
    return {
      type: "Error",
      ...(description !== undefined ? { description } : {}),
    };
  }

  return null;
}

/** Converts 16 kHz mono Float32 PCM samples into little-endian 16-bit signed linear PCM bytes. */
export function float32ToInt16Le(samples: Float32Array): Uint8Array<ArrayBuffer> {
  const buffer = new ArrayBuffer(samples.length * 2);
  const view = new DataView(buffer);
  for (let i = 0; i < samples.length; i += 1) {
    const sample = Math.max(-1, Math.min(1, samples[i] ?? 0));
    const int16 = sample < 0 ? Math.round(sample * 0x8000) : Math.round(sample * 0x7fff);
    view.setInt16(i * 2, int16, true);
  }
  return new Uint8Array(buffer);
}

function readAuthorizationHeader(
  headers: Readonly<Record<string, string>> | undefined,
): string | null {
  if (!headers) return null;
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === "authorization" && value.trim().length > 0) {
      return value.trim();
    }
  }
  return null;
}

async function resolveFluxWebSocketUrl(
  apiConfig: VoiceTtsApiConfig,
  fetchFn: typeof fetch | undefined,
  preset: "fast" | "balanced" | "patient" = "balanced",
): Promise<string> {
  const rawBase = apiConfig.baseUrl.trim().replace(/\/+$/, "");
  const fallbackOrigin =
    typeof window !== "undefined" && window.location?.origin
      ? window.location.origin
      : "http://localhost";
  const httpBase = rawBase.length > 0 ? rawBase : fallbackOrigin;
  const wsUrl = new URL(FLUX_WS_PATH, `${httpBase}/`);
  wsUrl.searchParams.set("endpointPreset", preset);
  wsUrl.protocol = wsUrl.protocol === "https:" ? "wss:" : "ws:";

  const matterConfig = asMatterApiConfig(apiConfig);
  const proofBound = isProofBoundMatterApiConfig(matterConfig);
  const authHeader = readAuthorizationHeader(matterConfig.headers);
  if (authHeader || proofBound) {
    try {
      const ticketConfig =
        proofBound || matterConfig.baseUrl.trim().length > 0
          ? matterConfig
          : { baseUrl: httpBase, headers: matterConfig.headers };
      const ticketRes = await matterApiFetch(ticketConfig, FLUX_WS_TICKET_PATH, {
        method: "POST",
        ...(fetchFn ? { fetchImpl: fetchFn } : {}),
      });
      if (ticketRes.ok) {
        const json = (await ticketRes.json()) as { readonly ticket?: unknown };
        if (typeof json.ticket === "string" && json.ticket.trim().length > 0) {
          wsUrl.searchParams.set("wsTicket", json.ticket.trim());
        }
      }
    } catch {
      // Proceed with cookie/origin auth; server rejection falls back to VAD seamlessly.
    }
  }

  return wsUrl.toString();
}

/**
 * Real-time Deepgram Flux streaming STT capture over `/api/mattr/voice-assistant/flux`.
 * Streams 80ms 16 kHz mono Int16 PCM chunks while maintaining local smoothed RMS metering,
 * instant StartOfTurn barge-in, live streaming transcripts, and seamless VAD fallback.
 */
export function createDeepgramFluxCapture(
  options: DeepgramFluxCaptureOptions,
): HandsFreeVadCapture {
  let active = false;
  let muted = false;
  // Mute closes the stream and Unmute opens a new one, so a turn heard before Mute can't end after.
  let reopenOnUnmute = false;
  let speakingDuck = false;
  let inputWatch: ReturnType<typeof watchInput> | undefined;
  let tailUntil = 0;
  const gated = () =>
    (speakingDuck || performance.now() < tailUntil) &&
    (options.allowOverlap?.() === false ||
      stream?.getAudioTracks?.()[0]?.getSettings?.().echoCancellation !== true);
  let intentionalStop = false;
  let fellBack = false;
  let startToken = 0;

  let ws: WebSocket | undefined;
  let stream: MediaStream | undefined;
  /** Lets go of a microphone that opened before Flux did. */
  let letGoOpening: (() => void) | undefined;
  let audioContext: AudioContext | undefined;
  let sourceNode: MediaStreamAudioSourceNode | undefined;
  let processorNode: ScriptProcessorNode | undefined;
  let muteGainNode: GainNode | undefined;

  let resampler: PcmResampler | null = null;
  let smoothedLevel = 0;
  let latestTranscript = "";
  let pendingPcm = new Float32Array(FLUX_CHUNK_SAMPLES * 4);
  let pendingLength = 0;
  // When the turn now forming began. The microphone's own level is its first sign (`voiceSince`),
  // a few hundred ms before Flux says StartOfTurn, which fixes the turn's start (`turnStartedAt`).
  let voiceSince: number | null = null;
  let voiceOnsetMs = 0;
  let voiceQuietMs = 0;
  let turnStartedAt: number | null = null;
  // Whether the microphone's level marked that start, rather than Flux's event arriving.
  let turnStartHeard = false;

  const resetTurnStart = () => {
    voiceSince = null;
    voiceOnsetMs = 0;
    voiceQuietMs = 0;
    turnStartedAt = null;
    turnStartHeard = false;
  };

  /** Follows the microphone's level for the first sign of a voice. */
  const noteLevel = (rms: number, frameMs: number) => {
    if (rms >= FLUX_VOICE_RMS) {
      voiceQuietMs = 0;
      voiceOnsetMs += frameMs;
      if (voiceSince === null && voiceOnsetMs >= ONSET_MS) voiceSince = Date.now() - voiceOnsetMs;
      return;
    }
    voiceOnsetMs = Math.max(0, voiceOnsetMs - frameMs * 1.5);
    voiceQuietMs += frameMs;
    if (turnStartedAt === null && voiceQuietMs >= FLUX_VOICE_QUIET_MS) voiceSince = null;
  };

  const cleanupResources = (sendCloseStream: boolean) => {
    active = false;
    smoothedLevel = 0;
    latestTranscript = "";
    pendingLength = 0;
    resampler = null;
    resetTurnStart();

    if (processorNode) {
      processorNode.onaudioprocess = null;
      try {
        processorNode.disconnect();
      } catch {}
      processorNode = undefined;
    }
    if (sourceNode) {
      try {
        sourceNode.disconnect();
      } catch {}
      sourceNode = undefined;
    }
    if (muteGainNode) {
      try {
        muteGainNode.disconnect();
      } catch {}
      muteGainNode = undefined;
    }
    inputWatch?.stop();
    inputWatch = undefined;
    letGoOpening?.();
    letGoOpening = undefined;
    if (stream) {
      for (const track of stream.getTracks()) track.stop();
      stream = undefined;
    }
    if (audioContext) {
      const ctx = audioContext;
      audioContext = undefined;
      void ctx.close().catch(() => undefined);
    }
    if (ws) {
      const socket = ws;
      ws = undefined;
      socket.onopen = null;
      socket.onmessage = null;
      socket.onerror = null;
      socket.onclose = null;
      if (sendCloseStream && socket.readyState === 1) {
        try {
          socket.send(JSON.stringify({ type: "CloseStream" }));
        } catch {}
      }
      if (socket.readyState === 0 || socket.readyState === 1) {
        try {
          socket.close(1000);
        } catch {}
      }
    }
    options.onLevel(0);
  };

  const triggerFallback = (reason: string) => {
    if (intentionalStop || fellBack) return;
    fellBack = true;
    startToken += 1;
    cleanupResources(false);
    options.onFallbackToVad(reason);
  };

  const appendAndSendPcm = (pcm16k: Float32Array) => {
    if (!active || pcm16k.length === 0) return;

    const frameMs = (pcm16k.length / TARGET_SAMPLE_RATE) * 1000;
    const silent = muted || gated();
    if (silent) {
      smoothedLevel = 0;
      options.onLevel(0);
      if (muted) {
        pendingLength = 0;
        return;
      }
      // Flux needs continuous audio even while the speakers own the microphone.
      pendingPcm.fill(0, 0, pendingLength);
    } else {
      const rms = computeRms(pcm16k);
      const targetLevel = Math.min(1, rms * 4.2);
      const timeConstant = targetLevel > smoothedLevel ? 0.075 : 0.2;
      const decay = Math.exp(-frameMs / 1000 / timeConstant);
      smoothedLevel = targetLevel + (smoothedLevel - targetLevel) * decay;
      options.onLevel(smoothedLevel);
      noteLevel(rms, frameMs);
    }
    if (!ws || ws.readyState !== 1) {
      pendingLength = 0;
      return;
    }

    const needed = pendingLength + pcm16k.length;
    if (needed > pendingPcm.length) {
      const grown = new Float32Array(Math.max(needed, pendingPcm.length * 2));
      grown.set(pendingPcm.subarray(0, pendingLength), 0);
      pendingPcm = grown;
    }
    if (silent) pendingPcm.fill(0, pendingLength, needed);
    else pendingPcm.set(pcm16k, pendingLength);
    pendingLength = needed;

    let offset = 0;
    while (pendingLength - offset >= FLUX_CHUNK_SAMPLES) {
      const slice = pendingPcm.subarray(offset, offset + FLUX_CHUNK_SAMPLES);
      try {
        ws.send(float32ToInt16Le(slice));
      } catch {
        triggerFallback("flux_send_failed");
        return;
      }
      offset += FLUX_CHUNK_SAMPLES;
    }

    if (offset > 0) {
      const remaining = pendingLength - offset;
      if (remaining > 0) {
        pendingPcm.copyWithin(0, offset, pendingLength);
      }
      pendingLength = remaining;
    }
  };

  const handleFluxMessage = (raw: string) => {
    if (intentionalStop || fellBack) return;
    const message = parseDeepgramFluxServerMessage(raw);
    if (!message) return;

    if (message.type === "Error") {
      triggerFallback(message.description ?? "deepgram_flux_error");
      return;
    }
    if (message.type !== "TurnInfo" || muted || gated()) return;

    const trimmed = message.transcript.trim();
    switch (message.event) {
      case "StartOfTurn": {
        latestTranscript = trimmed;
        const now = Date.now();
        if (turnStartedAt === null) {
          // A level that rose longer ago than Flux can trail was not this turn's voice.
          turnStartHeard = voiceSince !== null && voiceSince >= now - FLUX_ONSET_LEAD_MAX_MS;
          // An onset too old to be this turn's (noise that never paused) is no evidence: the
          // turn then dates from Flux's own event, and the lookback covers its lag.
          turnStartedAt = turnStartHeard && voiceSince !== null ? voiceSince : now;
        }
        options.onSpeechStart();
        if (trimmed.length > 0) {
          options.onLiveTranscript(trimmed);
        }
        return;
      }
      case "Update":
      case "EagerEndOfTurn":
        latestTranscript = trimmed;
        options.onLiveTranscript(trimmed);
        return;
      case "TurnResumed":
        if (trimmed.length > 0) {
          latestTranscript = trimmed;
          options.onLiveTranscript(trimmed);
        }
        return;
      case "EndOfTurn": {
        const finalText = trimmed.length > 0 ? trimmed : latestTranscript;
        latestTranscript = "";
        const startedAt = turnStartedAt ?? voiceSince ?? Date.now();
        // Without a StartOfTurn the level's own mark, if any, is the start.
        const heard = turnStartedAt === null ? voiceSince !== null : turnStartHeard;
        resetTurnStart();
        if (finalText.length > 0) {
          // The level marks the start to within its onset window. Flux's event alone only trails
          // it, so there the start may lie up to that lag earlier.
          options.onFinalTranscript(
            finalText,
            startedAt,
            heard ? undefined : startedAt - FLUX_START_LAG_MAX_MS,
          );
        } else {
          options.onSpeechEnd?.();
        }
        return;
      }
    }
  };

  const capture: HandsFreeVadCapture = {
    start: async () => {
      if (active) return;
      const WebSocketCtor =
        options.webSocketImpl ?? (typeof WebSocket !== "undefined" ? WebSocket : undefined);
      if (!WebSocketCtor) {
        options.onFallbackToVad("websocket_unavailable");
        return;
      }

      const token = ++startToken;
      intentionalStop = false;
      fellBack = false;

      // The microphone and Flux open side by side, but Flux hangs up on a silent stream, so while
      // the browser still asks for permission the answer comes first.
      const microphone = (async () => {
        const id = (await options.getMicrophoneId?.()) ?? "";
        return { id, stream: await openHandsFreeMicrophone(id) };
      })();
      const letGo = () =>
        void microphone.then(
          (opened) => {
            for (const track of opened.stream.getTracks()) track.stop();
          },
          () => undefined,
        );
      letGoOpening = letGo;
      const refused = (error: unknown) => {
        intentionalStop = true;
        cleanupResources(true);
        options.onError(microphoneProblem(error), error);
      };
      microphone.catch(() => undefined);
      if (!(await microphoneGranted())) {
        try {
          await microphone;
        } catch (error) {
          if (token !== startToken || intentionalStop) return;
          refused(error);
          throw error;
        }
      }
      if (token !== startToken || intentionalStop) return letGo();

      let wsUrl: string;
      try {
        const apiConfig = await options.getApiConfig();
        if (token !== startToken || intentionalStop || fellBack) return letGo();
        wsUrl = await resolveFluxWebSocketUrl(
          apiConfig,
          options.fetchImpl,
          options.getEndpointPreset?.(),
        );
      } catch {
        letGo();
        triggerFallback("flux_config_failed");
        return;
      }
      if (token !== startToken || intentionalStop || fellBack) return letGo();

      const opened = await new Promise<boolean>((resolve) => {
        let settled = false;
        const finish = (ok: boolean, fallbackReason?: string) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          if (!ok && fallbackReason) {
            triggerFallback(fallbackReason);
          }
          resolve(ok);
        };

        const timer = setTimeout(() => {
          finish(false, "flux_connect_timeout");
        }, options.connectTimeoutMs ?? FLUX_DEFAULT_CONNECT_TIMEOUT_MS);

        let socket: WebSocket;
        try {
          socket = new WebSocketCtor(wsUrl);
        } catch {
          finish(false, "flux_websocket_construct_failed");
          return;
        }
        socket.binaryType = "arraybuffer";
        ws = socket;

        // The socket reaches this host first; Flux is ready only once it says Connected, so
        // words said before then are heard by the fallback instead of being lost.
        socket.onopen = () => {
          if (token !== startToken || intentionalStop || fellBack) finish(false);
        };
        socket.onmessage = (event) => {
          if (typeof event.data !== "string") return;
          if (!settled && parseDeepgramFluxServerMessage(event.data)?.type === "Connected") {
            finish(token === startToken && !intentionalStop && !fellBack);
            return;
          }
          handleFluxMessage(event.data);
        };
        socket.onerror = () => {
          if (!settled) {
            finish(false, "flux_websocket_error");
          } else {
            triggerFallback("flux_websocket_error");
          }
        };
        socket.onclose = (event) => {
          const reason =
            event.code === 4401
              ? "deepgram_not_configured"
              : event.reason || `flux_closed_${event.code}`;
          if (!settled) {
            finish(false, reason);
          } else {
            triggerFallback(reason);
          }
        };
      });

      if (!opened || token !== startToken || intentionalStop || fellBack) return letGo();

      try {
        const { id: microphoneId, stream: mediaStream } = await microphone;
        if (token !== startToken || intentionalStop || fellBack) return letGo();
        stream = mediaStream;
        letGoOpening = undefined;
        options.onProcessing?.(
          stream.getAudioTracks?.()[0]?.getSettings?.().echoCancellation === true,
        );
        const ctx = new AudioContext();
        audioContext = ctx;
        const inputRate = ctx.sampleRate;
        resampler = inputRate >= TARGET_SAMPLE_RATE ? new PcmResampler(inputRate) : null;

        const source = ctx.createMediaStreamSource(mediaStream);
        sourceNode = source;
        const processor = ctx.createScriptProcessor(SCRIPT_BUFFER_SIZE, 1, 1);
        processorNode = processor;
        const zeroGain = ctx.createGain();
        zeroGain.gain.value = 0;
        muteGainNode = zeroGain;

        processor.onaudioprocess = (event) => {
          if (!active) return;
          inputWatch?.frame();
          const channel = event.inputBuffer.getChannelData(0);
          const output = event.outputBuffer.getChannelData(0);
          output.fill(0);
          const resampled = resampler
            ? resampler.push(channel)
            : resampleFallbackLinear(channel, inputRate);
          appendAndSendPcm(resampled);
        };

        inputWatch = watchInput(
          mediaStream,
          microphoneId,
          options.getMicrophoneId,
          (next) => {
            const replacement = ctx.createMediaStreamSource(next);
            replacement.connect(processor);
            sourceNode?.disconnect();
            sourceNode = replacement;
            stream = next;
            options.onProcessing?.(
              stream.getAudioTracks?.()[0]?.getSettings?.().echoCancellation === true,
            );
          },
          (cause) => {
            if (!active) return;
            intentionalStop = true;
            cleanupResources(true);
            options.onError(
              m(msg("The microphone disconnected. Reconnect it, then retry.")),
              cause,
            );
          },
        );

        source.connect(processor);
        processor.connect(zeroGain);
        zeroGain.connect(ctx.destination);
        await ctx.resume();
        if (token !== startToken || intentionalStop || fellBack) {
          cleanupResources(false);
          return;
        }
        active = true;
        // Muted while it opened: the stream closes, as Mute does, and Unmute opens a new one.
        if (muted) void capture.setMuted(true);
      } catch (error) {
        if (fellBack || intentionalStop) return;
        refused(error);
        throw error;
      }
    },
    stop: () => {
      intentionalStop = true;
      reopenOnUnmute = false;
      startToken += 1;
      cleanupResources(true);
    },
    refreshInput: () => void inputWatch?.refresh(),
    setMuted: (nextMuted: boolean) => {
      muted = nextMuted;
      if (muted && active) {
        reopenOnUnmute = true;
        startToken += 1;
        cleanupResources(true);
      }
      if (muted) {
        pendingLength = 0;
        latestTranscript = "";
        smoothedLevel = 0;
        options.onLevel(0);
        return;
      }
      if (reopenOnUnmute && !intentionalStop) {
        reopenOnUnmute = false;
        // A failed reopen falls back or reports through the capture's own callbacks.
        return capture.start().catch(() => undefined);
      }
    },
    setSpeakingDuck: (speaking: boolean) => {
      if (speakingDuck && !speaking)
        tailUntil = performance.now() + 600 + 1000 * (audioContext?.outputLatency || 0);
      speakingDuck = speaking;
    },
    isActive: () => active,
  };
  return capture;
}

function clampSpeed(speed: number | undefined): number {
  if (typeof speed !== "number" || !Number.isFinite(speed)) return 1.08;
  return Math.min(1.5, Math.max(0.8, speed));
}

function selectBrowserVoice(requestedVoice: string | undefined): SpeechSynthesisVoice | null {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return null;
  const voices = window.speechSynthesis.getVoices();
  if (voices.length === 0) return null;

  const trimmed = requestedVoice?.trim().toLowerCase();
  if (trimmed) {
    const exact = voices.find((v) => v.name.toLowerCase() === trimmed);
    if (exact) return exact;
    const partial = voices.find((v) => v.name.toLowerCase().includes(trimmed));
    if (partial) return partial;
  }

  const preferredNames = [
    "samantha",
    "ava",
    "zoe",
    "allison",
    "daniel",
    "karen",
    "google us english",
    "natural",
    "enhanced",
    "premium",
  ];
  for (const name of preferredNames) {
    const match = voices.find(
      (v) => v.lang.toLowerCase().startsWith("en") && v.name.toLowerCase().includes(name),
    );
    if (match) return match;
  }

  return (
    voices.find((v) => v.lang.toLowerCase() === "en-us") ??
    voices.find((v) => v.lang.toLowerCase().startsWith("en")) ??
    voices[0] ??
    null
  );
}

let playbackContext: AudioContext | null = null;
let playbackLeases = 0;
let playbackIdle: ReturnType<typeof setTimeout> | null = null;
/** Bluetooth outputs can take a second or two to wake. */
const PLAYBACK_START_MS = 3000;
const PLAYBACK_IDLE_MS = 10_000;

export interface VoicePlaybackLease {
  readonly context: AudioContext;
  /** False when the browser would not let sound start. */
  readonly ready: Promise<boolean>;
  release(): void;
}

/**
 * Spoken replies share one context, since Safari and Firefox only let one start inside a click
 * and a reply arrives long after it. It is suspended while nobody holds a lease.
 */
export function openVoicePlayback(): VoicePlaybackLease | null {
  if (typeof AudioContext === "undefined") return null;
  if (playbackContext === null || playbackContext.state === "closed")
    playbackContext = new AudioContext();
  const context = playbackContext;
  if (playbackIdle !== null) clearTimeout(playbackIdle);
  playbackIdle = null;
  playbackLeases += 1;
  let released = false;
  return {
    context,
    ready: startAudioContext(context),
    release: () => {
      if (released) return;
      released = true;
      playbackLeases -= 1;
      if (playbackLeases > 0) return;
      playbackIdle = setTimeout(() => {
        playbackIdle = null;
        void context.suspend().catch(() => undefined);
      }, PLAYBACK_IDLE_MS);
    },
  };
}

/** Lets replies play later. Call it synchronously inside the click that starts Voice Mode. */
export function unlockVoicePlayback(): void {
  openVoicePlayback()?.release();
}

/** `resume()` never settles while the browser blocks sound, so it gets a limit. */
async function startAudioContext(context: AudioContext): Promise<boolean> {
  if (context.state === "running") return true;
  const limit = Promise.withResolvers<void>();
  const timer = setTimeout(limit.resolve, PLAYBACK_START_MS);
  try {
    await Promise.race([context.resume(), limit.promise]);
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
  return (context.state as AudioContextState) === "running";
}

/**
 * Interruptible TTS player that fetches server-synthesized audio first, plays it
 * through a Web Audio AnalyserNode for real-time 30fps output metering, and
 * falls back cleanly to browser SpeechSynthesis with simulated level envelopes.
 */
export function createVoiceTtsPlayer(options: VoiceTtsPlayerOptions): VoiceTtsPlayer {
  let speaking = false;
  let playbackToken = 0;
  let abortController: AbortController | null = null;
  let activeLease: VoicePlaybackLease | null = null;
  let activeSource: AudioBufferSourceNode | null = null;
  let activeAnalyser: AnalyserNode | null = null;
  let meterTimer: ReturnType<typeof setInterval> | null = null;
  let resolvePending: ((playback: VoicePlayback) => void) | null = null;

  const setSpeakingState = (next: boolean) => {
    if (speaking === next) return;
    speaking = next;
    options.onSpeakingChange?.(next);
  };

  const stopMeter = () => {
    if (meterTimer !== null) {
      clearInterval(meterTimer);
      meterTimer = null;
    }
    options.onOutputLevel(0);
  };

  const stopPlaybackResources = () => {
    if (abortController) {
      abortController.abort();
      abortController = null;
    }
    if (activeSource) {
      activeSource.onended = null;
      try {
        activeSource.stop(0);
      } catch {}
      try {
        activeSource.disconnect();
      } catch {}
      activeSource = null;
    }
    if (activeAnalyser) {
      try {
        activeAnalyser.disconnect();
      } catch {}
      activeAnalyser = null;
    }
    activeLease?.release();
    activeLease = null;
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {}
    }
    stopMeter();
    setSpeakingState(false);
    if (resolvePending) {
      const resolve = resolvePending;
      resolvePending = null;
      resolve("stopped");
    }
  };

  /** Null when this browser can't play decoded audio, so browser speech takes over. */
  const playAudioBuffer = async (
    arrayBuffer: ArrayBuffer,
    token: number,
  ): Promise<VoicePlayback | null> => {
    const lease = openVoicePlayback();
    if (lease === null) return null;
    activeLease = lease;
    const ctx = lease.context;
    const running = await lease.ready;
    if (token !== playbackToken) return "stopped";
    if (!running) {
      lease.release();
      return null;
    }

    const decoded = await ctx.decodeAudioData(arrayBuffer.slice(0)).catch(() => null);
    if (token !== playbackToken) return "stopped";
    if (decoded === null) {
      lease.release();
      return null;
    }

    const source = ctx.createBufferSource();
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 256;
    source.buffer = decoded;
    source.connect(analyser);
    analyser.connect(ctx.destination);
    activeSource = source;
    activeAnalyser = analyser;

    const timeData = new Uint8Array(analyser.fftSize);
    let smoothed = 0;

    setSpeakingState(true);
    meterTimer = setInterval(() => {
      if (token !== playbackToken || !activeAnalyser) return;
      activeAnalyser.getByteTimeDomainData(timeData);
      let energy = 0;
      for (let i = 0; i < timeData.length; i += 1) {
        const normalized = ((timeData[i] ?? 128) - 128) / 128;
        energy += normalized * normalized;
      }
      const rms = Math.sqrt(energy / timeData.length);
      const target = Math.min(1, rms * 3.8);
      smoothed = smoothed * 0.45 + target * 0.55;
      options.onOutputLevel(smoothed);
    }, 33);

    return new Promise<VoicePlayback>((resolve) => {
      resolvePending = resolve;
      source.onended = () => {
        if (resolvePending === resolve) resolvePending = null;
        if (token === playbackToken) {
          activeSource = null;
          if (activeAnalyser) {
            try {
              activeAnalyser.disconnect();
            } catch {}
            activeAnalyser = null;
          }
          lease.release();
          stopMeter();
          setSpeakingState(false);
        }
        resolve(token === playbackToken ? "ended" : "stopped");
      };
      source.start(0);
    });
  };

  const speakWithBrowserSynthesis = async (
    request: VoiceSpeakRequest,
    token: number,
  ): Promise<VoicePlayback> => {
    if (
      typeof window === "undefined" ||
      !("speechSynthesis" in window) ||
      typeof SpeechSynthesisUtterance === "undefined"
    ) {
      return "failed";
    }

    const utterance = new SpeechSynthesisUtterance(request.text);
    const voice = selectBrowserVoice(request.voice);
    if (voice) utterance.voice = voice;
    utterance.rate = clampSpeed(request.speed);

    let phase = 0;
    let pulse = 0.35;
    utterance.onboundary = () => {
      pulse = 0.72;
    };

    setSpeakingState(true);
    meterTimer = setInterval(() => {
      if (token !== playbackToken) return;
      phase += 0.36;
      pulse = Math.max(0.22, pulse * 0.88);
      const envelope = pulse + Math.sin(phase) * 0.16 + Math.sin(phase * 1.9 + 0.7) * 0.1;
      options.onOutputLevel(Math.max(0.08, Math.min(0.95, envelope)));
    }, 33);

    return new Promise<VoicePlayback>((resolve) => {
      // A browser with no voice installed neither starts nor fails.
      const silent = setTimeout(() => finish("failed"), 3_000);
      utterance.onstart = () => clearTimeout(silent);
      const finish = (playback: VoicePlayback) => {
        clearTimeout(silent);
        if (resolvePending === finish) resolvePending = null;
        if (token === playbackToken) {
          stopMeter();
          setSpeakingState(false);
        }
        resolve(token === playbackToken ? playback : "stopped");
      };
      resolvePending = finish;
      utterance.onend = () => finish("ended");
      // An utterance the browser refused or dropped was never heard: it must not pass for one
      // that played through.
      utterance.onerror = (event) =>
        finish(event.error === "interrupted" || event.error === "canceled" ? "stopped" : "failed");
      window.speechSynthesis.cancel();
      window.speechSynthesis.speak(utterance);
    });
  };

  const load = async (normalizedRequest: VoiceSpeakRequest, controller: AbortController) => {
    const apiConfig = await options.getApiConfig();
    if (controller.signal.aborted) return null;
    const response = await matterApiFetch(
      asMatterApiConfig(apiConfig),
      "/api/mattr/voice-assistant/speak",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify(normalizedRequest),
        signal: controller.signal,
        ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
      },
    );
    return response.ok ? response.arrayBuffer() : null;
  };
  let next:
    | { key: string; controller: AbortController; bytes: Promise<ArrayBuffer | null> }
    | undefined;
  return {
    prefetch(request) {
      next?.controller.abort();
      if (request.provider === "off" || request.provider === "browser") return;
      const controller = new AbortController();
      const normalized = {
        ...request,
        text: request.text.trim(),
        speed: clampSpeed(request.speed),
      };
      next = {
        key: JSON.stringify(normalized),
        controller,
        bytes: load(normalized, controller).catch(() => null),
      };
    },
    speak: async (request: VoiceSpeakRequest) => {
      stopPlaybackResources();
      const text = request.text.trim();
      if (!text || request.provider === "off") return "failed";

      const token = ++playbackToken;
      const normalizedRequest: VoiceSpeakRequest = {
        ...request,
        text,
        speed: clampSpeed(request.speed),
      };

      if (normalizedRequest.provider !== "browser") {
        const prepared = next?.key === JSON.stringify(normalizedRequest) ? next : undefined;
        if (!prepared) next?.controller.abort();
        next = undefined;
        const controller = prepared?.controller ?? new AbortController();
        abortController = controller;
        try {
          const cached = await prepared?.bytes;
          if (token !== playbackToken || controller.signal.aborted) return "stopped";
          const bytes = cached ?? (await load(normalizedRequest, controller));
          if (bytes) {
            if (token !== playbackToken) return "stopped";
            if (bytes.byteLength > 0) {
              const played = await playAudioBuffer(bytes, token);
              if (played !== null) return played;
            }
          }
        } catch {
          if (controller.signal.aborted || token !== playbackToken) return "stopped";
          // Fall through seamlessly to browser speech synthesis.
        } finally {
          if (abortController === controller) abortController = null;
        }
      }

      if (token !== playbackToken) return "stopped";
      return speakWithBrowserSynthesis(normalizedRequest, token);
    },
    stop: () => {
      next?.controller.abort();
      next = undefined;
      playbackToken += 1;
      stopPlaybackResources();
    },
    isSpeaking: () => speaking,
  };
}
