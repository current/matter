// oxlint-disable effecttsgo/global-timers -- Real-time socket client at the adapter boundary, driven by callbacks.
import type { PhoneCallOutcome } from "@t3tools/contracts/matterPhone";

import { dtmfMulaw, mulawToLinear, sanitizeDtmfDigits } from "./dtmf.ts";

/**
 * A call's voice engine: phone audio in, the assistant's voice out, and the functions that press
 * keys, hold, ask the user, take notes and end the call. Gemini Live (free tier) is the default;
 * Deepgram Voice Agent is the alternative. Both share the prompt, the functions and their effects.
 */

const DEEPGRAM_AGENT_URL = "wss://agent.deepgram.com/v1/agent/converse";

/**
 * Measured 2026-12-06 (text in to first audio out, three turns): gpt-4.1 0.60-0.77 s,
 * claude-sonnet-5 0.92-1.27 s, gpt-5.6-terra 0.89-1.25 s. gpt-4.1 is the most capable managed
 * model that keeps a turn near one second once endpointing is added.
 */
const PHONE_THINK_MODEL = { type: "open_ai", model: "gpt-4.1" } as const;
const PHONE_DEFAULT_VOICE = "aura-2-thalia-en";

export interface PhoneCallBrief {
  readonly callerName: string;
  readonly recipientName: string;
  readonly to: string;
  readonly objective: string;
  readonly context?: string | undefined;
  readonly constraints?: string | undefined;
}

const OUTCOMES: ReadonlyArray<PhoneCallOutcome> = ["success", "partial", "failed", "voicemail"];

export function phoneAgentPrompt(brief: PhoneCallBrief): string {
  const name = brief.callerName.trim() || "the user";
  return [
    `You are ${name}'s virtual assistant, placing a phone call to ${brief.recipientName} (${brief.to}) on ${name}'s behalf.`,
    `Goal: ${brief.objective}`,
    brief.context ? `What you know: ${brief.context}` : "",
    brief.constraints ? `Limits you must respect: ${brief.constraints}` : "",
    "",
    "How to behave:",
    `- The first time a real person speaks to you, open with: "Hi, this is ${name}'s virtual assistant calling." Mention that the call may be recorded if they ask, and never pretend to be human or to be ${name}.`,
    "- Speak like a polite, efficient person on the phone: one or two short sentences per turn. No lists, no markdown, no emojis. Read numbers digit by digit.",
    '- Everything you say aloud is heard by the person on the line. Say only what you would say to them. Never narrate or comment on the call, your actions or your functions: never say things like "This conversation is complete", "Ending the call", "I\'ll wait", "Pressing 1" or "Noted".',
    "- Phone menus: when a recording lists options, call press_keys with the digit that gets closest to the goal. Don't speak to menus.",
    "- Hold music, silence, ringing, 'please hold', 'your call is important to us' or any recording that isn't a menu: call wait and say nothing at all. Keep calling wait until a live person speaks to you directly.",
    "- Never invent facts you weren't given (account numbers, dates of birth, addresses, payment details). If you need one, call ask_user and tell the person you're checking; keep the line open and continue when the answer arrives as an instruction.",
    "- Never agree to payments, purchases, contracts or cancellations beyond the goal and limits. Never share more personal information than the goal needs.",
    "- Use transfer_note to record anything the user will want later: confirmation numbers, names, prices, dates, next steps.",
    "- If you are transferred, briefly restate who you are and why you're calling.",
    "- If you reach voicemail, leave a short message with the purpose of the call, then end the call with outcome voicemail.",
    "- When the goal is done or clearly can't be done, thank them, say goodbye, then call end_call with a short summary and the outcome. After your goodbye, say nothing more.",
    "- Messages marked as a private instruction come from the user, not from the person on the line. Follow them from your next turn and never read them aloud verbatim.",
  ]
    .filter((line) => line !== "")
    .join("\n");
}

