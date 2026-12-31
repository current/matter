import { VoiceLeases, VoiceOutbound } from "./voiceTransport.ts";
import { VoiceWork } from "./voiceWork.ts";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import {
  MatterGlobalVoiceStart,
  MatterGlobalVoiceActionResult,
} from "@t3tools/contracts/matterGlobalVoice";
import { matterVoiceActionId } from "@t3tools/contracts/matterVoice";
import { MatterVoiceStart, MatterVoiceCommand } from "@t3tools/contracts/matterVoiceSession";
import * as Schema from "effect/Schema";
import * as NodeHttpServerRequest from "@effect/platform-node/NodeHttpServerRequest";
import * as Effect from "effect/Effect";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Queue from "effect/Queue";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerRespondable from "effect/http/HttpServerRespondable";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Socket from "effect/socket/Socket";

import {
  type VoiceRuntimeClientMessage,
  type VoiceRuntimeServerMessage,
} from "../../../../../matter/voice-assistant/runtimeProtocol.ts";
import * as SessionStore from "../../auth/SessionStore.ts";
import { authenticateMediaRequest } from "../../auth/http.ts";
import type * as VoiceAssistantService from "../../voiceAssistant/VoiceAssistantService.ts";
import type * as VoiceTtsService from "../../voiceAssistant/VoiceTtsService.ts";
import { checkVoiceLlmRoutes, VOICE_LLM_ROUTES, type VoiceLlmKeys } from "./voiceLlm.ts";
import { VoiceRuntimeSession, type VoiceBotPersona } from "./VoiceRuntimeSession.ts";
import {
  voiceThreadStatus,
  voiceWorkspaceKeyterms,
  voiceWorkspacePrompt,
} from "./voiceWorkspaceDigest.ts";

const VOICE_RUNTIME_WS_PATH = "/api/mattr/voice-assistant/runtime";
const NOT_CONFIGURED_CLOSE_CODE = 4401;
const MAX_MIC_FRAME_BYTES = 64_000;
const MAX_CONTROL_BYTES = 64_000;

type Tts = Pick<
  VoiceTtsService.VoiceTtsService["Service"],
  | "resolveDeepgramApiKey"
  | "resolveElevenLabsApiKey"
  | "resolveDirectLlmApiKey"
  | "getTtsPreferences"
>;
type Assistant = Pick<VoiceAssistantService.VoiceAssistantService["Service"], "runtime">;

const encodeServerMessage = (message: VoiceRuntimeServerMessage) => JSON.stringify(message);

const isApps = Schema.is(Schema.Array(Schema.String));
const isVoice = Schema.is(MatterVoiceStart);
const decodeCommand = Schema.decodeUnknownSync(MatterVoiceCommand);
const decodeVoice = Schema.decodeUnknownSync(MatterVoiceStart);
const decodeResult = Schema.decodeUnknownSync(MatterGlobalVoiceActionResult);
const decodeStart = Schema.decodeUnknownSync(MatterGlobalVoiceStart);
const decodeApps = Schema.decodeUnknownSync(Schema.Array(Schema.String));
function parseClientMessage(frame: string): VoiceRuntimeClientMessage | null {
  try {
    const parsed = JSON.parse(frame) as {
      readonly type?: unknown;
      voice?: unknown;
      origin?: unknown;
      mode?: unknown;
      apps?: unknown;
    } | null;
    if (
      parsed?.type === "start" &&
      "activeThreadId" in parsed &&
      parsed.activeThreadId !== null &&
      typeof parsed.activeThreadId !== "string"
    )
      return null;
    if (parsed?.type === "global-action-result") return decodeResult(parsed);
    if (
      parsed?.type === "start" &&
      (!isApps(parsed.apps) ||
        (parsed.mode !== "handsfree" && parsed.mode !== "ptt") ||
        (parsed.voice !== undefined && !isVoice(parsed.voice)))
    )
      return null;
    if (
      parsed &&
      ["stop-speech", "cancel-work", "end-call", "mute", "pong"].includes(String(parsed.type))
    )
      return decodeCommand(parsed);
    if (parsed?.type === "start" && parsed.origin !== undefined && parsed.origin !== "thread") {
      const start = decodeStart(parsed);
      const mode = start.inputMode === "hands_free" ? "handsfree" : "ptt";
      if (parsed.mode !== mode) return null;
      return {
        ...start,
        ...(parsed.voice ? { voice: decodeVoice(parsed.voice) } : {}),
        type: "start",
        mode,
        apps: decodeApps(parsed.apps),
      };
    }
    return typeof parsed?.type === "string" ? (parsed as VoiceRuntimeClientMessage) : null;
  } catch {
    return null;
  }
}

