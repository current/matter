import { voiceSpeech } from "../matter/voiceRuntime/voiceSpeech.ts";
import { RemoteDelegation } from "../peer/RemoteDelegation.ts";
import { authenticate, readBody } from "../bots/matterHttp.ts";
import { AuthOrchestrationOperateScope, AuthOrchestrationReadScope } from "@t3tools/contracts/auth";
import type { EnvironmentScopeRequiredError } from "@t3tools/contracts/environmentConnectHttp";
import type {
  EnvironmentAuthInvalidError,
  EnvironmentInternalError,
} from "@t3tools/contracts/environmentHttp";
import { MatterGlobalVoiceActionRequest } from "@t3tools/contracts/matterGlobalVoice";
import {
  MATTER_VOICE_CHAT_PATH,
  MATTER_VOICE_LIBRARY_PATH,
  MATTER_VOICE_VOICES_PATH,
  MatterVoiceChatRequest,
} from "@t3tools/contracts/matterVoice";
import { MATTER_VOICE_ENDPOINTS } from "@t3tools/contracts/matterVoiceSession";
import * as ByteSize from "effect/ByteSize";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as HttpIncomingMessage from "effect/http/HttpIncomingMessage";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerRespondable from "effect/http/HttpServerRespondable";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

import type {
  VoiceAssistantTurnRequest,
  VoiceBriefingRequest,
  VoiceCredentialsStatus,
  VoiceServerTtsPreferences,
  VoiceSpeakRequest,
  VoiceTranscribeResponse,
} from "../../../../matter/voice-assistant/types.ts";
import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import {
  failEnvironmentAuthInvalid,
  failEnvironmentInternal,
  failEnvironmentScopeRequired,
} from "../auth/http.ts";
import * as VoiceAssistantService from "./VoiceAssistantService.ts";
import { makeVoiceAssistantFluxRoute } from "./voiceAssistantFluxWs.ts";
import { makeVoiceRuntimeRoute } from "../matter/voiceRuntime/voiceRuntimeWs.ts";
import { sendVoiceChatMessage } from "../matter/voiceRuntime/voiceChatMessage.ts";
import { isStateFileError, type StateFileError } from "../matter/stateFile.ts";
import {
  decodeVoiceTranscriptMessage,
  isRepeatedVoiceTranscript,
} from "../matter/voiceRuntime/voiceThreadTranscripts.ts";
import { encodeVoiceTurnStream, makeVoiceTurnStream } from "./voiceTurnStream.ts";
import * as VoiceTtsService from "./VoiceTtsService.ts";
import { readVoiceLibraryQuery } from "./voicePicker.ts";

/** One spoken turn, held in memory: about 13 minutes of 16 kHz PCM16. */
const MAX_TRANSCRIBE_BODY_BYTES = 25 * 1024 * 1024;

const NO_STORE_HEADERS = {
  "cache-control": "no-store",
  "x-content-type-options": "nosniff",
} as const;

const VoiceProjectSummarySchema = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  workspaceRoot: Schema.String,
  archived: Schema.optionalKey(Schema.Boolean),
});

const VoiceThreadSummarySchema = Schema.Struct({
  environmentId: Schema.String,
  threadId: Schema.String,
  title: Schema.String,
  projectId: Schema.NullOr(Schema.String),
  projectTitle: Schema.NullOr(Schema.String),
  status: Schema.Literals(["running", "approval", "input", "done", "failed", "limited", "idle"]),
  updatedAt: Schema.String,
  latestUserMessage: Schema.NullOr(Schema.String),
  latestAssistantMessage: Schema.NullOr(Schema.String),
  isActive: Schema.optionalKey(Schema.Boolean),
  parentThreadId: Schema.optionalKey(Schema.NullOr(Schema.String)),
  parentThreadTitle: Schema.optionalKey(Schema.NullOr(Schema.String)),
  relationshipToParent: Schema.optionalKey(Schema.NullOr(Schema.Literal("subagent"))),
  activeChildCount: Schema.optionalKey(Schema.Number),
  childTitles: Schema.optionalKey(Schema.Array(Schema.String)),
  providerInstanceId: Schema.optionalKey(Schema.NullOr(Schema.String)),
  model: Schema.optionalKey(Schema.NullOr(Schema.String)),
  branch: Schema.optionalKey(Schema.NullOr(Schema.String)),
});