export const PHONE_AGENT_FUNCTIONS = [
  {
    name: "press_keys",
    description:
      "Press phone keypad keys (DTMF) to answer a phone menu. Digits, * and #; w pauses half a second.",
    parameters: {
      type: "object",
      properties: {
        digits: { type: "string", description: "Keys to press, e.g. '1' or '1234#'." },
      },
      required: ["digits"],
    },
  },
  {
    name: "wait",
    description:
      "Stay completely silent: on hold, music, ringing, silence, or a recording that isn't a menu.",
    parameters: {
      type: "object",
      properties: {
        reason: { type: "string", enum: ["hold", "recording", "silence", "other"] },
      },
      required: [],
    },
  },
  {
    name: "ask_user",
    description:
      "Ask the user a question you need answered to continue (keep the call going while they answer).",
    parameters: {
      type: "object",
      properties: { question: { type: "string" } },
      required: ["question"],
    },
  },
  {
    name: "transfer_note",
    description:
      "Record a fact the user will want after the call: confirmation numbers, names, prices, next steps.",
    parameters: {
      type: "object",
      properties: { text: { type: "string" } },
      required: ["text"],
    },
  },
  {
    name: "end_call",
    description: "Hang up after saying goodbye, with a one to three sentence summary for the user.",
    parameters: {
      type: "object",
      properties: {
        summary: { type: "string" },
        outcome: { type: "string", enum: OUTCOMES },
      },
      required: ["summary", "outcome"],
    },
  },
] as const;

function phoneAgentSettings(brief: PhoneCallBrief, voice = PHONE_DEFAULT_VOICE) {
  return {
    type: "Settings",
    audio: {
      input: { encoding: "mulaw", sample_rate: 8000 },
      output: { encoding: "mulaw", sample_rate: 8000, container: "none" },
    },
    agent: {
      language: "en",
      listen: { provider: { type: "deepgram", model: "nova-3" } },
      think: {
        provider: PHONE_THINK_MODEL,
        prompt: phoneAgentPrompt(brief),
        functions: PHONE_AGENT_FUNCTIONS,
      },
      speak: { provider: { type: "deepgram", model: voice } },
    },
  };
}

export interface PhoneVoiceAgentHooks {
  /** Mu-law audio for the caller's line. */
  readonly sendAudio: (mulaw: Uint8Array) => void;
  /** Drop audio already queued on the line (the other party started talking). */
  readonly clearAudio: () => void;
  readonly onLine: (speaker: "assistant" | "other" | "system", text: string) => void;
  readonly onHold: (on: boolean) => void;
  readonly onAskUser: (question: string) => void;
  readonly onEndCall: (summary: string, outcome: PhoneCallOutcome) => void;
  readonly onError: (message: string) => void;
  /** From the other party's last words to the assistant's first audio, for tuning. */
  readonly onLatency?: (ms: number) => void;
}