/**
 * The Voice Mode runtime socket: Electron main streams mic PCM up and gets reply PCM, turn events
 * and native actions back. One socket is one Voice Mode session.
 */
export function makeVoiceRuntimeRoute(
  tts: Tts,
  assistant: Assistant,
  linked?: import("../../peer/RemoteDelegation.ts").RemoteDelegation["Service"]["requestsWaiting"],
) {
  const leases = new VoiceLeases();
  // Startup check: which model routes can serve. Cached per key set, refreshed every 10 minutes.
  let routeCheck: {
    key: string;
    at: number;
    result: ReturnType<typeof checkVoiceLlmRoutes>;
  } | null = null;
  const checkedRoutes = (keys: VoiceLlmKeys) => {
    const key = `${Boolean(keys.openrouter)}:${Boolean(keys.together)}:${Boolean(keys.groq)}`;
    const now = performance.now();
    if (!routeCheck || routeCheck.key !== key || now - routeCheck.at > 600_000)
      routeCheck = { key, at: now, result: checkVoiceLlmRoutes(keys) };
    return routeCheck.result;
  };
  // Project names from the last session, so Flux can connect with keyterms without waiting.
  let cachedProjectNames: ReadonlyArray<string> | null = null;

  return HttpRouter.add(
    "GET",
    VOICE_RUNTIME_WS_PATH,
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      if (request.headers.upgrade?.toLowerCase() !== "websocket") {
        return HttpServerResponse.text("Upgrade Required", { status: 426 });
      }
      const random = yield* SecureRandom.SecureRandom;
      const auth = yield* authenticateMediaRequest(AuthOrchestrationOperateScope);
      const sessions = yield* SessionStore.SessionStore;
      const invalidated = sessions
        .awaitInvalidation(auth.sessionId, auth.proofKeyThumbprint)
        .pipe(Effect.ignore);
      const environmentId = yield* assistant.runtime.environmentId ?? Effect.succeed("");

      const [deepgramKey, elevenLabsKey, openrouter, together, groq, preferences] =
        yield* Effect.all(
          [
            tts.resolveDeepgramApiKey(),
            tts.resolveElevenLabsApiKey(),
            assistant.runtime.openRouterKey,
            tts.resolveDirectLlmApiKey("together"),
            tts.resolveDirectLlmApiKey("groq"),
            tts.getTtsPreferences,
          ],
          { concurrency: "unbounded" },
        );
      const llmKeys: VoiceLlmKeys = { openrouter, together, groq };
      const transport = NodeHttpServerRequest.toIncomingMessage(request).socket;
      const client = yield* request.upgrade;

      const missing = [
        deepgramKey ? null : "Deepgram",
        elevenLabsKey ? null : "ElevenLabs",
        openrouter || together || groq ? null : "OpenRouter",
      ].filter(Boolean);
      if (missing.length > 0 || !deepgramKey || !elevenLabsKey) {
        yield* Effect.scoped(
          Effect.gen(function* () {
            yield* client.reader;
            const write = yield* client.writer;
            yield* write.write(
              encodeServerMessage({
                type: "error",
                message: `Voice Mode needs a ${missing.join(", ")} key.`,
                fatal: true,
              }),
            );
            yield* write.write(
              new Socket.CloseEvent(NOT_CONFIGURED_CLOSE_CODE, "voice_not_configured"),
            );
          }),
        ).pipe(Effect.ignoreCause);
        return HttpServerResponse.empty();
      }

      // The check never holds a session: until it answers, every route counts as available.
      const available = new Set<string>(
        VOICE_LLM_ROUTES.flatMap((route) => [
          route.id,
          ...(route.direct ? [`${route.id}:direct`] : []),
        ]),
      );
      const runCheck = Effect.runForkWith(yield* Effect.context<never>());
      void checkedRoutes(llmKeys).then(({ available: checked, problems }) => {
        if (checked.size === 0) return;
        available.clear();
        for (const id of checked) available.add(id);
        if (problems.length > 0)
          runCheck(Effect.logWarning("Voice model route check", { problems }));
      });

      const outgoing = new VoiceOutbound();
      const wake = yield* Queue.sliding<void>(1);
      let lease: ReturnType<typeof leases.open> = null;
      let ended = false;
      let lastActivity = performance.now();
      let lastPong = lastActivity;
      let warned = false;
      let ready = false;
      const send = (message: VoiceRuntimeServerMessage) => {
        if (ended) return;
        if (message.type === "transcript" && message.text) {
          lastActivity = performance.now();
          warned = false;
          if (lease) lease.lastActivity = lastActivity;
        }
        if (lease && message.type === "turn" && message.turnId > lease.turnId) {
          lease.turnId = message.turnId;
          lease.key = { ...lease.key, playedSamples: 0 };
        }
        if (outgoing.length >= 1024) {
          transport.destroy();
          return;
        }
        outgoing.control(message);
        Queue.offerUnsafe(wake, undefined);
      };
      const runFork = Effect.runForkWith(yield* Effect.context<never>());

      yield* Effect.scoped(
        Effect.gen(function* () {
          const reader = yield* client.reader;
          const write = yield* client.writer;
          let session: VoiceRuntimeSession | null = null;
          let sessionWork: VoiceWork | null = null;
          const earlyAudio: Uint8Array[] = [];
          let earlyBytes = 0;
          let lastRelease = 0;
          const work = assistant.runtime.work;
          const read = (
            event: import("@t3tools/contracts/matterVoiceSession").MatterVoiceWork,
            cancel = false,
          ) =>
            work
              ? new Promise<import("./voiceWork.ts").WorkSnapshot | null>((resolve) =>
                  runFork(work(event, cancel).pipe(Effect.timeout("4 seconds"))).addObserver(
                    (exit) => resolve(exit._tag === "Success" ? exit.value : null),
                  ),
                )
              : Promise.resolve(null);

          const resolveBotPersona = (
            start: Extract<VoiceRuntimeClientMessage, { type: "start" }>,
          ): Effect.Effect<VoiceBotPersona | null> => {
            const botId =
              start.voice?.expectedBotId ??
              (start.origin === "global" && start.target.kind === "primary_bot"
                ? start.target.expectedBotId
                : null);
            if (!botId || !assistant.runtime.botPersona) return Effect.succeed(null);
            return assistant.runtime.botPersona(botId).pipe(
              Effect.timeout("1 second"),
              Effect.orElseSucceed(() => null),
            );
          };

          const startSession = (
            start: Extract<VoiceRuntimeClientMessage, { type: "start" }>,
            botPersona: VoiceBotPersona | null,
          ) => {
            const voice = start.voice;
            if (voice) {
              if (
                !environmentId ||
                earlyAudio.length ||
                (voice.language && !/^en(?:-|$)/i.test(voice.language))
              )
                return false;
              const scope = JSON.stringify([
                auth.scopes.toSorted(),
                start.origin ?? "thread",
                start.activeThreadId ?? null,
                start.mode,
                voice.expectedBotId ?? null,
                botPersona?.voice ?? null,
                start.origin === "global" ? [start.sessionId, start.target] : null,
              ]);
              lease = leases.open(
                environmentId,
                auth.sessionId,
                scope,
                performance.now(),
                voice.resume,
                start.origin === "global" ? start.sessionId : undefined,
              );
              if (!lease) return false;
              lastActivity = lease.lastActivity;
              lastRelease = lease.key.micSeq;
            }
            const activeWork = lease ? lease.work : new VoiceWork();
            sessionWork = activeWork;
            const localSessionId =
              lease?.key.sessionId ??
              (start.origin === "global" ? start.sessionId : `voice-${auth.sessionId}`);
            const projectNames = [
              ...(botPersona?.name ? [botPersona.name] : []),
              ...(start.activeThreadId == null ? (cachedProjectNames ?? []) : []),
            ];
            const workspace = () =>
              new Promise<{ prompt: string; projectNames: ReadonlyArray<string> }>(
                (resolve, reject) =>
                  runFork(
                    assistant.runtime.workspace(start.activeThreadId ?? null).pipe(
                      Effect.timeout("1500 millis"),
                      Effect.tap((context) =>
                        Effect.sync(() => {
                          if (start.activeThreadId == null)
                            cachedProjectNames = voiceWorkspaceKeyterms(context);
                          latestContext = context;
                        }),
                      ),
                    ),
                  ).addObserver((exit) =>
                    exit._tag === "Success"
                      ? resolve({
                          prompt: voiceWorkspacePrompt(exit.value),
                          projectNames: voiceWorkspaceKeyterms(exit.value),
                        })
                      : reject(new Error("workspace read failed")),
                  ),
              );
            let latestContext: Parameters<typeof voiceThreadStatus>[0] | null = null;
            const runPromise = <A, E>(effect: Effect.Effect<A, E>) =>
              new Promise<A>((resolve, reject) =>
                runFork(effect).addObserver((exit) =>
                  exit._tag === "Success"
                    ? resolve(exit.value)
                    : reject(new Error("voice runtime call failed")),
                ),
              );
            const configuredVoiceId =
              botPersona?.voice?.trim() ||
              preferences.customVoiceId?.trim() ||
              preferences.elevenlabsVoice;
            session = new VoiceRuntimeSession(
              {
                deepgramKey,
                elevenLabsKey,
                voiceId: configuredVoiceId,
                botPersona,
                llmKeys,
                availableRoutes: available,
                extraKeyterms: projectNames,
                workspace,
                threadStatus: async (query) => {
                  let context: Parameters<typeof voiceThreadStatus>[0];
                  try {
                    context = await runPromise(
                      assistant.runtime
                        .workspace(start.activeThreadId ?? null)
                        .pipe(Effect.timeout("1500 millis")),
                    );
                    latestContext = context;
                  } catch (error) {
                    if (start.activeThreadId == null && latestContext !== null) {
                      context = latestContext;
                    } else {
                      throw error;
                    }
                  }
                  return voiceThreadStatus(context, query);
                },
                delegationTarget: (requestedDriver) =>
                  runPromise(
                    assistant.runtime.delegationTarget(
                      requestedDriver,
                      start.activeThreadId ?? null,
                    ),
                  ),
                launchThread: (input) =>
                  runPromise(
                    assistant.runtime.launchThread({
                      ...input,
                      activeThreadId: start.activeThreadId ?? null,
                    }),
                  ),
                ...(assistant.runtime.checkEmail
                  ? {
                      checkEmail: (input) => runPromise(assistant.runtime.checkEmail!(input)),
                    }
                  : {}),
                ...(assistant.runtime.checkCalendar
                  ? {
                      checkCalendar: (input) => runPromise(assistant.runtime.checkCalendar!(input)),
                    }
                  : {}),
                ...(assistant.runtime.webSearch
                  ? {
                      webSearch: (input) => runPromise(assistant.runtime.webSearch!(input)),
                    }
                  : {}),
                runInBackground: async (input) => {
                  const taskId = await runPromise(random.uuidV4());
                  const resolvedTarget =
                    input.target ??
                    (input.project || input.driver
                      ? "new_thread"
                      : start.activeThreadId
                        ? "current_thread"
                        : "bot");

                  if (
                    resolvedTarget === "current_thread" &&
                    start.activeThreadId &&
                    assistant.runtime.scopedAction &&
                    linked &&
                    environmentId
                  ) {
                    const result = await runPromise(
                      assistant.runtime
                        .scopedAction({
                          botId: voice?.expectedBotId ?? null,
                          queue: activeWork.dependsOn(start.activeThreadId),
                          ...(botPersona?.name ? { botName: botPersona.name } : {}),
                        })(
                          {
                            type: "global-action",
                            operation: "send_to_thread",
                            phase: "execute",
                            target: { kind: "general" },
                            sessionId: localSessionId,
                            turnId: input.turnId,
                            actionId: taskId,
                            deadlineMs: Math.floor(
                              performance.timeOrigin + performance.now() + 5000,
                            ),
                            destination: {
                              threadId: start.activeThreadId,
                              environmentId,
                              displayName: botPersona?.name || "Selected chat",
                            },
                            text: input.task,
                          },
                          linked,
                        )
                        .pipe(Effect.timeout("6 seconds")),
                    );
                    const receipt = result.receipt;
                    if (result.outcome === "ok" && receipt?.runId) {
                      const queued = receipt.delivery === "queued";
                      return {
                        ok: true,
                        taskId,
                        threadId: receipt.threadId,
                        runId: receipt.runId,
                        queued,
                        spoken: queued
                          ? "Queued that up. I'll let you know as soon as it's done."
                          : "On it. I'll run that in the background and let you know when it's done.",
                      };
                    }
                    return {
                      ok: false,
                      spoken:
                        result.outcome === "failed"
                          ? result.summary
                          : "I couldn't send that to this chat. Check chat.",
                    };
                  }

                  if (resolvedTarget === "bot" && assistant.runtime.dispatchBot) {
                    const botResult = await runPromise(
                      assistant.runtime.dispatchBot({
                        task: input.task,
                        preferredBot: input.preferredBot ?? null,
                        ...(linked ? { linkedRequests: linked } : {}),
                      }),
                    );
                    if (botResult.ok) {
                      return {
                        ok: true,
                        taskId,
                        ...(botResult.threadId ? { threadId: botResult.threadId } : {}),
                        ...(botResult.runId ? { runId: botResult.runId } : {}),
                        ...(botResult.queued !== undefined ? { queued: botResult.queued } : {}),
                        spoken: botResult.spoken,
                      };
                    }
                    if (!botResult.fallbackToNewThread) {
                      return { ok: false, spoken: botResult.spoken };
                    }
                  }

                  const launched = await runPromise(
                    assistant.runtime.launchThread({
                      task: input.task,
                      project: input.project ?? null,
                      requestedDriver: input.driver ?? null,
                      activeThreadId: start.activeThreadId ?? null,
                    }),
                  );
                  if (!launched.ok) {
                    return { ok: false, spoken: launched.spoken };
                  }
                  return {
                    ok: true,
                    taskId,
                    ...(launched.threadId ? { threadId: launched.threadId } : {}),
                    ...(launched.runId ? { runId: launched.runId } : {}),
                    spoken: input.project
                      ? `On it. I started a background thread in ${input.project} and I'll let you know when it finishes.`
                      : "On it. I started a background thread and I'll let you know when it finishes.",
                  };
                },
                steer: async (turnId, text, queue) => {
                  const action = assistant.runtime.scopedAction;
                  if (!lease || !linked || !action || !start.activeThreadId)
                    return { sent: false, spoken: "This chat can't take spoken messages here." };
                  const taskId = await runPromise(random.uuidV4());
                  const result = await runPromise(
                    action({
                      botId: voice?.expectedBotId ?? null,
                      queue,
                      ...(botPersona?.name ? { botName: botPersona.name } : {}),
                      source: voice?.routeClass.startsWith("mac") ? "web" : "mobile",
                    })(
                      {
                        type: "global-action",
                        operation: "send_to_thread",
                        phase: "execute",
                        target: { kind: "general" },
                        sessionId: lease.key.sessionId,
                        turnId,
                        actionId: matterVoiceActionId(taskId, turnId),
                        deadlineMs: Math.floor(performance.timeOrigin + performance.now() + 5000),
                        destination: {
                          threadId: start.activeThreadId,
                          environmentId,
                          displayName: botPersona?.name || "Selected chat",
                        },
                        text,
                      },
                      linked,
                    ).pipe(Effect.timeout("6 seconds")),
                  );
                  const receipt = result.receipt;
                  if (result.outcome === "failed") return { sent: false, spoken: result.summary };
                  if (result.outcome !== "ok" || !receipt?.runId)
                    return { sent: null, spoken: "I couldn't verify delivery. Check the chat." };
                  lease.work.track(
                    {
                      taskId,
                      turnId,
                      environmentId,
                      threadId: receipt.threadId,
                      runId: receipt.runId,
                    },
                    performance.timeOrigin + performance.now(),
                    receipt.delivery === "queued",
                    receipt.messageId ?? "",
                  );
                  return {
                    sent: true,
                    spoken: receipt.delivery === "queued" ? "Queued." : "On it.",
                  };
                },
                ...(assistant.runtime.sendToNamed && linked
                  ? {
                      sendElsewhere: async (turnId, to) => {
                        const taskId = await runPromise(random.uuidV4());
                        const result = await runPromise(
                          assistant.runtime.sendToNamed!(
                            {
                              ...to,
                              activeThreadId: start.activeThreadId ?? null,
                              sessionId: localSessionId,
                              turnId,
                              actionId: taskId,
                            },
                            linked,
                          ).pipe(Effect.timeout("6 seconds")),
                        );
                        if (result?.sent && result.threadId && result.runId)
                          activeWork.track(
                            {
                              taskId,
                              turnId,
                              environmentId: environmentId || "local",
                              threadId: result.threadId,
                              runId: result.runId,
                            },
                            performance.timeOrigin + performance.now(),
                            result.queued === true,
                          );
                        return result;
                      },
                    }
                  : {}),
                work: activeWork,
                ...(environmentId ? { environmentId } : {}),
                ...(lease
                  ? {
                      initialTurnId: lease.turnId,
                      history: lease.history,
                    }
                  : {}),
                send: (message) => {
                  if (message.type === "ready" && lease && voice) {
                    ready = true;
                    lastPong = performance.now();
                    send({
                      ...message,
                      voice: {
                        ...lease.key,
                        version: 2,
                        captureReady: voice.captureReady,
                        recognitionReady: true,
                        playbackReady: true,
                        muted: lease.muted,
                        language: "en",
                        mode: voice.processingActive && voice.bargeIn ? voice.mode : "takeTurns",
                      },
                    });
                    lease.unsubscribe = lease.work.attach(send);
                  } else send(message);
                },
                sendAudio: (turnId, pcm) => {
                  if (ended) return;
                  if (!outgoing.audio(turnId, pcm)) session?.overflow(turnId);
                  else Queue.offerUnsafe(wake, undefined);
                },
                log: (message, data) => runFork(Effect.logInfo(message, data ?? {})),
              },
              start,
            );
            if (lease?.muted) session.setMuted(true);
            for (const pcm of earlyAudio.splice(0)) session.onMicAudio(pcm);
            return true;
          };

          const pumpOut = Effect.gen(function* () {
            while (true) {
              const frame = outgoing.take();
              if (!frame) {
                yield* Queue.take(wake);
                continue;
              }
              if (frame instanceof Uint8Array) {
                yield* write.write(frame).pipe(Effect.timeout("5 seconds"));
                continue;
              }
              if (lease) lease.key = { ...lease.key, eventSeq: lease.key.eventSeq + 1 };
              const event = lease
                ? {
                    ...frame,
                    ...(frame.type === "ready" && frame.voice
                      ? { voice: { ...frame.voice, ...lease.key } }
                      : {}),
                    epoch: lease.key.epoch,
                    eventSeq: lease.key.eventSeq,
                    ...("turnId" in frame ? { generationId: frame.turnId } : {}),
                  }
                : frame;
              yield* write.write(encodeServerMessage(event)).pipe(Effect.timeout("5 seconds"));
              if (frame.type === "error" && frame.fatal) return;
            }
          });

          const pumpIn = Effect.gen(function* () {
            while (true) {
              const frames = yield* reader.pull;
              for (const frame of frames) {
                if (frame instanceof Uint8Array) {
                  if (frame.byteLength === 0 || frame.byteLength > MAX_MIC_FRAME_BYTES) continue;
                  if (lease) {
                    if (lease.muted) continue;
                    if (frame.length <= 4 || frame.length % 2) return;
                    const micSeq = new DataView(frame.buffer, frame.byteOffset).getUint32(0, true);
                    if (micSeq <= lease.key.micSeq) continue;
                    if (micSeq !== lease.key.micSeq + 1) return;
                    lease.key = { ...lease.key, micSeq };
                    session?.onMicAudio(frame.subarray(4));
                    if (micSeq % 10 === 0) send({ type: "mic-ack", micSeq });
                  } else if (session) session.onMicAudio(frame);
                  else if ((earlyBytes += frame.length) <= 160000 && earlyAudio.length < 250)
                    earlyAudio.push(frame);
                  else return;
                  continue;
                }
                if (typeof frame !== "string" || frame.length > MAX_CONTROL_BYTES) continue;
                const message = parseClientMessage(frame);
                if (message === null) continue;
                if (message.type === "start") {
                  const botPersona = session ? null : yield* resolveBotPersona(message);
                  if (session || !startSession(message, botPersona)) {
                    yield* write.write(
                      encodeServerMessage({
                        type: "error",
                        fatal: true,
                        message:
                          "Voice Mode couldn't pick this session up again. End it and start a new one.",
                      }),
                    );
                    return;
                  }
                } else if (message.type === "stop" || message.type === "end-call") {
                  ended = true;
                  return;
                } else {
                  if (lease) {
                    if (message.type === "pong") {
                      lastPong = performance.now();
                      continue;
                    }
                    if (message.type === "mute") {
                      lease.muted = message.muted;
                      session?.setMuted(message.muted);
                      continue;
                    }
                    if (message.type === "cancel-work") {
                      void lease.work
                        .cancel(
                          message.taskId,
                          performance.timeOrigin + performance.now(),
                          (event) => read(event, true),
                        )
                        .then((ok) => {
                          if (!ok)
                            send({
                              type: "error",
                              fatal: false,
                              message: "I couldn't confirm cancellation. Check chat.",
                            });
                        });
                      continue;
                    }
                    if (message.type === "ptt-end") {
                      if (
                        lease.muted ||
                        message.throughMicSeq !== lease.key.micSeq ||
                        lastRelease >= lease.key.micSeq
                      )
                        continue;
                      lastRelease = lease.key.micSeq;
                      send({ type: "mic-ack", micSeq: lastRelease });
                    }
                    if (
                      message.type === "playback" &&
                      message.turnId === lease.turnId &&
                      message.playedSamples !== undefined &&
                      Number.isSafeInteger(message.playedSamples) &&
                      message.playedSamples >= 0
                    )
                      lease.key = { ...lease.key, playedSamples: message.playedSamples };
                  }
                  session?.onClientMessage(message);
                }
              }
            }
          });

          const watchdog = Effect.gen(function* () {
            let heartbeat = performance.now();
            let checked = heartbeat;
            while (true) {
              yield* Effect.sleep("1 second");
              const now = performance.now();
              // The idle clock stands still while the chat's own run still owes its reply.
              if (sessionWork?.owesReply()) {
                lastActivity += now - checked;
                if (lease) lease.lastActivity = lastActivity;
              }
              checked = now;
              if (now - lastActivity >= 600000) {
                ended = true;
                send({
                  type: "error",
                  fatal: true,
                  code: "idle",
                  message: "Voice Mode ended after 10 minutes without talking.",
                });
                // Writing it ends the session; a stuck socket ends here.
                yield* Effect.sleep("5 seconds");
                return;
              }
              if (!session && now - lastActivity > 10000) return;
              if (lease && ready) {
                if (now - lastPong >= 15000) return;
                if (now - heartbeat >= 5000) {
                  heartbeat = now;
                  send({ type: "ping", micSeq: lease.key.micSeq });
                }
                if (now - lastActivity >= 570000 && !warned) {
                  warned = true;
                  send({ type: "idle-warning", micSeq: lease.key.micSeq });
                }
              }
              if (sessionWork && session) {
                void sessionWork
                  .refresh(performance.timeOrigin + now, read)
                  .then(() => session?.tick());
              }
            }
          });
          yield* Effect.raceFirst(
            Effect.raceFirst(pumpIn, pumpOut),
            Effect.raceFirst(
              watchdog,
              invalidated.pipe(
                Effect.tap(() =>
                  Effect.sync(() => {
                    ended = true;
                  }),
                ),
              ),
            ),
          ).pipe(
            Effect.ensuring(
              Effect.sync(() => {
                if (lease && ready && !ended) leases.detach(lease, performance.now());
                else if (lease) leases.finish(lease);
                ended = true;
                session?.close();
              }),
            ),
          );
          yield* write
            .write(new Socket.CloseEvent(1000, "voice_runtime_closed"))
            .pipe(Effect.ignore);
        }),
      ).pipe(
        Effect.onInterrupt(() => Effect.sync(() => transport.destroy())),
        Effect.ignoreCause,
      );
      return HttpServerResponse.empty();
    }).pipe(
      Effect.catchTags({
        EnvironmentAuthInvalidError: HttpServerRespondable.toResponse,
        EnvironmentInternalError: HttpServerRespondable.toResponse,
        EnvironmentScopeRequiredError: HttpServerRespondable.toResponse,
      }),
    ),
  );
}
