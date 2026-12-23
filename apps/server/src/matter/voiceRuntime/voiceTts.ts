// oxlint-disable effecttsgo/global-timers, effecttsgo/global-random -- Real-time socket client at the adapter boundary, driven by callbacks.

import { elevenLabsProblem } from "./voiceProblems.ts";

// ElevenLabs v4 Turbo over the Text to Dialogue WebSocket: 136/199 ms warm first audio in the
// Phase 1 bench, against 553 ms for the old whole-sentence HTTP path. One voice per socket, and a
// socket takes about 220 ms to open, so a session reuses a clean persistent socket across turns
// (preserving v4 dialogue context stitching) while keeping a warm spare for instant failover.
const DIALOGUE_URL =
  "wss://api.elevenlabs.io/v1/text-to-dialogue/stream-input?model_id=eleven_v4_turbo&output_format=pcm_24000";
const KEEP_ALIVE_MS = 15_000;

interface DialogueSocket {
  readonly socket: WebSocket;
  readonly ready: Promise<number>;
  fail: () => void;
  onAudio: (pcm: Uint8Array) => void;
  onFinal: () => void;
  onFailure: () => void;
  dead: boolean;
}

function openDialogueSocket(
  apiKey: string,
  voiceId: string,
  onProblem: (problem: string) => void,
): DialogueSocket {
  const socket = new WebSocket(DIALOGUE_URL);
  const ready = Promise.withResolvers<number>();
  void ready.promise.catch(() => undefined);
  const connect = setTimeout(() => entry.fail(), 5000);
  const keepAlive = setInterval(() => {
    try {
      socket.send(JSON.stringify({ keep_alive: true }));
    } catch {
      entry.fail();
    }
  }, KEEP_ALIVE_MS);
  const entry: DialogueSocket = {
    socket,
    ready: ready.promise,
    dead: false,
    onAudio: () => undefined,
    onFinal: () => undefined,
    onFailure: () => undefined,
    fail() {
      if (entry.dead) return;
      entry.dead = true;
      clearTimeout(connect);
      clearInterval(keepAlive);
      ready.reject(new Error("Voice connection failed"));
      try {
        socket.close();
      } catch {}
      entry.onFailure();
    },
  };
  socket.addEventListener("open", () => {
    if (entry.dead) return;
    clearTimeout(connect);
    try {
      socket.send(JSON.stringify({ voices: [voiceId], xi_api_key: apiKey }));
      ready.resolve(nowMs());
    } catch {
      entry.fail();
    }
  });
  socket.addEventListener("error", entry.fail);
  const refused = (detail: unknown) => {
    const problem = entry.dead ? null : elevenLabsProblem(String(detail));
    entry.fail();
    if (problem) onProblem(problem);
  };
  socket.addEventListener("close", (event) => refused(event.reason));
  socket.addEventListener("message", (message) => {
    if (entry.dead || typeof message.data !== "string") return;
    try {
      const data = JSON.parse(message.data);
      if (data.error) return refused(`${JSON.stringify(data.error)} ${data.message ?? ""}`);
      if (typeof data.audio === "string" && data.audio) {
        const pcm = Buffer.from(data.audio, "base64");
        if (!pcm.length || pcm.length % 2) return entry.fail();
        entry.onAudio(pcm);
      }
      if (data.is_final_audio_for_turn === true) entry.onFinal();
    } catch {
      entry.fail();
    }
  });
  return entry;
}

export interface VoiceTtsSpeaker {
  /** Sends a phrase; audio arrives on the speaker's `onAudio`. */
  say(phrase: string): void;
  /** Resolves once every phrase said so far has produced its final audio. */
  readonly finished: () => Promise<void>;
  /** Stops this speaker; its socket is discarded because it may still stream old audio. */
  cancel(): void;
  /** Returns a cleanly finished socket to the pool for the next turn, or discards it otherwise. */
  release(): void;
}

export interface VoiceTtsPool {
  readonly ready: Promise<number>;
  speaker(onAudio: (pcm: Uint8Array) => void): VoiceTtsSpeaker;
  close(): void;
}

