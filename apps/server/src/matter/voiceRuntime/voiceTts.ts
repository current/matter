// @effect-diagnostics globalTimers:off globalDate:off -- Real-time socket client at the adapter boundary, driven by callbacks.

// ElevenLabs v4 Turbo over the Text to Dialogue WebSocket: 136/199 ms warm first audio in the
// Phase 1 bench, against 553 ms for the old whole-sentence HTTP path. One voice per socket, and a
// socket takes about 220 ms to open, so a session keeps one warm socket and one spare.
const DIALOGUE_URL =
  "wss://api.elevenlabs.io/v1/text-to-dialogue/stream-input?model_id=eleven_v4_turbo&output_format=pcm_24000";
const KEEP_ALIVE_MS = 15_000;

interface DialogueSocket {
  readonly socket: WebSocket;
  readonly ready: Promise<number>;
  onAudio: (pcm: Uint8Array) => void;
  onFinal: () => void;
  dead: boolean;
  keepAlive: ReturnType<typeof setInterval>;
}

function openDialogueSocket(apiKey: string, voiceId: string, onDead: () => void): DialogueSocket {
  const socket = new WebSocket(DIALOGUE_URL);
  const entry: DialogueSocket = {
    socket,
    ready: Promise.resolve(0),
    onAudio: () => undefined,
    onFinal: () => undefined,
    dead: false,
    keepAlive: setInterval(() => {
      try {
        socket.send(JSON.stringify({ keep_alive: true }));
      } catch {}
    }, KEEP_ALIVE_MS),
  };
  (entry as { ready: Promise<number> }).ready = new Promise<number>((resolve, reject) => {
    socket.addEventListener("open", () => {
      socket.send(JSON.stringify({ voices: [voiceId], xi_api_key: apiKey }));
      resolve(nowMs());
    });
    socket.addEventListener("error", () => reject(new Error("ElevenLabs connection failed")));
  });
  entry.ready.catch(() => undefined);
  socket.addEventListener("message", (message) => {
    if (typeof message.data !== "string") return;
    let parsed: { audio?: string; is_final_audio_for_turn?: unknown; is_final?: boolean };
    try {
      parsed = JSON.parse(message.data);
    } catch {
      return;
    }
    if (parsed.audio) entry.onAudio(Buffer.from(parsed.audio, "base64"));
    // Each flush ends with `is_final_audio_for_turn`; `is_final` only comes when the socket closes.
    if ("is_final_audio_for_turn" in parsed) entry.onFinal();
  });
  socket.addEventListener("close", () => {
    entry.dead = true;
    clearInterval(entry.keepAlive);
    onDead();
  });
  return entry;
}

function closeDialogueSocket(entry: DialogueSocket) {
  clearInterval(entry.keepAlive);
  entry.dead = true;
  try {
    if (entry.socket.readyState === WebSocket.OPEN)
      entry.socket.send(JSON.stringify({ close_socket: true }));
    entry.socket.close();
  } catch {}
}

export interface VoiceTtsSpeaker {
  /** Sends a phrase; audio arrives on the speaker's `onAudio`. */
  say(phrase: string): void;
  /** Resolves once every phrase said so far has produced its final audio. */
  readonly finished: () => Promise<void>;
  /** Stops this speaker; its socket is discarded because it may still stream old audio. */
  cancel(): void;
  /** Closes the socket once the turn's audio is complete. */
  release(): void;
}

export interface VoiceTtsPool {
  readonly ready: Promise<number>;
  speaker(onAudio: (pcm: Uint8Array) => void): VoiceTtsSpeaker;
  close(): void;
}

export function createVoiceTtsPool(apiKey: string, voiceId: string): VoiceTtsPool {
  let closed = false;
  let warm: DialogueSocket | null = null;
  let spare: DialogueSocket | null = null;
  const replace = () => {
    if (closed) return;
    if (warm?.dead) warm = null;
    if (spare?.dead) spare = null;
    if (!warm) {
      warm = spare ?? openDialogueSocket(apiKey, voiceId, replace);
      spare = null;
    }
    spare ??= openDialogueSocket(apiKey, voiceId, replace);
  };
  replace();
  return {
    ready: warm!.ready,
    speaker(onAudio) {
      replace();
      // The turn owns this socket until it ends, then closes it; the pool reopens a spare.
      const entry = warm!;
      warm = null;
      replace();
      let pending = 0;
      let cancelled = false;
      let released = false;
      let settle: (() => void) | null = null;
      const release = () => {
        if (released) return;
        released = true;
        closeDialogueSocket(entry);
      };
      entry.onAudio = (pcm) => {
        if (!cancelled) onAudio(pcm);
      };
      entry.onFinal = () => {
        pending = Math.max(0, pending - 1);
        if (pending === 0) settle?.();
      };
      let first = true;
      return {
        say(phrase) {
          if (cancelled || closed) return;
          pending++;
          const newTurn = first;
          first = false;
          void entry.ready.then(() => {
            if (cancelled || entry.dead) return;
            entry.socket.send(
              JSON.stringify({
                inputs: [{ text: `${phrase} `, voice_id: voiceId, new_turn: newTurn }],
              }),
            );
            entry.socket.send(JSON.stringify({ flush: true }));
          });
        },
        finished: () =>
          pending === 0 || cancelled
            ? Promise.resolve()
            : new Promise<void>((resolve) => {
                settle = resolve;
              }),
        cancel() {
          cancelled = true;
          settle?.();
          release();
        },
        release,
      };
    },
    close() {
      closed = true;
      for (const entry of [warm, spare]) if (entry) closeDialogueSocket(entry);
      warm = null;
      spare = null;
    },
  };
}

function nowMs(): number {
  return performance.timeOrigin + performance.now();
}
