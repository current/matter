// @effect-diagnostics globalTimers:off globalDate:off -- Real-time socket client at the adapter boundary, driven by callbacks.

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
  const queued: Uint8Array[] = [];
  const ready = new Promise<number>((resolve, reject) => {
    socket.addEventListener("message", (message) => {
      const text =
        typeof message.data === "string"
          ? message.data
          : new TextDecoder().decode(message.data as ArrayBuffer);
      const event = parseDeepgramFluxEvent(text);
      if (event === null) return;
      if (event.type === "Connected") {
        open = true;
        for (const chunk of queued.splice(0)) socket.send(chunk);
        resolve(nowMs());
      } else if (event.type === "TurnInfo") {
        onTurn({ event: event.event, transcript: event.transcript, at: nowMs() });
      } else {
        onClose(`flux error: ${event.description ?? "unknown"}`);
      }
    });
    socket.addEventListener("error", () => reject(new Error("Deepgram Flux connection failed")));
    socket.addEventListener("close", (event) => {
      closed = true;
      reject(new Error(`Deepgram Flux closed (${event.code})`));
      onClose(`flux closed ${event.code} ${event.reason}`);
    });
  });
  ready.catch(() => undefined);
  // The mic starts before Flux answers; up to 5 s of audio waits here so the first words survive.
  const MAX_QUEUED = 250;
  return {
    ready,
    send(pcm) {
      if (closed) return;
      if (!open) {
        if (queued.length < MAX_QUEUED) queued.push(pcm);
        return;
      }
      socket.send(pcm);
    },
    forceEndTurn() {
      if (open && !closed) socket.send(JSON.stringify({ type: "ForceEndTurn" }));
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