const VoiceApprovalSummarySchema = Schema.Struct({
  environmentId: Schema.String,
  threadId: Schema.String,
  threadTitle: Schema.String,
  requestId: Schema.String,
  requestKind: Schema.String,
  title: Schema.String,
  detail: Schema.NullOr(Schema.String),
  reason: Schema.NullOr(Schema.String),
});

const VoiceQuestionOptionSchema = Schema.Struct({
  label: Schema.String,
  description: Schema.optional(Schema.String),
});

const VoiceQuestionSummarySchema = Schema.Struct({
  environmentId: Schema.String,
  threadId: Schema.String,
  threadTitle: Schema.String,
  requestId: Schema.String,
  questions: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      header: Schema.String,
      question: Schema.String,
      isMultiSelect: Schema.optional(Schema.Boolean),
      options: Schema.Array(Schema.String),
      optionDetails: Schema.optional(Schema.Array(VoiceQuestionOptionSchema)),
    }),
  ),
});

const VoiceTurnRequestSchema = Schema.Struct({
  utterance: Schema.String,
  mode: Schema.Literals(["smart", "assistant", "dictation", "voice-mode"]),
  history: Schema.Array(
    Schema.Struct({
      role: Schema.Literals(["user", "assistant"]),
      text: Schema.String,
      toolSummary: Schema.optional(Schema.String),
    }),
  ),
  context: Schema.Struct({
    activeEnvironmentId: Schema.NullOr(Schema.String),
    activeThreadId: Schema.NullOr(Schema.String),
    activeRoute: Schema.NullOr(Schema.String),
    mainWindowFocused: Schema.Boolean,
    composerFocused: Schema.Boolean,
    projects: Schema.Array(VoiceProjectSummarySchema),
    threads: Schema.Array(VoiceThreadSummarySchema),
    pendingApprovals: Schema.Array(VoiceApprovalSummarySchema),
    pendingQuestions: Schema.Array(VoiceQuestionSummarySchema),
  }),
  confirmLaunches: Schema.optional(Schema.Boolean),
  launches: Schema.optional(
    Schema.Array(
      Schema.Struct({
        projectId: Schema.String,
        prompt: Schema.optional(Schema.String),
        title: Schema.optional(Schema.String),
        useWorktree: Schema.optional(Schema.Boolean),
      }),
    ),
  ),
});

const ElevenLabsVoiceSettingsPatchSchema = Schema.Struct({
  stability: Schema.optional(Schema.Number),
  similarityBoost: Schema.optional(Schema.Number),
  style: Schema.optional(Schema.Number),
  speed: Schema.optional(Schema.Number),
  useSpeakerBoost: Schema.optional(Schema.Boolean),
});

const VoiceSpeakOptionsSchema = Schema.Struct({
  provider: Schema.optional(
    Schema.Literals(["auto", "elevenlabs", "deepgram", "openai", "macos", "browser", "off"]),
  ),
  voice: Schema.optional(Schema.String),
  model: Schema.optional(Schema.String),
  speed: Schema.optional(Schema.Number),
  elevenlabsVoiceSettings: Schema.optional(ElevenLabsVoiceSettingsPatchSchema),
});

/** `/turn` plus how to speak it; `speak: null` streams text only. */
const VoiceTurnStreamRequestSchema = Schema.Struct({
  ...VoiceTurnRequestSchema.fields,
  speak: Schema.optional(Schema.NullOr(VoiceSpeakOptionsSchema)),
});

const VoiceBriefingRequestSchema = Schema.Struct({
  kind: Schema.Literals(["approval", "question", "completed", "failed", "limited"]),
  threadTitle: Schema.String,
  projectTitle: Schema.NullOr(Schema.String),
  detail: Schema.NullOr(Schema.String),
  latestAssistantMessage: Schema.NullOr(Schema.String),
  questionPrompts: Schema.optional(Schema.Array(Schema.String)),
  count: Schema.optional(Schema.Number),
  extraTitles: Schema.optional(Schema.Array(Schema.String)),
});

const VoiceSpeakRequestSchema = Schema.Struct({
  text: Schema.String,
  provider: Schema.optional(
    Schema.Literals(["auto", "elevenlabs", "deepgram", "openai", "macos", "browser", "off"]),
  ),
  voice: Schema.optional(Schema.String),
  model: Schema.optional(Schema.String),
  speed: Schema.optional(Schema.Number),
  elevenlabsVoiceSettings: Schema.optional(ElevenLabsVoiceSettingsPatchSchema),
});

