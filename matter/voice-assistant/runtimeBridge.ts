// oxlint-disable effecttsgo/global-timers, effecttsgo/node-builtin-import -- A plain Node module shared by Electron main and the bench harness; it has no Effect runtime.

// Joins the native `matter-voice` helper (mic, playback, hotkey, Mac actions) to the server's Voice
// Mode runtime socket. Plain Node: Electron main runs it, and so does the bench harness.

import * as NodeChildProcess from "node:child_process";

import {
  createVoiceFrameReader,
  encodeVoiceFrame,
  encodeVoiceJsonFrame,
  VOICE_FRAME_JSON,
  VOICE_FRAME_MIC,
  VOICE_FRAME_PLAYBACK,
  type VoiceHelperCommand,
  type VoiceHelperEvent,
  type VoiceHotkeyMode,
  type VoiceRuntimeClientMessage,
  type VoiceRuntimeServerMessage,
  type VoiceBridgeEvent,
  type VoiceBridgeStatus,
} from "./runtimeProtocol.ts";

export type {
  VoiceBridgeEvent,
  VoiceBridgeStatus,
  VoiceBridgeTurnLatency,
} from "./runtimeProtocol.ts";

export interface VoiceRuntimeBridgeOptions {
  readonly helperPath: string;
  /** Resolves the runtime socket URL, ticket included. */
  readonly connect: () => Promise<string>;
  readonly onEvent: (event: VoiceBridgeEvent) => void;
  readonly log?: (message: string, data?: Record<string, unknown>) => void;
  readonly hotkey?: VoiceHotkeyMode;
  /** Reply audio held before playback starts, to ride over network jitter. */
  readonly prebufferMs?: number;
  /** Tests only: replies play at zero volume, and sessions read this WAV instead of the mic. */
  readonly silentOutput?: boolean;
  readonly inject?: string;
  /**
   * The mode a double tap starts: push-to-talk over other apps, hands-free while Matter's window
   * is in front (where the chat shows the conversation). Hands-free when absent.
   */
  readonly toggleMode?: () => "handsfree" | "ptt";
  /** Whether the mic may open; a promise when macOS has to ask first. Allowed when absent. */
  readonly micAccess?: () => boolean | Promise<boolean>;
}

export interface VoiceRuntimeBridge {
  readonly ready: Promise<void>;
  start(input: {
    readonly mode: "handsfree" | "ptt";
    readonly activeThreadId?: string | null;
    readonly inject?: string;
    /** Push-to-talk started by holding the key: the mic is live from the first frame. */
    readonly held?: boolean;
  }): void;
  stop(): void;
  cancel(): void;
  cancelLaunch(): void;
  pttEnd(): void;
  /** The renderer painted the Voice Mode bar after a hotkey; `at` is that frame's wall time. */
  overlayShown(at: number): void;
  setHotkey(hotkey: VoiceHotkeyMode): void;
  dispose(): void;
}

const MAX_PENDING_MIC_FRAMES = 250;
/** Push-to-talk keeps this much audio from before the key goes down, so a first syllable survives. */
const PTT_PREROLL_FRAMES = 15;