export function createVoiceTtsPool(
  apiKey: string,
  voiceId: string,
  /** The account can't speak at all: a refused key, no credit or a voice that is gone. */
  onProblem: (problem: string) => void = () => undefined,
): VoiceTtsPool {
  let closed = false;
  const open = () =>
    openDialogueSocket(apiKey, voiceId, (problem) => {
      if (closed) return;
      failures = 6;
      onProblem(problem);
    });
  let persistent: DialogueSocket | null = null;
  const warm: DialogueSocket[] = [];
  const borrowers = new Set<() => void>();
  let failures = 0;
  let retry: ReturnType<typeof setTimeout> | undefined;
  const scheduleRetry = () => {
    if (closed || retry || ++failures >= 6) return;
    retry = setTimeout(
      () => {
        retry = undefined;
        fill();
      },
      250 * 2 ** (failures - 1) + Math.random() * 200,
    );
  };
  const fill = () => {
    if (closed || retry || failures >= 6) return;
    const target = persistent || borrowers.size > 0 ? 1 : 2;
    while (warm.length < target) {
      const entry = open();
      warm.push(entry);
      entry.onFailure = () => {
        const index = warm.indexOf(entry);
        if (index >= 0) warm.splice(index, 1);
        scheduleRetry();
      };
    }
  };
  fill();
  const ready = Promise.any(warm.map((socket) => socket.ready));
  void ready.catch(() => undefined);
  return {
    ready,
    speaker(onAudio) {
      let entry: DialogueSocket | undefined;
      let timer: ReturnType<typeof setTimeout> | undefined;
      let done: ReturnType<typeof Promise.withResolvers<void>> | undefined;
      let ended = closed;
      let audible = false;
      let retried = false;
      let sent = 0;
      let finals = 0;
      let audioSinceFinal = false;
      let budget: ReturnType<typeof setTimeout> | undefined;
      const phrases: string[] = [];
      const stop = (failed = false) => {
        if (ended) return;
        ended = true;
        clearTimeout(timer);
        clearTimeout(budget);
        borrowers.delete(cancel);
        entry?.fail();
        if (failed) done?.reject(new Error("Voice playback incomplete"));
        else done?.resolve();
      };
      const cancel = () => stop();
      const release = () => {
        if (ended) return;
        const reusable =
          !closed &&
          entry !== undefined &&
          !entry.dead &&
          phrases.length > 0 &&
          sent === phrases.length &&
          finals === phrases.length &&
          !audioSinceFinal &&
          persistent === null;
        if (!reusable) {
          stop();
          return;
        }
        ended = true;
        clearTimeout(timer);
        clearTimeout(budget);
        borrowers.delete(cancel);
        const socket = entry!;
        entry = undefined;
        persistent = socket;
        socket.onAudio = () => socket.fail();
        socket.onFinal = () => undefined;
        socket.onFailure = () => {
          if (persistent === socket) persistent = null;
          scheduleRetry();
        };
        done?.resolve();
        fill();
      };
      if (!closed) borrowers.add(cancel);
      const arm = () => {
        clearTimeout(timer);
        timer = setTimeout(() => entry?.fail(), audible ? 5000 : 3000);
      };
      const write = (socket: DialogueSocket) => {
        if (ended || socket.dead || entry !== socket) return;
        try {
          while (sent < phrases.length) {
            if (sent === finals) arm();
            socket.socket.send(
              JSON.stringify({
                inputs: [{ text: phrases[sent] + " ", voice_id: voiceId, new_turn: sent === 0 }],
              }),
            );
            sent++;
            socket.socket.send(JSON.stringify({ flush: true }));
          }
        } catch {
          socket.fail();
        }
      };
      const borrow = () => {
        const socket = persistent ?? warm.shift() ?? open();
        if (socket === persistent) persistent = null;
        entry = socket;
        socket.onFailure = () => {
          if (ended) return;
          if (finals === phrases.length) {
            entry = undefined;
            return;
          }
          if (audible || retried) return stop(true);
          retried = true;
          sent = 0;
          clearTimeout(timer);
          borrow();
        };
        socket.onAudio = (pcm) => {
          if (finals >= sent) return;
          clearTimeout(budget);
          audible = true;
          audioSinceFinal = true;
          failures = 0;
          arm();
          onAudio(pcm);
        };
        socket.onFinal = () => {
          if (!audioSinceFinal || finals >= sent) return;
          audioSinceFinal = false;
          if (++finals === phrases.length) {
            clearTimeout(timer);
            done?.resolve();
          } else arm();
        };
        fill();
        void socket.ready.then(() => write(socket), socket.fail);
      };
      return {
        say(phrase) {
          if (ended) return;
          if (finals === phrases.length) {
            done = Promise.withResolvers<void>();
            void done.promise.catch(() => undefined);
          }
          if (!phrases.length) budget = setTimeout(() => stop(true), 8000);
          phrases.push(phrase);
          if (!entry) borrow();
          else {
            const socket = entry;
            void socket.ready.then(() => write(socket), socket.fail);
          }
        },
        finished: () => done?.promise ?? Promise.resolve(),
        cancel,
        release,
      };
    },
    close() {
      closed = true;
      clearTimeout(retry);
      for (const cancel of borrowers) cancel();
      if (persistent) {
        const socket = persistent;
        persistent = null;
        socket.fail();
      }
      while (warm.length) warm[0]!.fail();
    },
  };
}

function nowMs(): number {
  return performance.timeOrigin + performance.now();
}