const VoiceCredentialsRequestSchema = Schema.Struct({
  deepgramApiKey: Schema.optional(Schema.String),
  elevenlabsApiKey: Schema.optional(Schema.String),
});

const VoiceConfigRequestSchema = Schema.Struct({
  ttsProvider: Schema.optional(Schema.String),
  elevenlabsModel: Schema.optional(Schema.String),
  elevenlabsVoice: Schema.optional(Schema.String),
  deepgramVoice: Schema.optional(Schema.String),
  customVoiceId: Schema.optional(Schema.String),
  customVoiceName: Schema.optional(Schema.String),
  stability: Schema.optional(Schema.Number),
  similarityBoost: Schema.optional(Schema.Number),
  style: Schema.optional(Schema.Number),
  speed: Schema.optional(Schema.Number),
  useSpeakerBoost: Schema.optional(Schema.Boolean),
});

const decodeTurnRequest = Schema.decodeUnknownEffect(VoiceTurnRequestSchema);
const decodeTurnStreamRequest = Schema.decodeUnknownEffect(VoiceTurnStreamRequestSchema);
const decodeBriefingRequest = Schema.decodeUnknownEffect(VoiceBriefingRequestSchema);
const decodeSpeakRequest = Schema.decodeUnknownEffect(VoiceSpeakRequestSchema);
const decodeCredentialsRequest = Schema.decodeUnknownEffect(VoiceCredentialsRequestSchema);
const decodeConfigRequest = Schema.decodeUnknownEffect(VoiceConfigRequestSchema);

const authenticateOperate = Effect.fnUntraced(function* () {
  const request = yield* HttpServerRequest.HttpServerRequest;
  const serverAuth = yield* EnvironmentAuth.EnvironmentAuth;
  const session = yield* serverAuth.authenticateHttpRequest(request).pipe(
    Effect.catchIf(EnvironmentAuth.isServerAuthCredentialError, (error) =>
      failEnvironmentAuthInvalid(
        EnvironmentAuth.serverAuthCredentialReason(error),
        EnvironmentAuth.serverAuthDpopFailureReason(error),
      ),
    ),
    Effect.catchIf(EnvironmentAuth.isServerAuthInternalError, (error) =>
      failEnvironmentInternal("internal_error", error),
    ),
  );
  if (!session.scopes.includes(AuthOrchestrationOperateScope)) {
    return yield* failEnvironmentScopeRequired(AuthOrchestrationOperateScope);
  }
});

const catchAuthErrors = <A, R>(
  effect: Effect.Effect<
    A,
    EnvironmentAuthInvalidError | EnvironmentInternalError | EnvironmentScopeRequiredError,
    R
  >,
) =>
  effect.pipe(
    Effect.catchTags({
      EnvironmentAuthInvalidError: HttpServerRespondable.toResponse,
      EnvironmentInternalError: HttpServerRespondable.toResponse,
      EnvironmentScopeRequiredError: HttpServerRespondable.toResponse,
    }),
  );

const catchStorageError = <A, E, R>(effect: Effect.Effect<A, E | StateFileError, R>) =>
  effect.pipe(
    Effect.catchIf(isStateFileError, (error) =>
      Effect.succeed(
        HttpServerResponse.jsonUnsafe(
          { error: "storage_failed", message: error.message },
          { status: 500, headers: NO_STORE_HEADERS },
        ),
      ),
    ),
  );

