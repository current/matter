// oxlint-disable effecttsgo/global-timers, effecttsgo/node-builtin-import -- A plain Node module shared by Electron main and the bench harness; it has no Effect runtime.

// Joins the native `matter-voice` helper (mic, playback, hotkey, Mac actions) to the server's Voice
// Mode runtime socket. Plain Node: Electron main runs it, and so does the bench harness.

import * as NodeChildProcess from "node:child_process";

import {
  decodeMatterGlobalVoiceFrame,
  type MatterGlobalVoiceActionRequest,
  type MatterGlobalVoiceActionResult,
  type MatterGlobalVoiceActionCancel,
  type MatterGlobalVoiceProgress,
  type MatterGlobalVoiceStart,
} from "../../packages/contracts/src/matterGlobalVoice.ts";
import {
  createVoiceFrameReader,
  encodeVoiceMicFrame,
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

import type {
  MatterVoiceResume,
  MatterVoiceStart,
} from "../../packages/contracts/src/matterVoiceSession.ts";

export type {
  VoiceBridgeEvent,
  VoiceBridgeStatus,
  VoiceBridgeTurnLatency,
} from "./runtimeProtocol.ts";

export type GlobalBridgeEvent =
  | VoiceBridgeEvent
  | MatterGlobalVoiceActionRequest
  | MatterGlobalVoiceActionCancel
  | MatterGlobalVoiceProgress
  | { readonly type: "escape-support"; readonly supported: boolean }
  | { readonly type: "held"; readonly held: boolean };
interface VoiceHelperProcess {
  readonly stdout: { on(event: "data", listener: (chunk: Uint8Array) => void): void };
  readonly stderr: { on(event: "data", listener: (chunk: Buffer) => void): void };
  readonly stdin: {
    readonly writable: boolean;
    write(frame: Uint8Array): void;
    on(event: "error", listener: () => void): void;
  };
  on(event: "error", listener: () => void): void;
  on(event: "close", listener: (code: number | null, signal: string | null) => void): void;
  kill(): void;
}

export interface VoiceRuntimeBridgeOptions {
  readonly launchHelper?: (path: string) => VoiceHelperProcess;
  readonly onGlobalEvent?: (sessionId: string, event: GlobalBridgeEvent) => void;
  readonly onGesture?: (kind: Extract<VoiceHelperEvent, { type: "hotkey" }>["kind"]) => void;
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
  readonly busy: boolean;
  setMuted(muted: boolean): void;
  hold(phase: "ptt-down" | "ptt-up" | "ptt-cancel"): void;
  result(result: MatterGlobalVoiceActionResult): boolean;
  start(input: {
    readonly endpointPreset?: MatterVoiceStart["endpointPreset"];
    readonly bargeIn?: boolean;
    readonly global?: MatterGlobalVoiceStart;
    readonly mode: "handsfree" | "ptt";
    readonly activeThreadId?: string | null;
    readonly inject?: string;
    /** Push-to-talk started by holding the key: the mic is live from the first frame. */
    readonly held?: boolean;
  }): void;
  stop(): void;
  cancel(): void;
  cancelLaunch(): void;
  cancelWork(taskId: string): void;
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
  const emit = (event: VoiceBridgeEvent) => {
    if (session?.global) options.onGlobalEvent?.(session.global.sessionId, event);
    else options.onEvent(event);
  };
  let hotkey: VoiceHotkeyMode = options.hotkey ?? "right-option";
  // A replay of real reply-audio arrivals stalled no turn at 80 ms (5% of turns at 0 ms).
  const prebufferMs = options.prebufferMs ?? 80;
  // The room still holds a reply's sound after it ends: this long, plus what the devices add.
  let outputLatencyMs = 0;
  let inputLatencyMs = 0;
  let reportsProcessing = false;
  let apps: ReadonlyArray<string> = [];
  let helper: VoiceHelperProcess | null = null;
  let resolveReady: () => void = () => undefined;
  const ready = new Promise<void>((resolve) => (resolveReady = resolve));
  let disposed = false;

  interface Session {
    readonly global: MatterGlobalVoiceStart | undefined;
    muted: boolean;
    acknowledged: boolean;
    resume?: MatterVoiceResume;
    micSeq: number;
    overlap: boolean;
    processing: boolean;
    startWhenReady?: () => void;
    tailUntil: number;
    playing: number;
    watchdog?: ReturnType<typeof setTimeout>;
    retry?: ReturnType<typeof setTimeout>;
    deadline: number;
    revisions: Map<string, number>;
    candidateId?: string;
    turn: number;
    endedTurn: number;
    timeout?: ReturnType<typeof setTimeout>;
    readonly pendingActions: Map<string, MatterGlobalVoiceActionRequest>;
    readonly seenActions: Set<string>;
    readonly mode: "handsfree" | "ptt";
    socket: WebSocket | null;
    open: boolean;
    readonly pendingMic: (Uint8Array | string)[];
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
    if (session?.socket && session.open && session.acknowledged)
      session.socket.send(JSON.stringify(message));
  };
  const status = (value: VoiceBridgeStatus) =>
    emit({
      type: "status",
      status: value,
      mode: value === "idle" ? null : (session?.mode ?? null),
    });

  const restore = (current: Session) => {
    clearTimeout(current.watchdog);
    sendHelper({ type: "unduck" });
  };
  const finishPlayback = (current: Session) => {
    restore(current);
    if (current.playing)
      current.tailUntil = performance.now() + 600 + Math.max(0, outputLatencyMs + inputLatencyMs);
    current.playing = 0;
  };
  const gated = (current: Session) =>
    current.muted ||
    (!current.overlap && (current.playing !== 0 || performance.now() < current.tailUntil));
  const onHelperEvent = (event: VoiceHelperEvent) => {
    switch (event.type) {
      case "hello":
        apps = event.apps;
        reportsProcessing = "reportsProcessing" in event && event.reportsProcessing === true;
        outputLatencyMs = event.outputLatencyMs;
        inputLatencyMs = event.inputLatencyMs;
        log("voice helper ready", {
          version: event.version,
          hotkey: event.hotkey,
          mic: event.micPermission,
        });
        resolveReady();
        return;
      case "escape":
      case "escape-support":
        if (session?.global?.sessionId === event.sessionId) {
          if (event.type === "escape") stop();
          else options.onGlobalEvent?.(event.sessionId, event);
        }
        return;
      case "hotkey":
        if (hotkey === "off") return;
        if (options.onGesture) {
          options.onGesture(event.kind);
          return;
        }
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
        if (session && event.requestedAt >= session.requestedAt) {
          session.processing = "processingActive" in event && event.processingActive === true;
          if (!session.processing && session.overlap) {
            session.overlap = false;
            if (session.acknowledged) {
              const route = {
                type: "session",
                micReadyMs: session.micReadyMs,
                connectMs: session.connectMs,
                model: null,
                voiceMode: "takeTurns",
              } as const;
              emit(route);
            }
          }
          session.micReadyMs = event.firstFrameAt - event.requestedAt;
          emitSession();
          session.startWhenReady?.();
          delete session.startWhenReady;
        }
        return;
      case "vad":
        if (!session || gated(session) || (session.mode === "ptt" && !session.held)) return;
        if (event.state === "speech") sendServer({ type: "speech-start", at: event.at });
        if (session && event.state === "silence") {
          session.speechEnds.push(event.at);
          if (session.speechEnds.length > 16) session.speechEnds.shift();
        }
        return;
      case "barge-in":
        if (!session || gated(session) || (session.mode === "ptt" && !session.held)) {
          sendHelper({ type: "unduck" });
          return;
        }
        clearTimeout(session.watchdog);
        const candidate = session;
        candidate.candidateId = String(event.at);
        candidate.watchdog = setTimeout(() => {
          if (session === candidate) restore(candidate);
        }, 1500);
        sendServer({
          type: "barge-in",
          candidateId: String(event.at),
          generationId: session.playing,
          at: event.at,
          playedMs: event.playedMs,
        });
        return;
      case "playback": {
        if (!session || event.turnId <= session.turnBase) return;
        const turnId = event.turnId - session.turnBase;
        if (
          session.global &&
          (session.muted || turnId !== session.turn || turnId <= session.endedTurn)
        )
          return;
        if ((event.event === "drained" || event.event === "flushed") && session.playing === turnId)
          finishPlayback(session);
        if (event.event === "started" && event.audibleAt !== undefined) {
          session.audibleAt.set(turnId, event.audibleAt);
          // Measured again whenever the output changes, as when AirPods connect.
          outputLatencyMs = event.audibleAt - event.at;
        }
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
            generationId: turnId,
            playedSamples: Math.round(event.playedMs * 24),
          });
        if (!session.acknowledged || session.muted || turnId <= session.endedTurn) return;
        if (event.event === "started") status("speaking");
        if (event.event === "drained") status("listening");
        return;
      }
      case "level":
        if (!session || session.muted) return;
        emit(event);
        return;
      case "action-result":
        if (session?.global) return;
        sendServer({ type: "action-result", id: event.id, ok: event.ok, summary: event.summary });
        return;
      case "error":
        if (session) {
          emit({ type: "error", message: event.message });
          stop();
        }
        log("voice helper error", { message: event.message });
        return;
      case "mic-stopped":
        if (event.reason === "error" && session && event.at >= session.requestedAt) {
          emit({ type: "error", message: "Microphone disconnected." });
          stop();
        }
        return;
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
      if (
        gated(session) ||
        payload.length < 8 ||
        new DataView(payload.buffer, payload.byteOffset).getFloat64(0, true) < session.requestedAt
      )
        return;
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
    if (current.open && current.acknowledged)
      current.socket?.send(
        (current.resume
          ? encodeVoiceMicFrame(++current.micSeq, pcm)
          : pcm) as Uint8Array<ArrayBuffer>,
      );
    else if (current.pendingMic.length < MAX_PENDING_MIC_FRAMES) current.pendingMic.push(pcm);
  };

  const spawnHelper = () => {
    const child: VoiceHelperProcess =
      options.launchHelper?.(options.helperPath) ??
      NodeChildProcess.spawn(options.helperPath, [], {
        stdio: ["pipe", "pipe", "pipe"],
      });
    helper = child;
    const reader = createVoiceFrameReader(onHelperFrame);
    child.stdout.on("data", (chunk) => {
      if (helper !== child || disposed) return;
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
    child.stdin.on("error", () => child.kill());
    child.on("error", () => {
      if (session) {
        emit({ type: "error", message: "Voice helper unavailable." });
        stop();
      }
    });
    child.on("close", (code, signal) => {
      log("voice helper exited", { code, signal });
      // One stopped on purpose must not end a session its replacement already serves.
      if (helper !== null && helper !== child) return;
      helper = null;
      if (session) {
        emit({ type: "error", message: "The voice service quit. Retry, or end and start again." });
        stop();
      }
      // A crash restarts the helper once a second at most; an exit we asked for doesn't.
      if (!disposed && (hotkey !== "off" || session !== null)) {
        setTimeout(
          () => !disposed && !helper && (hotkey !== "off" || session !== null) && spawnHelper(),
          1_000,
        );
      }
    });
    sendHelper({
      type: "config",
      hotkey,
      prebufferMs,
      silentOutput: options.silentOutput === true,
    });
  };

  const stopHelper = () => {
    const child = helper;
    if (!child) return;
    helper = null;
    if (child.stdin.writable) child.stdin.write(encodeVoiceJsonFrame({ type: "quit" }));
    setTimeout(() => child.kill(), 500);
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

  const drain = (current: Session) => {
    for (const frame of current.pendingMic.splice(0)) {
      if (typeof frame === "string")
        current.socket?.send(
          JSON.stringify({ ...JSON.parse(frame), throughMicSeq: current.micSeq }),
        );
      else sendMic(current, frame);
    }
    status("listening");
  };
  const cancelActions = (current: Session) => {
    for (const request of current.pendingActions.values())
      options.onGlobalEvent?.(request.sessionId, {
        type: "global-action-cancel",
        sessionId: request.sessionId,
        turnId: request.turnId,
        actionId: request.actionId,
      });
    current.pendingActions.clear();
  };
  const onServerMessage = (current: Session, message: VoiceRuntimeServerMessage) => {
    const global = current.global;
    if (global && message.sessionId !== undefined && message.sessionId !== global.sessionId) return;
    if (message.type === "ready") {
      if (current.acknowledged) return;
      const key = message.voice;
      if (
        current.resume &&
        (!key ||
          key.epoch <= current.resume.epoch ||
          key.sessionId !== current.resume.sessionId ||
          key.ownerId !== current.resume.ownerId ||
          key.environmentId !== current.resume.environmentId)
      ) {
        stop();
        return;
      }
      if (key) {
        const {
          ownerId,
          environmentId,
          sessionId,
          epoch,
          resumeHandle,
          micSeq,
          eventSeq,
          playedSamples,
        } = key;
        current.resume = {
          ownerId,
          environmentId,
          sessionId,
          epoch,
          resumeHandle,
          micSeq,
          eventSeq,
          playedSamples,
        };
        current.micSeq = key.micSeq;
        current.overlap = current.overlap && key.mode === "live";
        current.deadline = 0;
        if (key.muted !== current.muted)
          current.socket?.send(JSON.stringify({ type: "mute", muted: current.muted }));
      }
      clearTimeout(current.timeout);
      if (!global) {
        current.acknowledged = true;
        drain(current);
      }
    } else if (current.resume && message.type !== "error") {
      if (
        message.epoch !== current.resume.epoch ||
        message.eventSeq === undefined ||
        message.eventSeq <= current.resume.eventSeq
      )
        return;
      current.resume = {
        ...current.resume,
        eventSeq: message.eventSeq,
        ...("micSeq" in message ? { micSeq: message.micSeq } : {}),
      };
    }
    if (message.type === "turn" && message.turnId > current.turn && current.resume)
      current.resume = { ...current.resume, playedSamples: 0 };
    if (!current.acknowledged && message.type !== "ready" && message.type !== "error") return;
    if (message.type === "ping") {
      sendServer({ type: "pong" });
      return;
    }
    if (message.type === "work") {
      const id = JSON.stringify([
        message.environmentId,
        message.threadId,
        message.taskId,
        message.runId,
      ]);
      if ((current.revisions.get(id) ?? -1) >= message.revision) return;
      current.revisions.set(id, message.revision);
      emit(message);
      return;
    }
    if (message.type === "idle-warning") {
      emit({ type: "idle-warning" });
      return;
    }
    if (message.type === "flush" || (message.type === "turn" && message.state === "cancelled")) {
      if (current.playing === message.turnId) finishPlayback(current);
      if (!global) current.endedTurn = Math.max(current.endedTurn, message.turnId);
    }
    if (global) {
      if (message.type === "ready") {
        if (current.acknowledged) return;
        if (
          message.capabilities?.globalVoiceVersion !== 1 ||
          message.capabilities.sessionId !== global.sessionId
        ) {
          emit({ type: "error", message: "Update the local server to use Global Voice Mode." });
          stop();
          return;
        }
        clearTimeout(current.timeout);
        current.acknowledged = true;
        drain(current);
      } else if (message.type !== "error" && (!current.acknowledged || current.muted)) return;
      if ("turnId" in message) {
        if (!Number.isSafeInteger(message.turnId) || message.turnId < 1) return;
        if (message.turnId < current.turn || message.turnId <= current.endedTurn) return;
        if (message.turnId > current.turn) {
          cancelActions(current);
          current.turn = message.turnId;
        }
        if (
          message.type === "flush" ||
          (message.type === "turn" && message.state === "cancelled")
        ) {
          current.endedTurn = message.turnId;
          cancelActions(current);
          sendHelper({ type: "flush", turnId: toHelperTurn(current, message.turnId) });
          status("listening");
          return;
        }
      }
    }
    switch (message.type) {
      case "global-action":
      case "global-action-cancel":
      case "global-progress": {
        if (!global || message.sessionId !== global.sessionId) return;
        const frame = decodeMatterGlobalVoiceFrame(message);
        if (frame.type === "global-action") {
          if (
            current.seenActions.has(frame.actionId) ||
            frame.deadlineMs <= performance.timeOrigin + performance.now()
          )
            return;
          current.seenActions.add(frame.actionId);
          current.pendingActions.set(frame.actionId, frame);
        } else if (frame.type === "global-action-cancel")
          current.pendingActions.delete(frame.actionId);
        options.onGlobalEvent?.(global.sessionId, frame);
        return;
      }
      case "ready":
        current.connectMs = message.at - current.requestedAt;
        const details = {
          type: "session",
          micReadyMs: current.micReadyMs,
          connectMs: current.connectMs,
          model: message.model,
          voiceMode: message.voice?.mode,
          epoch: message.voice?.epoch,
        } as const;
        emit(details);
        return;
      case "transcript":
        if (message.kind === "final")
          log("voice turn heard", { words: message.text.split(/\s+/).length });
        emit({ type: "transcript", text: message.text, final: message.kind === "final" });
        return;
      case "turn":
        if (message.state === "thinking") {
          if (!global) emit({ type: "turn", turnId: message.turnId });
          status("thinking");
        }
        if (message.state === "cancelled") status("listening");
        return;
      case "reply":
        emit({ type: "reply", text: message.text });
        return;
      case "action":
        if (global) return;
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
        if (message.candidateId && message.candidateId !== current.candidateId) return;
        restore(current);
        if (message.outcome === "interrupt") emit({ type: "interrupted" });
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
        if (message.code === "idle") emit({ type: "ended" });
        else
          emit({
            type: "error",
            message: message.message,
            fatal: message.fatal || !!global,
            ...(message.code?.startsWith("unsent:")
              ? { unsentTurn: Number(message.code.slice("unsent:".length)) }
              : {}),
          });
        if (message.fatal || global) stop();
        return;
    }
  };

  const start: VoiceRuntimeBridge["start"] = (input) => {
    if (session || disposed) return;
    const inject = input.inject ?? options.inject;
    const access = inject === undefined ? (options.micAccess?.() ?? true) : true;
    const requestedAt = performance.timeOrigin + performance.now();
    const current: Session = {
      global: input.global,
      acknowledged: false,
      micSeq: 0,
      overlap: input.bargeIn !== false,
      processing: false,
      tailUntil: 0,
      playing: 0,
      deadline: 0,
      revisions: new Map(),
      muted: false,
      turn: 0,
      endedTurn: 0,
      pendingActions: new Map(),
      seenActions: new Set(),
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
    if (!helper && !disposed) spawnHelper();
    status("connecting");
    if (input.global) sendHelper({ type: "escape-session", sessionId: input.global.sessionId });
    const begin = (allowed: boolean) => {
      if (current.closed) return;
      if (!allowed) {
        emit({ type: "mic-permission", permission: "denied" });
        stop();
        return;
      }
      if (!helper) {
        emit({ type: "error", message: "Voice helper unavailable." });
        stop();
        return;
      }
      current.timeout = setTimeout(() => {
        if (session === current) {
          emit({
            type: "error",
            message:
              current.micReadyMs === null && current.startWhenReady
                ? "The microphone isn't responding. Check the input in Sound settings."
                : "The voice server did not respond.",
          });
          stop();
        }
      }, 10000);
      // The mic opens first: words said while the socket connects wait in `pendingMic`.
      current.inject = inject !== undefined;
      const capture = {
        type: "start-capture",
        requestedAt,
        bargeIn: current.overlap,
        ...(inject ? { inject } : {}),
      } as const;
      sendHelper(capture);
      const retry = () => {
        if (session !== current || current.closed) return;
        finishPlayback(current);
        if (!current.resume) {
          emit({ type: "error", message: "The voice connection closed." });
          stop();
          return;
        }
        if (!current.deadline) {
          current.deadline = performance.now() + 30000;
          current.timeout = setTimeout(() => {
            if (session === current) {
              emit({ type: "error", message: "The voice connection closed." });
              stop();
            }
          }, 30000);
        }
        current.open = false;
        current.acknowledged = false;
        current.socket = null;
        current.pendingMic.length = 0;
        current.preroll.length = 0;
        cancelActions(current);
        if (current.turn)
          sendHelper({ type: "flush", turnId: toHelperTurn(current, current.turn) });
        status("connecting");
        emit({ type: "reconnecting", audioGap: true });
        current.retry = setTimeout(connect, 500);
      };
      const connect = () =>
        void options.connect().then(
          (url) => {
            if (current.closed) return;
            const socket = new WebSocket(url);
            socket.binaryType = "arraybuffer";
            current.socket = socket;
            socket.addEventListener("open", () => {
              if (current.closed || socket !== current.socket) return;
              const announce = () => {
                if (current.closed || socket !== current.socket) return;
                current.open = true;
                socket.send(
                  JSON.stringify({
                    type: "start",
                    mode: input.mode,
                    voice: {
                      version: 2,
                      mode: current.overlap && current.processing ? "live" : "takeTurns",
                      bargeIn: input.bargeIn !== false,
                      endpointPreset: input.endpointPreset ?? "balanced",
                      routeClass: current.inject
                        ? "inject"
                        : current.processing
                          ? "mac-voice-processing"
                          : "mac-input",
                      processingActive: current.processing,
                      captureReady: current.micReadyMs !== null,
                      inputFormat: "pcm16_16000",
                      expectedBotId:
                        input.global?.target.kind === "primary_bot"
                          ? input.global.target.expectedBotId
                          : undefined,
                      resume: current.resume,
                    },
                    apps,
                    activeThreadId: input.activeThreadId ?? null,
                    ...input.global,
                  }),
                );
              };
              if (reportsProcessing && current.micReadyMs === null)
                current.startWhenReady = announce;
              else announce();
            });
            socket.addEventListener("message", (message) => {
              if (session !== current || current.closed || socket !== current.socket) return;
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
                if (frame.length < 4) return;
                const turnId = view.getUint32(0, true);
                if (
                  current.global &&
                  (!current.acknowledged ||
                    current.muted ||
                    turnId !== current.turn ||
                    turnId <= current.endedTurn)
                )
                  return;
                if (!current.acknowledged || current.muted || turnId <= current.endedTurn) return;
                current.playing = turnId;
                current.turn = Math.max(current.turn, turnId);
                view.setUint32(0, toHelperTurn(current, turnId), true);
                helper.stdin.write(encodeVoiceFrame(VOICE_FRAME_PLAYBACK, frame));
              }
            });
            socket.addEventListener("close", (event) => {
              log("voice runtime socket closed", { code: event.code, byClient: current.closed });
              if (current.socket === socket) retry();
            });
          },
          (error) => {
            if (session !== current) return;
            if (current.resume) {
              retry();
              return;
            }
            emit({ type: "error", message: `Voice Mode couldn't connect: ${String(error)}` });
            if (session === current) stop();
          },
        );
      connect();
    };
    if (typeof access === "boolean") begin(access);
    else void access.then(begin, () => begin(false));
  };

  const stop = () => {
    const current = session;
    if (!current) return;
    current.closed = true;
    clearTimeout(current.retry);
    finishPlayback(current);
    clearTimeout(current.timeout);
    cancelActions(current);
    if (current.global) sendHelper({ type: "escape-session", sessionId: null });
    if (current.turn) sendHelper({ type: "flush", turnId: toHelperTurn(current, current.turn) });
    sendHelper({ type: "stop-capture" });
    if (current.socket) {
      try {
        if (current.open && current.acknowledged)
          current.socket.send(JSON.stringify({ type: "stop" }));
        current.socket.close();
      } catch {}
    }
    status("idle");
    session = null;
  };

  const cancel = () => {
    if (session?.playing) {
      session.endedTurn = Math.max(session.endedTurn, session.playing);
      sendHelper({ type: "flush", turnId: toHelperTurn(session, session.playing) });
      finishPlayback(session);
      status("listening");
    }
    sendServer({ type: session?.resume ? "stop-speech" : "cancel" });
  };
  const cancelLaunch = () => sendServer({ type: "cancel-launch" });
  const pttEnd = () => {
    const end = { type: "ptt-end", at: performance.timeOrigin + performance.now() } as const;
    if (session && (!session.open || !session.acknowledged))
      session.pendingMic.push(JSON.stringify(end));
    else sendServer({ ...end, throughMicSeq: session?.micSeq ?? 0 });
  };

  // Spawn eagerly only when a global hotkey needs to listen; otherwise start on first session.
  if (hotkey !== "off") spawnHelper();

  return {
    ready,
    get busy() {
      return session !== null;
    },
    hold(phase) {
      if (!session?.global || session.mode !== "ptt" || session.muted) return;
      const down = phase === "ptt-down";
      if (session.held === down) return;
      session.held = down;
      if (down) for (const pcm of session.preroll.splice(0)) sendMic(session, pcm);
      else if (phase === "ptt-up") pttEnd();
      else {
        session.pendingMic.length = 0;
        session.endedTurn = session.turn;
        if (session.turn)
          sendHelper({ type: "flush", turnId: toHelperTurn(session, session.turn) });
        cancelActions(session);
        cancel();
      }
      options.onGlobalEvent?.(session.global.sessionId, { type: "held", held: down });
    },
    setMuted(muted) {
      if (!session || session.muted === muted) return;
      session.muted = muted;
      if (session.resume) sendServer({ type: "mute", muted });
      if (!muted) return;
      session.held = false;
      session.pendingMic.length = 0;
      session.preroll.length = 0;
      session.endedTurn = session.turn;
      finishPlayback(session);
      cancelActions(session);
      if (!session.resume) cancel();
      if (session.turn) sendHelper({ type: "flush", turnId: toHelperTurn(session, session.turn) });
    },
    result(result) {
      const request = session?.pendingActions.get(result.actionId);
      if (
        !session ||
        !request ||
        (result.receipt &&
          (request.phase !== "execute" ||
            (request.destination &&
              (request.destination.environmentId !== result.receipt.environmentId ||
                request.destination.threadId !== result.receipt.threadId)) ||
            (request.environmentId && request.environmentId !== result.receipt.environmentId))) ||
        request.sessionId !== result.sessionId ||
        request.turnId !== result.turnId ||
        request.operation !== result.operation ||
        request.deadlineMs !== result.deadlineMs ||
        result.deadlineMs <= performance.timeOrigin + performance.now()
      )
        return false;
      session.pendingActions.delete(result.actionId);
      sendServer(result);
      return true;
    },
    start,
    stop,
    cancel,
    cancelLaunch,
    cancelWork(taskId) {
      sendServer({ type: "cancel-work", taskId });
    },
    pttEnd,
    overlayShown(at) {
      if (lastHotkeyAt !== null) emit({ type: "overlay", hotkeyToOverlayMs: at - lastHotkeyAt });
      lastHotkeyAt = null;
    },
    setHotkey(next) {
      hotkey = next;
      if (hotkey === "off") {
        if (session) {
          sendHelper({
            type: "config",
            hotkey,
            prebufferMs,
            silentOutput: options.silentOutput === true,
          });
        } else {
          stopHelper();
        }
        return;
      }
      if (!helper && !disposed) {
        spawnHelper();
        return;
      }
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
      stopHelper();
    },
  };
}