export function createVoiceRuntimeBridge(options: VoiceRuntimeBridgeOptions): VoiceRuntimeBridge {
  const log = options.log ?? (() => undefined);
  const emit = options.onEvent;
  let hotkey: VoiceHotkeyMode = options.hotkey ?? "right-option";
  // A replay of real reply-audio arrivals stalled no turn at 80 ms (5% of turns at 0 ms).
  const prebufferMs = options.prebufferMs ?? 80;
  let apps: ReadonlyArray<string> = [];
  let helper: NodeChildProcess.ChildProcessWithoutNullStreams | null = null;
  let resolveReady: () => void = () => undefined;
  const ready = new Promise<void>((resolve) => (resolveReady = resolve));
  let disposed = false;

  interface Session {
    readonly mode: "handsfree" | "ptt";
    socket: WebSocket | null;
    open: boolean;
    readonly pendingMic: Uint8Array[];
    readonly requestedAt: number;
    micReadyMs: number | null;
    connectMs: number | null;
    /** Last voiced frame before each VAD silence, newest last (a few turns' worth). */
    readonly speechEnds: number[];
    audibleAt: Map<number, number>;
    closed: boolean;
    /** Capture reads a test WAV instead of the microphone. */
    inject: boolean;
    /** Push-to-talk sends the mic only while Right Option is held; `preroll` is what came before. */
    held: boolean;
    readonly preroll: Uint8Array[];
    /**
     * The server numbers turns from 1 in every session, but the helper drops audio for any turn
     * id it has already ended, so helper ids are the server's plus this session's base.
     */
    readonly turnBase: number;
  }
  let session: Session | null = null;
  let highestHelperTurnId = 0;
  const toHelperTurn = (current: Session, turnId: number) => {
    const id = current.turnBase + turnId;
    highestHelperTurnId = Math.max(highestHelperTurnId, id);
    return id;
  };
  let lastHotkeyAt: number | null = null;

  const sendHelper = (command: VoiceHelperCommand) => {
    if (helper?.stdin.writable) helper.stdin.write(encodeVoiceJsonFrame(command));
  };
  const sendServer = (message: VoiceRuntimeClientMessage) => {
    if (session?.socket && session.open) session.socket.send(JSON.stringify(message));
  };
  const status = (value: VoiceBridgeStatus) =>
    emit({
      type: "status",
      status: value,
      mode: value === "idle" ? null : (session?.mode ?? null),
    });

  const onHelperEvent = (event: VoiceHelperEvent) => {
    switch (event.type) {
      case "hello":
        apps = event.apps;
        log("voice helper ready", {
          version: event.version,
          hotkey: event.hotkey,
          mic: event.micPermission,
        });
        resolveReady();
        return;
      case "hotkey":
        lastHotkeyAt = event.at;
        emit({ type: "hotkey", kind: event.kind, at: event.at });
        if (event.kind === "toggle") {
          if (session) stop();
          else start({ mode: options.toggleMode?.() ?? "handsfree" });
        } else if (event.kind === "ptt-down") {
          if (!session) start({ mode: "ptt", held: true });
          else if (session.mode === "ptt" && !session.held) {
            session.held = true;
            for (const pcm of session.preroll.splice(0)) sendMic(session, pcm);
          }
        } else if (event.kind === "ptt-up") {
          pttEnd();
          if (session) session.held = false;
        } else {
          cancel();
          if (session) session.held = false;
        }
        return;
      case "mic-ready":
        log("voice capture started", { source: session?.inject ? "file" : "microphone" });
        if (session) {
          session.micReadyMs = event.firstFrameAt - event.requestedAt;
          emitSession();
        }
        return;
      case "vad":
        if (event.state === "speech") sendServer({ type: "speech-start", at: event.at });
        if (session && event.state === "silence") {
          session.speechEnds.push(event.at);
          if (session.speechEnds.length > 16) session.speechEnds.shift();
        }
        return;
      case "barge-in":
        sendServer({ type: "barge-in", at: event.at, playedMs: event.playedMs });
        return;
      case "playback": {
        if (!session || event.turnId <= session.turnBase) return;
        const turnId = event.turnId - session.turnBase;
        if (event.event === "started" && event.audibleAt !== undefined)
          session.audibleAt.set(turnId, event.audibleAt);
        if (event.event === "stalled")
          log("voice playback stalled", { turnId, stallMs: event.stallMs });
        if (
          event.event === "started" ||
          event.event === "drained" ||
          event.event === "flushed" ||
          event.event === "stalled"
        )
          sendServer({
            type: "playback",
            turnId,
            event: event.event,
            at: event.at,
            playedMs: event.playedMs,
          });
        if (event.event === "started") status("speaking");
        if (event.event === "drained") status("listening");
        return;
      }
      case "level":
        emit({ type: "level", input: event.input, output: event.output });
        return;
      case "action-result":
        sendServer({ type: "action-result", id: event.id, ok: event.ok, summary: event.summary });
        return;
      case "error":
        log("voice helper error", { message: event.message });
        return;
      case "mic-stopped":
      case "pong":
        return;
    }
  };

  const onHelperFrame = (kind: number, payload: Uint8Array) => {
    if (kind === VOICE_FRAME_JSON) {
      try {
        onHelperEvent(JSON.parse(new TextDecoder().decode(payload)) as VoiceHelperEvent);
      } catch (error) {
        log("voice helper sent bad JSON", { error: String(error) });
      }
      return;
    }
    if (kind === VOICE_FRAME_MIC && session && !session.closed) {
      // Payload: f64 capturedAt, then PCM; the server only wants the PCM.
      const pcm = payload.slice(8);
      if (session.mode === "ptt" && !session.held) {
        session.preroll.push(pcm);
        if (session.preroll.length > PTT_PREROLL_FRAMES) session.preroll.shift();
        return;
      }
      sendMic(session, pcm);
    }
  };

  const sendMic = (current: Session, pcm: Uint8Array) => {
    if (current.open) current.socket?.send(pcm as Uint8Array<ArrayBuffer>);
    else if (current.pendingMic.length < MAX_PENDING_MIC_FRAMES) current.pendingMic.push(pcm);
  };

  const spawnHelper = () => {
    const child = NodeChildProcess.spawn(options.helperPath, [], {
      stdio: ["pipe", "pipe", "pipe"],
    });
    helper = child;
    const reader = createVoiceFrameReader(onHelperFrame);
    child.stdout.on("data", (chunk: Buffer) => {
      try {
        reader(chunk);
      } catch (error) {
        log("voice helper stream broke", { error: String(error) });
        child.kill();
      }
    });
    child.stderr.on("data", (chunk: Buffer) =>
      log("voice helper stderr", { text: chunk.toString().slice(0, 500) }),
    );
    child.on("exit", (code, signal) => {
      log("voice helper exited", { code, signal });
      if (helper === child) helper = null;
      if (session) {
        emit({ type: "error", message: "The voice service quit. Retry, or end and start again." });
        stop();
      }
      // A crash restarts the helper once a second at most; an exit we asked for doesn't.
      if (!disposed) setTimeout(() => !disposed && !helper && spawnHelper(), 1_000);
    });
    sendHelper({
      type: "config",
      hotkey,
      prebufferMs,
      silentOutput: options.silentOutput === true,
    });
  };

  const emitSession = () => {
    if (!session) return;
    emit({
      type: "session",
      micReadyMs: session.micReadyMs,
      connectMs: session.connectMs,
      model: null,
    });
  };

  const onServerMessage = (current: Session, message: VoiceRuntimeServerMessage) => {
    switch (message.type) {
      case "ready":
        current.connectMs = message.at - current.requestedAt;
        emit({
          type: "session",
          micReadyMs: current.micReadyMs,
          connectMs: current.connectMs,
          model: message.model,
        });
        return;
      case "transcript":
        if (message.kind === "final")
          log("voice turn heard", { words: message.text.split(/\s+/).length });
        emit({ type: "transcript", text: message.text, final: message.kind === "final" });
        return;
      case "turn":
        if (message.state === "thinking") status("thinking");
        if (message.state === "cancelled") status("listening");
        return;
      case "reply":
        emit({ type: "reply", text: message.text });
        return;
      case "action":
        sendHelper({ type: "action", id: message.id, action: message.action });
        return;
      case "confirm":
        emit({
          type: "confirm",
          text: message.text,
          deadlineAt: message.deadlineAt,
          outcome: message.outcome ?? null,
        });
        return;
      case "end-of-turn-audio":
        sendHelper({ type: "end-of-turn-audio", turnId: toHelperTurn(current, message.turnId) });
        return;
      case "flush":
        sendHelper({ type: "flush", turnId: toHelperTurn(current, message.turnId) });
        return;
      case "barge-in-result":
        if (message.outcome !== "interrupt") sendHelper({ type: "unduck" });
        else emit({ type: "interrupted" });
        return;
      case "metrics": {
        // The VAD reports silence 300 ms after the last voiced frame, often after the final
        // transcript, so the turn's speech end is the latest one before its end of turn.
        const end =
          message.endOfTurnAt === null
            ? null
            : (current.speechEnds.findLast((at) => at <= message.endOfTurnAt!) ?? null);
        const audible = current.audibleAt.get(message.turnId) ?? null;
        emit({
          type: "latency",
          turn: {
            turnId: message.turnId,
            route: message.route,
            model: message.model,
            speculative: message.speculative,
            endpointMs:
              end !== null && message.endOfTurnAt !== null ? message.endOfTurnAt - end : null,
            firstTokenMs:
              message.firstTokenAt !== null && message.llmStartAt !== null
                ? message.firstTokenAt - message.llmStartAt
                : null,
            ttsFirstAudioMs:
              message.ttsFirstAudioAt !== null && message.firstPhraseAt !== null
                ? message.ttsFirstAudioAt - message.firstPhraseAt
                : null,
            endToAudibleMs: end !== null && audible !== null ? audible - end : null,
            costUsd: message.costUsd,
          },
        });
        return;
      }
      case "error":
        log("voice runtime error", { message: message.message, fatal: message.fatal === true });
        emit({ type: "error", message: message.message });
        if (message.fatal) stop();
        return;
    }
  };

  const start: VoiceRuntimeBridge["start"] = (input) => {
    if (session || disposed) return;
    const inject = input.inject ?? options.inject;
    const access = inject === undefined ? (options.micAccess?.() ?? true) : true;
    if (access !== true) {
      if (access === false) {
        emit({ type: "mic-permission", permission: "denied" });
        return;
      }
      void access.then((allowed) => {
        if (allowed) start(input);
        else emit({ type: "mic-permission", permission: "denied" });
      });
      return;
    }
    const requestedAt = performance.timeOrigin + performance.now();
    const current: Session = {
      mode: input.mode,
      socket: null,
      open: false,
      pendingMic: [],
      requestedAt,
      micReadyMs: null,
      connectMs: null,
      speechEnds: [],
      turnBase: highestHelperTurnId,
      audibleAt: new Map(),
      closed: false,
      inject: false,
      held: input.mode === "ptt" && input.held === true,
      preroll: [],
    };
    session = current;
    status("connecting");
    // The mic opens first: words said while the socket connects wait in `pendingMic`.
    current.inject = inject !== undefined;
    sendHelper({ type: "start-capture", requestedAt, ...(inject ? { inject } : {}) });
    void options.connect().then(
      (url) => {
        if (current.closed) return;
        const socket = new WebSocket(url);
        socket.binaryType = "arraybuffer";
        current.socket = socket;
        socket.addEventListener("open", () => {
          current.open = true;
          socket.send(
            JSON.stringify({
              type: "start",
              mode: input.mode,
              apps,
              activeThreadId: input.activeThreadId ?? null,
            }),
          );
          for (const pcm of current.pendingMic.splice(0))
            socket.send(pcm as Uint8Array<ArrayBuffer>);
          status("listening");
        });
        socket.addEventListener("message", (message) => {
          if (typeof message.data === "string") {
            try {
              onServerMessage(current, JSON.parse(message.data) as VoiceRuntimeServerMessage);
            } catch (error) {
              log("voice runtime sent bad JSON", { error: String(error) });
            }
          } else if (helper?.stdin.writable) {
            // Reply audio is `u32 turnId + PCM`, the helper's playback payload once the id is moved.
            const frame = new Uint8Array((message.data as ArrayBuffer).slice(0));
            const view = new DataView(frame.buffer);
            view.setUint32(0, toHelperTurn(current, view.getUint32(0, true)), true);
            helper.stdin.write(encodeVoiceFrame(VOICE_FRAME_PLAYBACK, frame));
          }
        });
        socket.addEventListener("close", (event) => {
          log("voice runtime socket closed", { code: event.code, byClient: current.closed });
          if (session === current) stop();
        });
      },
      (error) => {
        emit({ type: "error", message: `Voice Mode couldn't connect: ${String(error)}` });
        if (session === current) stop();
      },
    );
  };

  const stop = () => {
    const current = session;
    if (!current) return;
    session = null;
    current.closed = true;
    sendHelper({ type: "stop-capture" });
    if (current.socket) {
      try {
        if (current.open) current.socket.send(JSON.stringify({ type: "stop" }));
        current.socket.close();
      } catch {}
    }
    status("idle");
  };

  const cancel = () => sendServer({ type: "cancel" });
  const cancelLaunch = () => sendServer({ type: "cancel-launch" });
  const pttEnd = () => {
    sendServer({ type: "ptt-end", at: performance.timeOrigin + performance.now() });
  };

  // Callers create the bridge on macOS only, where the helper exists.
  spawnHelper();

  return {
    ready,
    start,
    stop,
    cancel,
    cancelLaunch,
    pttEnd,
    overlayShown(at) {
      if (lastHotkeyAt !== null) emit({ type: "overlay", hotkeyToOverlayMs: at - lastHotkeyAt });
      lastHotkeyAt = null;
    },
    setHotkey(next) {
      hotkey = next;
      sendHelper({
        type: "config",
        hotkey,
        prebufferMs,
        silentOutput: options.silentOutput === true,
      });
    },
    dispose() {
      disposed = true;
      stop();
      sendHelper({ type: "quit" });
      setTimeout(() => helper?.kill(), 500);
    },
  };
}
