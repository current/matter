import { MatterGlobalVoiceStart, MatterGlobalVoiceActionResult } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts";
import * as NodeHttpServerRequest from "@effect/platform-node/NodeHttpServerRequest";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import {
  HttpRouter,
  HttpServerRequest,
  HttpServerRespondable,
  HttpServerResponse,
} from "effect/http";
import * as Socket from "effect/socket/Socket";

import {
  encodeTurnAudio,
  type VoiceRuntimeClientMessage,
  type VoiceRuntimeServerMessage,
} from "../../../../../matter/voice-assistant/runtimeProtocol.ts";
import { authenticateMediaRequest } from "../../auth/http.ts";
import type * as VoiceAssistantService from "../../voiceAssistant/VoiceAssistantService.ts";
import type * as VoiceTtsService from "../../voiceAssistant/VoiceTtsService.ts";
import { checkVoiceLlmRoutes, VOICE_LLM_ROUTES, type VoiceLlmKeys } from "./voiceLlm.ts";
import { VoiceRuntimeSession } from "./VoiceRuntimeSession.ts";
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

type Outgoing = string | Uint8Array;

const encodeServerMessage = (message: VoiceRuntimeServerMessage) => JSON.stringify(message);

const decodeResult = Schema.decodeUnknownSync(MatterGlobalVoiceActionResult);
const decodeStart = Schema.decodeUnknownSync(MatterGlobalVoiceStart);
const decodeApps = Schema.decodeUnknownSync(Schema.Array(Schema.String));
function parseClientMessage(frame: string): VoiceRuntimeClientMessage | null {
  try {
    const parsed = JSON.parse(frame) as {
      readonly type?: unknown;
      origin?: unknown;
      mode?: unknown;
      apps?: unknown;
    } | null;
    if (parsed?.type === "global-action-result") return decodeResult(parsed);
    if (parsed?.type === "start" && parsed.origin !== undefined && parsed.origin !== "thread") {
      const start = decodeStart(parsed);
      const mode = start.inputMode === "hands_free" ? "handsfree" : "ptt";
      if (parsed.mode !== mode) return null;
      return {
        ...start,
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
export function makeVoiceRuntimeRoute(tts: Tts, assistant: Assistant) {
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
      yield* authenticateMediaRequest(AuthOrchestrationOperateScope);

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

      const outgoing = yield* Queue.unbounded<Outgoing>();
      const send = (message: VoiceRuntimeServerMessage) =>
        Queue.offerUnsafe(outgoing, encodeServerMessage(message));
      const runFork = Effect.runForkWith(yield* Effect.context<never>());

      yield* Effect.scoped(
        Effect.gen(function* () {
          const reader = yield* client.reader;
          const write = yield* client.writer;
          let session: VoiceRuntimeSession | null = null;
          const earlyAudio: Uint8Array[] = [];

          const startSession = (start: Extract<VoiceRuntimeClientMessage, { type: "start" }>) => {
            const projectNames = start.activeThreadId == null ? (cachedProjectNames ?? []) : [];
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
            session = new VoiceRuntimeSession(
              {
                deepgramKey,
                elevenLabsKey,
                voiceId: preferences.customVoiceId?.trim() || preferences.elevenlabsVoice,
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
                send,
                sendAudio: (turnId, pcm) =>
                  Queue.offerUnsafe(outgoing, encodeTurnAudio(turnId, pcm)),
                log: (message, data) => runFork(Effect.logInfo(message, data ?? {})),
              },
              start,
            );
            for (const pcm of earlyAudio.splice(0)) session.onMicAudio(pcm);
          };

          const pumpOut = Effect.gen(function* () {
            while (true) {
              const frame = yield* Queue.take(outgoing);
              yield* write.write(frame);
            }
          });

          const pumpIn = Effect.gen(function* () {
            while (true) {
              const frames = yield* reader.pull;
              for (const frame of frames) {
                if (frame instanceof Uint8Array) {
                  if (frame.byteLength === 0 || frame.byteLength > MAX_MIC_FRAME_BYTES) continue;
                  if (session) session.onMicAudio(frame);
                  else if (earlyAudio.length < 250) earlyAudio.push(frame);
                  continue;
                }
                if (typeof frame !== "string" || frame.length > MAX_CONTROL_BYTES) continue;
                const message = parseClientMessage(frame);
                if (message === null) continue;
                if (message.type === "start") {
                  if (!session) startSession(message);
                } else if (message.type === "stop") {
                  return;
                } else {
                  session?.onClientMessage(message);
                }
              }
            }
          });

          yield* Effect.raceFirst(pumpIn, pumpOut).pipe(
            Effect.ensuring(Effect.sync(() => session?.close())),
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
