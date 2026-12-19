// oxlint-disable effecttsgo/global-timers -- Provider callback deadline before recognition is available.
import { parseDeepgramFluxEvent } from "../../voiceAssistant/voiceAssistantFluxWs.ts";

export interface VoiceFluxOptions {
  readonly apiKey: string;
  /** Push-to-talk runs with end of turn at 1.0 and ends turns with ForceEndTurn on release. */
  readonly mode: "handsfree" | "ptt";
  readonly keyterms: ReadonlyArray<string>;
}

export interface VoiceFluxTurnEvent {
  readonly event: "StartOfTurn" | "Update" | "EagerEndOfTurn" | "TurnResumed" | "EndOfTurn";
  readonly transcript: string;
  readonly at: number;
}

export interface VoiceFluxClient {
  readonly ready: Promise<number>;
  send(pcm: Uint8Array): void;
  forceEndTurn(): void;
  close(): void;
}

// Measured on a real recording of mid-sentence hesitations: no pause inside a line reached 0.6,
// and end of turn 0.6 answers ~200 ms sooner than 0.7. The hold rule covers what 0.6 lets through
// (equal false endings on the synthetic corpus); 0.5 cut real sentences. Eager 0.4 keeps
// speculation ahead of end of turn, which it barely is at 0.5.
const HANDSFREE = { eot: "0.6", eager: "0.4" };
const MAX_KEYTERMS = 60;

function fluxUrl(options: Pick<VoiceFluxOptions, "mode" | "keyterms">): string {
  const params = new URLSearchParams({
    model: "flux-general-en",
    encoding: "linear16",
    sample_rate: "16000",
    eot_threshold: options.mode === "ptt" ? "1.0" : HANDSFREE.eot,
  });
  if (options.mode === "handsfree") params.set("eager_eot_threshold", HANDSFREE.eager);
  const seen = new Set<string>();
  for (const term of options.keyterms) {
    const clean = term.trim();
    if (clean.length < 2 || clean.length > 40 || seen.has(clean.toLowerCase())) continue;
    seen.add(clean.toLowerCase());
    params.append("keyterm", clean);
    if (seen.size >= MAX_KEYTERMS) break;
  }
  return `wss://api.deepgram.com/v2/listen?${params}`;
}

export function connectVoiceFlux(
  options: VoiceFluxOptions,
  onTurn: (event: VoiceFluxTurnEvent) => void,
  onClose: (reason: string) => void,
): VoiceFluxClient {
  const socket = new WebSocket(fluxUrl(options), ["token", options.apiKey]);
  socket.binaryType = "arraybuffer";
  let open = false;
  let closed = false;
  const queued: (Uint8Array | string)[] = [];
  let bytes = 0;
  let finalIndex = -1;
  const send = (frame: Uint8Array | string) => {
    if (closed) return;
    if (open) {
      socket.send(frame);
      return;
    }
    if (typeof frame !== "string") bytes += frame.byteLength;
    if (bytes > 160000 || queued.length >= 512) {
      closed = true;
      socket.close();
      onClose("Voice input buffer full");
      return;
    }
    queued.push(frame);
  };
  const ready = new Promise<number>((resolve, reject) => {
    const deadline = setTimeout(() => {
      if (open || closed) return;
      reject(new Error("Speech recognition timed out"));
      socket.close();
    }, 5000);
    socket.addEventListener("message", (message) => {
      const text =
        typeof message.data === "string"
          ? message.data
          : new TextDecoder().decode(message.data as ArrayBuffer);
      const event = parseDeepgramFluxEvent(text);
      if (closed || event === null) return;
      if (event.type === "Connected") {
        clearTimeout(deadline);
        open = true;
        for (const chunk of queued.splice(0)) socket.send(chunk);
        resolve(nowMs());
      } else if (event.type === "TurnInfo") {
        if (event.turn_index !== undefined) {
          if (event.turn_index <= finalIndex) return;
          if (event.event === "EndOfTurn") finalIndex = event.turn_index;
        }
        onTurn({ event: event.event, transcript: event.transcript, at: nowMs() });
      } else {
        onClose(`flux error: ${event.description ?? "unknown"}`);
      }
    });
    socket.addEventListener("error", () => reject(new Error("Deepgram Flux connection failed")));
    socket.addEventListener("close", (event) => {
      clearTimeout(deadline);
      closed = true;
      reject(new Error(`Deepgram Flux closed (${event.code})`));
      onClose(`flux closed ${event.code} ${event.reason}`);
    });
  });
  ready.catch(() => undefined);
  return {
    ready,
    send,
    forceEndTurn() {
      send(JSON.stringify({ type: "ForceEndTurn" }));
    },
    close() {
      if (closed) return;
      closed = true;
      try {
        if (open) socket.send(JSON.stringify({ type: "CloseStream" }));
        socket.close();
      } catch {}
    },
  };
}

function nowMs(): number {
  return performance.timeOrigin + performance.now();
}