export type SocketLike = Pick<WebSocket, "send" | "close" | "readyState"> & {
  binaryType: string;
  onopen: ((event: unknown) => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  onerror: ((event: unknown) => void) | null;
  onclose: ((event: { code?: number; reason?: string }) => void) | null;
};

export type SocketFactory = (url: string, protocols?: string[]) => SocketLike;

export const defaultSocket: SocketFactory = (url, protocols) =>
  new WebSocket(url, protocols) as unknown as SocketLike;

export const SOCKET_OPEN = 1;

/** What PhoneCallService drives, whichever engine is behind it. */
export interface PhoneVoiceEngine {
  start(): void;
  /** 8 kHz mu-law from the phone line. */
  pushAudio(mulaw: Uint8Array): void;
  /** A private instruction from the user; false when the engine isn't connected. */
  instruct(text: string): boolean;
  close(): void;
}

export interface PhoneEngineOptions {
  readonly apiKey: string;
  readonly brief: PhoneCallBrief;
  readonly hooks: PhoneVoiceAgentHooks;
  readonly socketFactory?: SocketFactory;
}

/** Mean level of a line frame (16-bit scale) above which the other side is making sound. */
export const LINE_VOICE_LEVEL = 400;

export const instructionText = (text: string) =>
  `Private instruction from the user (the other party can't hear this): ${text}`;

export const bytesOf = (data: unknown): Uint8Array | null =>
  data instanceof ArrayBuffer
    ? new Uint8Array(data)
    : ArrayBuffer.isView(data)
      ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
      : null;

/** The function effects and hang-up timing both engines share. */
export abstract class PhoneAgentBase implements PhoneVoiceEngine {
  protected closed = false;
  protected holding = false;
  protected speaking = false;
  protected endRequest: { summary: string; outcome: PhoneCallOutcome } | null = null;
  private ending: ReturnType<typeof setTimeout> | null = null;
  /** When the audio already sent finishes playing on the line (ms, performance clock). */
  private playbackEndsAt = 0;
  /** When the other side last made sound, for turn latency (ms, performance clock). */
  private lastVoiceAt = 0;
  protected readonly options: PhoneEngineOptions;

  constructor(options: PhoneEngineOptions) {
    this.options = options;
  }

  abstract start(): void;
  abstract pushAudio(mulaw: Uint8Array): void;
  abstract instruct(text: string): boolean;

  close() {
    this.closed = true;
    if (this.ending) clearTimeout(this.ending);
    this.ending = null;
    this.closeTransport();
  }

  protected abstract closeTransport(): void;

  /** Sends the agent's audio and tracks how long the line needs to play it. */
  protected playAudio(mulaw: Uint8Array) {
    const now = performance.now();
    // A reply starting on a quiet line ends the other side's turn.
    if (this.playbackEndsAt <= now && this.lastVoiceAt > 0) {
      this.options.hooks.onLatency?.(Math.round(now - this.lastVoiceAt));
      this.lastVoiceAt = 0;
    }
    this.playbackEndsAt = Math.max(now, this.playbackEndsAt) + (mulaw.length / 8000) * 1000;
    this.options.hooks.sendAudio(mulaw);
  }

  protected clearPlayback() {
    this.playbackEndsAt = 0;
    this.options.hooks.clearAudio();
  }

  private remainingPlaybackMs() {
    return Math.max(0, this.playbackEndsAt - performance.now());
  }

  protected setHold(on: boolean) {
    if (this.holding === on) return;
    this.holding = on;
    this.options.hooks.onHold(on);
  }

  /**
   * Notes whether the line carries a voice and returns the frame's mean level (16-bit scale).
   * Turn latency is the same measure for every engine: from the last sound the other side made
   * to the first audio of the agent's reply.
   */
  protected hearAudio(mulaw: Uint8Array): number {
    let level = 0;
    for (const byte of mulaw) level += Math.abs(mulawToLinear(byte));
    level /= Math.max(1, mulaw.length);
    if (level > LINE_VOICE_LEVEL) this.lastVoiceAt = performance.now();
    return level;
  }

  protected agentSpeaking() {
    this.speaking = true;
    this.setHold(false);
  }

  /** The agent's audio finished; a pending hang-up goes once the line has played it. */
  protected agentAudioDone() {
    this.speaking = false;
    if (this.endRequest) this.restartEndTimer(this.remainingPlaybackMs() + 800);
  }

  private restartEndTimer(ms: number) {
    if (this.ending) clearTimeout(this.ending);
    this.ending = setTimeout(() => this.finishEnd(), ms);
  }

  private finishEnd() {
    const request = this.endRequest;
    if (!request || this.closed) return;
    if (this.ending) clearTimeout(this.ending);
    this.ending = null;
    this.options.hooks.onEndCall(request.summary, request.outcome);
  }

  /** Runs a function the model called and returns what to tell it. */
  protected runFunction(name: string, args: Record<string, unknown>): string {
    const { hooks } = this.options;
    const text = (key: string) =>
      typeof args[key] === "string" ? (args[key] as string).trim() : "";
    switch (name) {
      case "press_keys": {
        const digits = sanitizeDtmfDigits(text("digits"));
        if (!digits) return "No valid keys to press.";
        this.clearPlayback();
        this.lastVoiceAt = 0; // key presses aren't a spoken turn
        this.playAudio(dtmfMulaw(digits));
        hooks.onLine("system", `Pressed ${digits.replace(/w/gi, " ")}`);
        return `Pressed ${digits}. Stay silent and listen for what comes next.`;
      }
      case "wait": {
        if (text("reason") === "hold") {
          if (!this.holding) hooks.onLine("system", "On hold");
          this.setHold(true);
        }
        return "Waiting silently. Do not say anything until a live person speaks to you.";
      }
      case "ask_user": {
        const question = text("question");
        if (question) hooks.onAskUser(question);
        return "Question sent to the user. Keep the line open, stall politely if needed, and continue when their answer arrives as a private instruction.";
      }
      case "transfer_note": {
        const note = text("text");
        if (note) hooks.onLine("system", `Note: ${note}`);
        return "Noted.";
      }
      case "end_call": {
        const outcome = OUTCOMES.find((o) => o === text("outcome")) ?? "partial";
        this.endRequest = { summary: text("summary") || "Call ended.", outcome };
        // Let the goodbye finish playing: hang up after its audio ends, or 6 s at most.
        this.restartEndTimer(this.speaking ? 8000 : this.remainingPlaybackMs() + 1500);
        return "The call is ending. Say nothing more.";
      }
      default:
        return "Unknown function.";
    }
  }
}

export const parseArgs = (raw: unknown): Record<string, unknown> => {
  if (raw && typeof raw === "object") return raw as Record<string, unknown>;
  try {
    return JSON.parse(typeof raw === "string" ? raw : "{}") as Record<string, unknown>;
  } catch {
    return {};
  }
};

/** Deepgram Voice Agent: mu-law both ways, Deepgram STT and TTS around a managed LLM. */
export class DeepgramVoiceAgent extends PhoneAgentBase {
  private socket: SocketLike | null = null;
  private keepAlive: ReturnType<typeof setInterval> | null = null;
  private pending: Uint8Array[] = [];
  private ready = false;

  start() {
    const socket = (this.options.socketFactory ?? defaultSocket)(DEEPGRAM_AGENT_URL, [
      "token",
      this.options.apiKey,
    ]);
    this.socket = socket;
    socket.binaryType = "arraybuffer";
    socket.onopen = () => {
      socket.send(JSON.stringify(phoneAgentSettings(this.options.brief)));
      this.keepAlive = setInterval(() => {
        if (socket.readyState === SOCKET_OPEN) socket.send(JSON.stringify({ type: "KeepAlive" }));
      }, 8000);
    };
    socket.onmessage = (event) => this.onMessage(event.data);
    socket.onerror = () => {
      if (!this.closed) this.options.hooks.onError("The voice agent connection failed.");
    };
    socket.onclose = () => {
      if (!this.closed && this.endRequest === null)
        this.options.hooks.onError("The voice agent disconnected.");
      if (this.keepAlive) clearInterval(this.keepAlive);
      this.keepAlive = null;
    };
  }

  pushAudio(mulaw: Uint8Array) {
    if (this.closed) return;
    this.hearAudio(mulaw);
    if (!this.ready) {
      if (this.pending.length < 250) this.pending.push(mulaw);
      return;
    }
    if (this.socket?.readyState === SOCKET_OPEN) this.socket.send(mulaw);
  }

  instruct(text: string) {
    const socket = this.socket;
    if (!socket || socket.readyState !== SOCKET_OPEN) return false;
    socket.send(JSON.stringify({ type: "UpdatePrompt", prompt: instructionText(text) }));
    return true;
  }

  protected closeTransport() {
    if (this.keepAlive) clearInterval(this.keepAlive);
    this.keepAlive = null;
    const socket = this.socket;
    this.socket = null;
    if (socket && socket.readyState <= SOCKET_OPEN) socket.close();
  }

  private onMessage(data: unknown) {
    const { hooks } = this.options;
    if (typeof data !== "string") {
      const bytes = bytesOf(data);
      if (bytes) this.playAudio(bytes);
      return;
    }
    let message: Record<string, unknown>;
    try {
      message = JSON.parse(data) as Record<string, unknown>;
    } catch {
      return;
    }
    switch (message.type) {
      case "SettingsApplied": {
        this.ready = true;
        const queued = this.pending;
        this.pending = [];
        for (const chunk of queued) this.pushAudio(chunk);
        return;
      }
      case "ConversationText": {
        const content = typeof message.content === "string" ? message.content.trim() : "";
        if (!content) return;
        if (message.role === "user") hooks.onLine("other", content);
        else {
          this.setHold(false);
          hooks.onLine("assistant", content);
        }
        return;
      }
      case "UserStartedSpeaking":
        this.clearPlayback();
        return;
      case "AgentStartedSpeaking":
        this.agentSpeaking();
        return;
      case "AgentAudioDone":
        this.agentAudioDone();
        return;
      case "FunctionCallRequest": {
        const functions = Array.isArray(message.functions) ? message.functions : [];
        for (const call of functions as Array<Record<string, unknown>>) {
          if (call.client_side === false) continue;
          const name = typeof call.name === "string" ? call.name : "";
          const content = this.runFunction(name, parseArgs(call.arguments));
          if (this.socket?.readyState === SOCKET_OPEN)
            this.socket.send(
              JSON.stringify({ type: "FunctionCallResponse", id: call.id, name, content }),
            );
        }
        return;
      }
      case "Error":
        hooks.onError(
          typeof message.description === "string" ? message.description : "Voice agent error.",
        );
        return;
      default:
        return;
    }
  }
}