export const layerVoiceAssistantRoutes = Layer.unwrap(
  Effect.gen(function* () {
    const assistant = yield* VoiceAssistantService.VoiceAssistantService;
    const tts = yield* VoiceTtsService.VoiceTtsService;

    const remote = yield* RemoteDelegation;
    const actionRoute = HttpRouter.add(
      "POST",
      "/api/mattr/voice-assistant/thread-action",
      Effect.gen(function* () {
        const session = yield* authenticate(AuthOrchestrationReadScope);
        const request = yield* HttpServerRequest.HttpServerRequest;
        const parsed = yield* readBody(request.json).pipe(
          Effect.flatMap(Schema.decodeUnknownEffect(MatterGlobalVoiceActionRequest)),
          Effect.option,
        );
        if (parsed._tag === "None")
          return HttpServerResponse.jsonUnsafe(
            { error: "invalid_request" },
            { status: 400, headers: NO_STORE_HEADERS },
          );
        const action = parsed.value;
        if (
          action.phase === "execute" &&
          action.operation !== "thread_status" &&
          action.operation !== "list_threads" &&
          !session.scopes.includes(AuthOrchestrationOperateScope)
        )
          return yield* failEnvironmentScopeRequired(AuthOrchestrationOperateScope);
        return HttpServerResponse.jsonUnsafe(
          yield* assistant.threadAction(action, remote.requestsWaiting),
          { headers: NO_STORE_HEADERS },
        );
      }).pipe(catchAuthErrors),
    );
    const chatRoute = HttpRouter.add(
      "POST",
      MATTER_VOICE_CHAT_PATH,
      Effect.gen(function* () {
        yield* authenticateOperate();
        const request = yield* HttpServerRequest.HttpServerRequest;
        const input = yield* readBody(request.json).pipe(
          Effect.flatMap(Schema.decodeUnknownEffect(MatterVoiceChatRequest)),
          Effect.option,
        );
        if (input._tag === "None")
          return HttpServerResponse.jsonUnsafe(
            { error: "invalid_request" },
            { status: 400, headers: NO_STORE_HEADERS },
          );
        return HttpServerResponse.jsonUnsafe(
          yield* sendVoiceChatMessage(
            assistant.runtime,
            assistant.runtime.environmentId ?? Effect.succeed(""),
            input.value,
            remote.requestsWaiting,
          ),
          { headers: NO_STORE_HEADERS },
        );
      }).pipe(catchAuthErrors),
    );
    const turnRoute = HttpRouter.add(
      "POST",
      "/api/mattr/voice-assistant/turn",
      Effect.gen(function* () {
        yield* authenticateOperate();
        const request = yield* HttpServerRequest.HttpServerRequest;
        const raw = yield* readBody(request.json).pipe(Effect.option);
        if (raw._tag === "None") {
          return HttpServerResponse.jsonUnsafe(
            { error: "invalid_json" },
            { status: 400, headers: NO_STORE_HEADERS },
          );
        }
        const decoded = yield* decodeTurnRequest(raw.value).pipe(Effect.option);
        if (decoded._tag === "None") {
          return HttpServerResponse.jsonUnsafe(
            { error: "invalid_request" },
            { status: 400, headers: NO_STORE_HEADERS },
          );
        }
        const result = yield* assistant.handleTurn(
          decoded.value satisfies VoiceAssistantTurnRequest,
        );
        return HttpServerResponse.jsonUnsafe(
          { ...result, spokenReply: voiceSpeech(decoded.value.utterance)(result.spokenReply) },
          { headers: NO_STORE_HEADERS },
        );
      }).pipe(catchAuthErrors),
    );

    const turnStreamRoute = HttpRouter.add(
      "POST",
      "/api/mattr/voice-assistant/turn-stream",
      Effect.gen(function* () {
        yield* authenticateOperate();
        const request = yield* HttpServerRequest.HttpServerRequest;
        const raw = yield* readBody(request.json).pipe(Effect.option);
        if (raw._tag === "None") {
          return HttpServerResponse.jsonUnsafe(
            { error: "invalid_json" },
            { status: 400, headers: NO_STORE_HEADERS },
          );
        }
        const decoded = yield* decodeTurnStreamRequest(raw.value).pipe(Effect.option);
        if (decoded._tag === "None") {
          return HttpServerResponse.jsonUnsafe(
            { error: "invalid_request" },
            { status: 400, headers: NO_STORE_HEADERS },
          );
        }
        const { speak, ...turn } = decoded.value;
        const speakOptions =
          speak === null || speak?.provider === "off" || speak?.provider === "browser"
            ? null
            : (speak ?? {});
        return HttpServerResponse.stream(
          encodeVoiceTurnStream(
            makeVoiceTurnStream({
              request: turn satisfies VoiceAssistantTurnRequest,
              assistant,
              tts,
              speak: speakOptions,
            }),
          ),
          { contentType: "application/x-ndjson", headers: NO_STORE_HEADERS },
        );
      }).pipe(catchAuthErrors),
    );

    const briefingRoute = HttpRouter.add(
      "POST",
      "/api/mattr/voice-assistant/briefing",
      Effect.gen(function* () {
        yield* authenticateOperate();
        const request = yield* HttpServerRequest.HttpServerRequest;
        const raw = yield* readBody(request.json).pipe(Effect.option);
        if (raw._tag === "None") {
          return HttpServerResponse.jsonUnsafe(
            { error: "invalid_json" },
            { status: 400, headers: NO_STORE_HEADERS },
          );
        }
        const decoded = yield* decodeBriefingRequest(raw.value).pipe(Effect.option);
        if (decoded._tag === "None") {
          return HttpServerResponse.jsonUnsafe(
            { error: "invalid_request" },
            { status: 400, headers: NO_STORE_HEADERS },
          );
        }
        const result = yield* assistant.generateBriefing(
          decoded.value satisfies VoiceBriefingRequest,
        );
        return HttpServerResponse.jsonUnsafe(result, { headers: NO_STORE_HEADERS });
      }).pipe(catchAuthErrors),
    );

    const speakRoute = HttpRouter.add(
      "POST",
      "/api/mattr/voice-assistant/speak",
      Effect.gen(function* () {
        yield* authenticateOperate();
        const request = yield* HttpServerRequest.HttpServerRequest;
        const raw = yield* readBody(request.json).pipe(Effect.option);
        if (raw._tag === "None") {
          return HttpServerResponse.jsonUnsafe(
            { error: "invalid_json" },
            { status: 400, headers: NO_STORE_HEADERS },
          );
        }
        const decoded = yield* decodeSpeakRequest(raw.value).pipe(Effect.option);
        if (decoded._tag === "None") {
          return HttpServerResponse.jsonUnsafe(
            { error: "invalid_request" },
            { status: 400, headers: NO_STORE_HEADERS },
          );
        }
        return yield* tts.speak(decoded.value satisfies VoiceSpeakRequest).pipe(
          Effect.map((audio) =>
            HttpServerResponse.uint8Array(audio.bytes, {
              contentType: audio.contentType,
              headers: NO_STORE_HEADERS,
            }),
          ),
          Effect.catchTags({
            VoiceTtsUnavailableError: (error) =>
              Effect.succeed(
                HttpServerResponse.jsonUnsafe(
                  {
                    error: error.reason === "empty-text" ? "empty_text" : "tts_unavailable",
                    reason: error.reason,
                    fallback: error.reason === "empty-text" ? "none" : "browser",
                  },
                  { status: error.reason === "empty-text" ? 400 : 501, headers: NO_STORE_HEADERS },
                ),
              ),
            VoiceTtsSynthesisError: (error) =>
              Effect.succeed(
                HttpServerResponse.jsonUnsafe(
                  {
                    error: "tts_synthesis_failed",
                    provider: error.provider,
                    fallback: "browser",
                  },
                  { status: 502, headers: NO_STORE_HEADERS },
                ),
              ),
          }),
        );
      }).pipe(catchAuthErrors),
    );

    const ttsInfoRoute = HttpRouter.add(
      "GET",
      "/api/mattr/voice-assistant/tts-info",
      Effect.gen(function* () {
        yield* authenticateOperate();
        const info = yield* tts.getAvailableTtsInfo;
        return HttpServerResponse.jsonUnsafe(info, { headers: NO_STORE_HEADERS });
      }).pipe(catchAuthErrors),
    );

    const transcribeRoute = HttpRouter.add(
      "POST",
      "/api/mattr/voice-assistant/transcribe",
      Effect.gen(function* () {
        yield* authenticateOperate();
        const request = yield* HttpServerRequest.HttpServerRequest;
        const buf = yield* readBody(request.arrayBuffer).pipe(
          Effect.provideService(
            HttpIncomingMessage.MaxBodySize,
            ByteSize.bytes(MAX_TRANSCRIBE_BODY_BYTES),
          ),
          Effect.option,
        );
        if (buf._tag === "None" || buf.value.byteLength === 0) {
          return HttpServerResponse.jsonUnsafe(
            { error: "invalid_audio" },
            { status: 400, headers: NO_STORE_HEADERS },
          );
        }
        const queryIndex = request.url.indexOf("?");
        const langQuery =
          queryIndex === -1
            ? undefined
            : (new URLSearchParams(request.url.slice(queryIndex + 1)).get("language") ?? undefined);
        return yield* tts.transcribeDeepgram(new Uint8Array(buf.value), langQuery).pipe(
          Effect.map((result) =>
            HttpServerResponse.jsonUnsafe(result satisfies VoiceTranscribeResponse, {
              headers: NO_STORE_HEADERS,
            }),
          ),
          Effect.catchTags({
            VoiceTtsUnavailableError: (error) =>
              Effect.succeed(
                HttpServerResponse.jsonUnsafe(
                  {
                    error: error.reason === "empty-text" ? "invalid_audio" : "stt_unavailable",
                    fallback: "client",
                  },
                  {
                    status: error.reason === "empty-text" ? 400 : 501,
                    headers: NO_STORE_HEADERS,
                  },
                ),
              ),
            VoiceTtsSynthesisError: (error) =>
              Effect.succeed(
                HttpServerResponse.jsonUnsafe(
                  {
                    error: "stt_failed",
                    provider: error.provider,
                    fallback: "client",
                  },
                  { status: 502, headers: NO_STORE_HEADERS },
                ),
              ),
          }),
        );
      }).pipe(catchAuthErrors),
    );

    const credentialsRoute = HttpRouter.add(
      "POST",
      "/api/mattr/voice-assistant/credentials",
      Effect.gen(function* () {
        yield* authenticateOperate();
        const request = yield* HttpServerRequest.HttpServerRequest;
        const raw = yield* readBody(request.json).pipe(Effect.option);
        if (raw._tag === "None") {
          return HttpServerResponse.jsonUnsafe(
            { error: "invalid_json" },
            { status: 400, headers: NO_STORE_HEADERS },
          );
        }
        const decoded = yield* decodeCredentialsRequest(raw.value).pipe(Effect.option);
        if (decoded._tag === "None") {
          return HttpServerResponse.jsonUnsafe(
            { error: "invalid_request" },
            { status: 400, headers: NO_STORE_HEADERS },
          );
        }
        const status: VoiceCredentialsStatus = yield* tts.saveCredentials(decoded.value);
        return HttpServerResponse.jsonUnsafe(status, { headers: NO_STORE_HEADERS });
      }).pipe(catchStorageError, catchAuthErrors),
    );

    const credentialsStatusRoute = HttpRouter.add(
      "GET",
      "/api/mattr/voice-assistant/credentials",
      Effect.gen(function* () {
        yield* authenticateOperate();
        const status: VoiceCredentialsStatus = yield* tts.getCredentialsStatus;
        return HttpServerResponse.jsonUnsafe(status, { headers: NO_STORE_HEADERS });
      }).pipe(catchAuthErrors),
    );

    const configGetRoute = HttpRouter.add(
      "GET",
      "/api/mattr/voice-assistant/config",
      Effect.gen(function* () {
        yield* authenticateOperate();
        const preferences: VoiceServerTtsPreferences = yield* tts.getTtsPreferences;
        return HttpServerResponse.jsonUnsafe(
          {
            ...preferences,
            voiceSessionVersion: 2,
            endpointPresets: MATTER_VOICE_ENDPOINTS,
            liveLanguages: ["en"],
          },
          { headers: NO_STORE_HEADERS },
        );
      }).pipe(catchAuthErrors),
    );

    const voicesRoute = HttpRouter.add(
      "GET",
      MATTER_VOICE_VOICES_PATH,
      Effect.gen(function* () {
        yield* authenticateOperate();
        const request = yield* HttpServerRequest.HttpServerRequest;
        // A bot's own voice, which the picker names even when the account doesn't list it.
        const include = new URL(request.url, "http://local").searchParams.get("include");
        const voices = yield* tts.listVoices({ include });
        return HttpServerResponse.jsonUnsafe(voices, { headers: NO_STORE_HEADERS });
      }).pipe(catchAuthErrors),
    );

    const voiceLibraryRoute = HttpRouter.add(
      "GET",
      MATTER_VOICE_LIBRARY_PATH,
      Effect.gen(function* () {
        yield* authenticateOperate();
        const request = yield* HttpServerRequest.HttpServerRequest;
        const query = readVoiceLibraryQuery(new URL(request.url, "http://local").searchParams);
        return yield* tts.searchVoiceLibrary(query).pipe(
          Effect.map((page) => HttpServerResponse.jsonUnsafe(page, { headers: NO_STORE_HEADERS })),
          Effect.catchTags({
            VoiceLibraryRequestError: (error) =>
              Effect.succeed(
                HttpServerResponse.jsonUnsafe(
                  { error: "library_failed", status: error.status },
                  { status: 502, headers: NO_STORE_HEADERS },
                ),
              ),
          }),
        );
      }).pipe(catchAuthErrors),
    );

    const saveConfigHandler = Effect.gen(function* () {
      yield* authenticateOperate();
      const request = yield* HttpServerRequest.HttpServerRequest;
      const raw = yield* readBody(request.json).pipe(Effect.option);
      if (raw._tag === "None") {
        return HttpServerResponse.jsonUnsafe(
          { error: "invalid_json" },
          { status: 400, headers: NO_STORE_HEADERS },
        );
      }
      const decoded = yield* decodeConfigRequest(raw.value).pipe(Effect.option);
      if (decoded._tag === "None") {
        return HttpServerResponse.jsonUnsafe(
          { error: "invalid_request" },
          { status: 400, headers: NO_STORE_HEADERS },
        );
      }
      const preferences: VoiceServerTtsPreferences = yield* tts.saveTtsPreferences(decoded.value);
      return HttpServerResponse.jsonUnsafe(preferences, { headers: NO_STORE_HEADERS });
    }).pipe(catchStorageError, catchAuthErrors);

    const configSaveRoute = HttpRouter.add(
      "POST",
      "/api/mattr/voice-assistant/config",
      saveConfigHandler,
    );

    const configPutRoute = HttpRouter.add(
      "PUT",
      "/api/mattr/voice-assistant/config",
      saveConfigHandler,
    );

    const threadTranscriptQuery = (request: HttpServerRequest.HttpServerRequest) =>
      new URL(request.url, "http://local").searchParams.get("threadId")?.trim() ?? "";

    const transcriptGetRoute = HttpRouter.add(
      "GET",
      "/api/mattr/voice-assistant/thread-transcript",
      Effect.gen(function* () {
        yield* authenticateOperate();
        const threadId = threadTranscriptQuery(yield* HttpServerRequest.HttpServerRequest);
        if (!threadId) {
          return HttpServerResponse.jsonUnsafe(
            { error: "invalid_request" },
            { status: 400, headers: NO_STORE_HEADERS },
          );
        }
        const messages = yield* assistant.transcripts.read(threadId);
        return HttpServerResponse.jsonUnsafe({ messages }, { headers: NO_STORE_HEADERS });
      }).pipe(catchAuthErrors),
    );

    const transcriptPutRoute = HttpRouter.add(
      "POST",
      "/api/mattr/voice-assistant/thread-transcript",
      Effect.gen(function* () {
        yield* authenticateOperate();
        const request = yield* HttpServerRequest.HttpServerRequest;
        const raw = yield* readBody(request.json).pipe(Effect.option);
        const body = raw._tag === "Some" ? (raw.value as Record<string, unknown> | null) : null;
        const threadId = typeof body?.threadId === "string" ? body.threadId.trim() : "";
        const message = decodeVoiceTranscriptMessage(body?.message);
        if (!threadId || threadId.length > 400 || !message) {
          return HttpServerResponse.jsonUnsafe(
            { error: "invalid_request" },
            { status: 400, headers: NO_STORE_HEADERS },
          );
        }
        if (!isRepeatedVoiceTranscript(message))
          yield* assistant.transcripts.upsert(threadId, message);
        return HttpServerResponse.jsonUnsafe({ ok: true }, { headers: NO_STORE_HEADERS });
      }).pipe(catchAuthErrors),
    );

    return Layer.mergeAll(
      actionRoute,
      chatRoute,
      transcriptGetRoute,
      transcriptPutRoute,
      turnRoute,
      turnStreamRoute,
      briefingRoute,
      speakRoute,
      ttsInfoRoute,
      transcribeRoute,
      credentialsRoute,
      credentialsStatusRoute,
      configGetRoute,
      voicesRoute,
      voiceLibraryRoute,
      configSaveRoute,
      configPutRoute,
      makeVoiceAssistantFluxRoute(tts),
      makeVoiceRuntimeRoute(tts, assistant, remote.requestsWaiting),
    );
  }),
);
