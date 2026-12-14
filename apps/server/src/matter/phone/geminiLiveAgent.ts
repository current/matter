// oxlint-disable effecttsgo/global-timers -- Real-time socket client at the adapter boundary, driven by callbacks.
import { mulaw8kToPcm16k, Pcm24kToMulaw8k } from "./phoneAudio.ts";
import {
  bytesOf,
  defaultSocket,
  instructionText,
  LINE_VOICE_LEVEL,
  parseArgs,
  PHONE_AGENT_FUNCTIONS,
  PhoneAgentBase,
  phoneAgentPrompt,
  SOCKET_OPEN,
  type SocketLike,
} from "./phoneVoiceAgent.ts";

/**
 * Gemini Live (Google AI, free tier) as the call's voice engine: native audio in and out over
 * BidiGenerateContent, with transcription both ways for the live transcript.
 */

const GEMINI_LIVE_URL =
  "wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent";
const GEMINI_LIVE_MODELS = ["gemini-4-live", "gemini-3.8-live"] as const;
const GEMINI_LIVE_VOICE = "Aoede";
/**
 * Gemini can hold a turn open on an idle phone line (a first "Hello" ended 4.8 s late), so after
 * this much quiet line following a voice the agent says the audio paused. 700 ms replies in 1.3 to
 * 1.5 s and stays near Gemini's own 850 ms, so menu pauses split little sooner than before.
 * A line too noisy to read as quiet (frames at or above QUIET_LEVEL) is left to Gemini alone.
 */
const END_OF_SPEECH_QUIET_MS = 700;
const QUIET_LEVEL = 100;
/**
 * Gemini never detects speech that is the first audio of a session (a callee already talking as
 * the stream opens got no reply at all), so a new session starts with this much silence. A
 * resumed one doesn't: the silence would land inside whatever the other side is saying.
 */
const LEAD_IN_MS = 500;

/** Gemini's schema types are the OpenAPI enum names. */
const toGeminiSchema = (schema: unknown): unknown => {
  if (Array.isArray(schema)) return schema.map(toGeminiSchema);
  if (!schema || typeof schema !== "object") return schema;
  return Object.fromEntries(
    Object.entries(schema).map(([key, value]) => [
      key,
      key === "type" && typeof value === "string" ? value.toUpperCase() : toGeminiSchema(value),
    ]),
  );
};

function geminiLiveSetup(
  brief: Parameters<typeof phoneAgentPrompt>[0],
  model: string,
  resumeHandle: string | null,
) {
  return {
    setup: {
      model: `models/${model}`,
      generationConfig: {
        responseModalities: ["AUDIO"],
        speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: GEMINI_LIVE_VOICE } } },
      },
      systemInstruction: { parts: [{ text: phoneAgentPrompt(brief) }] },
      tools: [
        {
          functionDeclarations: PHONE_AGENT_FUNCTIONS.map((fn) => ({
            name: fn.name,
            description: fn.description,
            parameters: toGeminiSchema(fn.parameters),
          })),
        },
      ],
      inputAudioTranscription: {},
      outputAudioTranscription: {},
      // Audio sessions stop at 15 minutes without compression; hold queues run longer.
      contextWindowCompression: { slidingWindow: {}, triggerTokens: 25_600 },
      // Connections end every ~10 minutes; a handle carries the session to the next one.
      sessionResumption: resumeHandle ? { handle: resumeHandle } : {},
    },
  };
}

/** A transcript line arrives in fragments; it is one line once the speaker pauses. */
class FragmentBuffer {
  private text = "";
  private timer: ReturnType<typeof setTimeout> | null = null;
  private readonly emit: (text: string) => void;
  private readonly idleMs: number;
  constructor(emit: (text: string) => void, idleMs: number) {
    this.emit = emit;
    this.idleMs = idleMs;
  }
  add(fragment: string) {
    this.text += fragment;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => this.flush(), this.idleMs);
  }
  flush() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const line = this.text.replace(/\s+/g, " ").trim();
    this.text = "";
    if (line) this.emit(line);
  }
}

export class GeminiLiveAgent extends PhoneAgentBase {
  private socket: SocketLike | null = null;
  private ready = false;
  private pending: Uint8Array[] = [];
  private resumeHandle: string | null = null;
  private modelIndex = 0;
  private reconnecting = false;
  /** The turn that called end_call is over: anything the model says after it is never played. */
  private silentAfterEnd = false;
  /** Quiet line audio since the other side's last sound; null before a voice and once reported. */
  private quietMs: number | null = null;
  private readonly downsampler = new Pcm24kToMulaw8k();
  private readonly heard = new FragmentBuffer(
    (text) => this.options.hooks.onLine("other", text),
    1500,
  );
  private readonly said = new FragmentBuffer(
    (text) => this.options.hooks.onLine("assistant", text),
    4000,
  );

  start() {
    this.connect();
  }

  private connect() {
    const socket = (this.options.socketFactory ?? defaultSocket)(
      `${GEMINI_LIVE_URL}?key=${encodeURIComponent(this.options.apiKey)}`,
    );
    this.socket = socket;
    this.ready = false;
    socket.binaryType = "arraybuffer";
    socket.onopen = () => {
      const model = GEMINI_LIVE_MODELS[this.modelIndex] ?? GEMINI_LIVE_MODELS[0];
      socket.send(JSON.stringify(geminiLiveSetup(this.options.brief, model, this.resumeHandle)));
    };
    socket.onmessage = (event) => this.onMessage(socket, event.data);
    socket.onerror = () => undefined;
    socket.onclose = (event) => {
      if (this.socket !== socket || this.closed) return;
      this.socket = null;
      // A model this key can't use falls back once to the older Live model.
      if (!this.ready && this.modelIndex + 1 < GEMINI_LIVE_MODELS.length && !this.resumeHandle) {
        this.modelIndex++;
        this.connect();
        return;
      }
      if (this.endRequest) return;
      if (this.resumeHandle && !this.reconnecting) {
        this.reconnecting = true;
        this.connect();
        return;
      }
      this.options.hooks.onError(
        `The voice agent disconnected${event.reason ? `: ${event.reason.slice(0, 160)}` : "."}`,
      );
    };
  }

  pushAudio(mulaw: Uint8Array) {
    if (this.closed) return;
    const level = this.hearAudio(mulaw);
    if (!this.ready) {
      if (this.pending.length < 250) this.pending.push(mulaw);
      return;
    }
    if (this.socket?.readyState !== SOCKET_OPEN) return;
    this.sendPcm(mulaw8kToPcm16k(mulaw));
    if (level >= QUIET_LEVEL) {
      if (level > LINE_VOICE_LEVEL || this.quietMs !== null) this.quietMs = 0;
    } else if (
      this.quietMs !== null &&
      !this.endRequest &&
      (this.quietMs += mulaw.length / 8) >= END_OF_SPEECH_QUIET_MS
    ) {
      this.quietMs = null;
      this.socket.send(JSON.stringify({ realtimeInput: { audioStreamEnd: true } }));
    }
  }

  private sendPcm(pcm16k: Uint8Array) {
    this.socket?.send(
      JSON.stringify({
        realtimeInput: {
          audio: { data: Buffer.from(pcm16k).toString("base64"), mimeType: "audio/pcm;rate=16000" },
        },
      }),
    );
  }

  instruct(text: string) {
    const socket = this.socket;
    if (!socket || socket.readyState !== SOCKET_OPEN || !this.ready) return false;
    socket.send(
      JSON.stringify({
        clientContent: {
          turns: [{ role: "user", parts: [{ text: instructionText(text) }] }],
          turnComplete: true,
        },
      }),
    );
    return true;
  }

  protected closeTransport() {
    this.heard.flush();
    this.said.flush();
    const socket = this.socket;
    this.socket = null;
    if (socket && socket.readyState <= SOCKET_OPEN) socket.close();
  }

  private onMessage(socket: SocketLike, data: unknown) {
    const raw = typeof data === "string" ? data : Buffer.from(bytesOf(data) ?? []).toString("utf8");
    let message: Record<string, any>;
    try {
      message = JSON.parse(raw) as Record<string, any>;
    } catch {
      return;
    }
    if (message.setupComplete) {
      this.ready = true;
      this.reconnecting = false;
      if (!this.resumeHandle) this.sendPcm(new Uint8Array(LEAD_IN_MS * 32));
      const queued = this.pending;
      this.pending = [];
      for (const chunk of queued) this.pushAudio(chunk);
      return;
    }
    if (message.sessionResumptionUpdate?.resumable && message.sessionResumptionUpdate.newHandle) {
      this.resumeHandle = String(message.sessionResumptionUpdate.newHandle);
      return;
    }
    if (message.goAway) {
      // Reconnect now with the latest handle, before the server closes this connection.
      if (this.resumeHandle && !this.reconnecting && socket === this.socket) {
        this.reconnecting = true;
        this.socket = null;
        socket.close();
        this.connect();
      }
      return;
    }
    if (message.toolCall) {
      const calls = Array.isArray(message.toolCall.functionCalls)
        ? message.toolCall.functionCalls
        : [];
      const functionResponses = calls.map((call: Record<string, unknown>) => ({
        id: call.id,
        name: call.name,
        // Every function here is fire-and-forget for the model: it keeps its turn or stays silent.
        response: {
          result: this.runFunction(String(call.name ?? ""), parseArgs(call.args)),
          scheduling: "SILENT",
        },
      }));
      if (functionResponses.length > 0 && socket.readyState === SOCKET_OPEN)
        socket.send(JSON.stringify({ toolResponse: { functionResponses } }));
      return;
    }
    const content = message.serverContent;
    if (!content) return;
    if (this.silentAfterEnd) return;
    if (content.inputTranscription?.text) {
      this.heard.add(String(content.inputTranscription.text));
    }
    if (content.outputTranscription?.text) {
      this.heard.flush();
      this.said.add(String(content.outputTranscription.text));
    }
    for (const part of content.modelTurn?.parts ?? []) {
      const audio = part?.inlineData;
      if (!audio?.data) continue;
      if (!this.speaking) {
        this.heard.flush();
        this.agentSpeaking();
      }
      const mulaw = this.downsampler.convert(Buffer.from(String(audio.data), "base64"));
      if (mulaw.length > 0) this.playAudio(mulaw);
    }
    if (content.interrupted) {
      this.clearPlayback();
      this.downsampler.reset();
      this.said.flush();
      this.agentAudioDone();
    }
    if (content.turnComplete) {
      this.said.flush();
      if (this.speaking) this.agentAudioDone();
      if (this.endRequest) this.silentAfterEnd = true;
    }
  }
}
