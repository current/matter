import * as SecretResolver from "@t3tools/secret-provider-core/server/SecretResolver";
import { writeFileStringAtomically } from "@t3tools/shared/atomicWrite";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Clock from "effect/Clock";
import * as Config from "effect/Config";
import type {
  MatterVoiceLibraryPage,
  MatterVoiceLibraryQuery,
  MatterVoiceList,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";

import {
  DEFAULT_ELEVENLABS_MODEL,
  DEFAULT_ELEVENLABS_VOICE,
  DEFAULT_ELEVENLABS_VOICE_SETTINGS,
  DEFAULT_VOICE_SERVER_TTS_PREFERENCES,
  ELEVENLABS_PREMADE_VOICES,
  ELEVENLABS_TTS_MODELS,
  type ElevenLabsTtsModel,
  type ElevenLabsVoiceSettings,
  type ElevenLabsVoiceSettingsPatch,
  type VoiceAvailableTtsInfo,
  type VoiceCredentialsStatus,
  type VoiceServerTtsPreferences,
  type VoiceSpeakRequest,
  type VoiceTranscribeResponse,
  type VoiceTtsProvider,
} from "../../../../matter/voice-assistant/types.ts";
import * as ServerConfig from "../config.ts";
import * as ProcessRunner from "../processRunner.ts";
import { requireSettingsSecret } from "../secrets/settingsSecretValue.ts";
import * as ServerSettings from "../serverSettings.ts";
import {
  type ElevenLabsVoiceDetail,
  readElevenLabsAccountPage,
  readElevenLabsVoiceDetail,
  readVoiceLibraryPage,
  voiceLibraryUrl,
  voicePickerExtraIds,
  voicePickerList,
} from "./voicePicker.ts";

const DEEPGRAM_TTS_VOICES = [
  "aura-2-thalia-en",
  "aura-2-asteria-en",
  "aura-2-apollo-en",
  "aura-2-orion-en",
  "aura-2-luna-en",
  "aura-2-arcas-en",
  "aura-2-helena-en",
] as const;

const OPENAI_TTS_VOICES = ["coral", "nova", "alloy", "ash", "sage", "onyx", "shimmer"] as const;

const DEFAULT_MACOS_VOICES = ["Samantha", "Alex", "Karen", "Daniel", "Moira"] as const;

const DEEPGRAM_SPEAK_URL = "https://api.deepgram.com/v1/speak";
const DEEPGRAM_LISTEN_URL = "https://api.deepgram.com/v1/listen";
const ELEVENLABS_TTS_URL = "https://api.elevenlabs.io/v1/text-to-speech";
const ELEVENLABS_VOICES_URL = "https://api.elevenlabs.io/v1/voices";
const ELEVENLABS_ACCOUNT_VOICES_URL = "https://api.elevenlabs.io/v2/voices";
/** The account's voices are read at most this often, and at most this many pages of 100. */
const ACCOUNT_VOICES_TTL_MS = 5 * 60_000;
const ACCOUNT_VOICES_MAX_PAGES = 5;
// ElevenLabs answers HTTP 400 when optimize_streaming_latency is sent with a v3 or v4 model.
export const elevenLabsStreamUrl = (voice: string, model: ElevenLabsTtsModel) =>
  `${ELEVENLABS_TTS_URL}/${encodeURIComponent(voice)}/stream?output_format=mp3_44100_64${
    model === "eleven_flash_v2_5" ? "&optimize_streaming_latency=3" : ""
  }`;
const ELEVENLABS_VOICE_IDS = ELEVENLABS_PREMADE_VOICES.map((voice) => voice.id);
const VOICE_SECRETS_FILENAME = "mattr-voice-secrets.json";
const VOICE_CONFIG_FILENAME = "mattr-voice-config.json";

type ServerTtsProvider = "elevenlabs" | "deepgram" | "openai" | "macos";
const AUTO_TTS_ORDER: ReadonlyArray<ServerTtsProvider> = [
  "elevenlabs",
  "deepgram",
  "openai",
  "macos",
];
const isServerTtsProvider = (value: VoiceTtsProvider): value is ServerTtsProvider =>
  (AUTO_TTS_ORDER as ReadonlyArray<string>).includes(value);

const OPENAI_TTS_URL = "https://api.openai.com/v1/audio/speech";
const OPENAI_TTS_INSTRUCTIONS =
  "Speak naturally, warmly, and concisely like a sharp engineering co-pilot in a car.";
const MACOS_SAY_PATH = "/usr/bin/say";
const DEFAULT_MAX_SPEECH_CHARS = 1200;

const DeepgramListenResponseSchema = Schema.Struct({
  results: Schema.optional(
    Schema.Struct({
      channels: Schema.optional(
        Schema.Array(
          Schema.Struct({
            alternatives: Schema.optional(
              Schema.Array(
                Schema.Struct({
                  transcript: Schema.optional(Schema.String),
                }),
              ),
            ),
          }),
        ),
      ),
    }),
  ),
});

const decodeDeepgramListenResponse = Schema.decodeUnknownEffect(DeepgramListenResponseSchema);

export class VoiceTtsUnavailableError extends Schema.TaggedError<VoiceTtsUnavailableError>()(
  "VoiceTtsUnavailableError",
  {
    reason: Schema.Literals(["disabled", "no-provider", "empty-text"]),
  },
) {
  override get message(): string {
    switch (this.reason) {
      case "disabled":
        return "Server TTS is disabled for this request; use client speech synthesis.";
      case "no-provider":
        return "No server TTS provider is available on this host.";
      case "empty-text":
        return "There is no speakable text to synthesize.";
    }
  }
}

export class VoiceTtsSynthesisError extends Schema.TaggedError<VoiceTtsSynthesisError>()(
  "VoiceTtsSynthesisError",
  {
    provider: Schema.Literals(["elevenlabs", "deepgram", "openai", "macos"]),
    status: Schema.optional(Schema.Number),
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    return this.status === undefined
      ? `Voice synthesis failed using ${this.provider}.`
      : `Voice synthesis using ${this.provider} failed with HTTP ${this.status}.`;
  }
}

const isVoiceTtsSynthesisError = Schema.is(VoiceTtsSynthesisError);

/** ElevenLabs' Voice Library couldn't be searched (network, or an HTTP error from ElevenLabs). */
export class VoiceLibraryRequestError extends Schema.TaggedError<VoiceLibraryRequestError>()(
  "VoiceLibraryRequestError",
  { status: Schema.NullOr(Schema.Number), cause: Schema.optional(Schema.Defect()) },
) {
  override get message(): string {
    return this.status === null
      ? "Searching the ElevenLabs Voice Library failed."
      : `Searching the ElevenLabs Voice Library failed with HTTP ${this.status}.`;
  }
}

export class VoiceTtsStorageError extends Schema.TaggedError<VoiceTtsStorageError>()(
  "VoiceTtsStorageError",
  { operation: Schema.String, detail: Schema.String },
) {
  override get message(): string {
    return `Could not ${this.operation} voice settings: ${this.detail}`;
  }
}

// oxlint-disable-next-line t3code/prefer-redacted-config -- the key is read once and passed straight to the provider's request headers
const readEnvOpenAiKey = Config.String("OPENAI_API_KEY").pipe(
  Config.withDefault(""),
  Effect.map((value) => value.trim()),
  Effect.orElseSucceed(() => ""),
);

// oxlint-disable-next-line t3code/prefer-redacted-config -- the key is read once and passed straight to the provider's request headers
const readEnvDeepgramKey = Config.String("DEEPGRAM_API_KEY").pipe(
  Config.withDefault(""),
  Effect.map((value) => value.trim()),
  Effect.orElseSucceed(() => ""),
);

// oxlint-disable-next-line t3code/prefer-redacted-config -- the key is read once and passed straight to the provider's request headers
const readEnvTogetherKey = Config.String("TOGETHER_API_KEY").pipe(
  Config.withDefault(""),
  Effect.map((value) => value.trim()),
  Effect.orElseSucceed(() => ""),
);

// oxlint-disable-next-line t3code/prefer-redacted-config -- the key is read once and passed straight to the provider's request headers
const readEnvGroqKey = Config.String("GROQ_API_KEY").pipe(
  Config.withDefault(""),
  Effect.map((value) => value.trim()),
  Effect.orElseSucceed(() => ""),
);

// oxlint-disable-next-line t3code/prefer-redacted-config -- the key is read once and passed straight to the provider's request headers
const readEnvElevenLabsKey = Config.String("ELEVENLABS_API_KEY").pipe(
  Config.withDefault(""),
  Effect.map((value) => value.trim()),
  Effect.orElseSucceed(() => ""),
);

const VoiceSecretsFileSchema = Schema.Struct({
  deepgramApiKey: Schema.optional(Schema.String),
  elevenlabsApiKey: Schema.optional(Schema.String),
  togetherApiKey: Schema.optional(Schema.String),
  groqApiKey: Schema.optional(Schema.String),
});

const VoiceSecretsJsonSchema = Schema.fromJsonString(VoiceSecretsFileSchema);
const decodeVoiceSecretsJson = Schema.decodeUnknownEffect(VoiceSecretsJsonSchema);
const encodeVoiceSecretsJson = Schema.encodeEffect(VoiceSecretsJsonSchema);

interface VoiceSecretsFile {
  readonly deepgramApiKey?: string;
  readonly elevenlabsApiKey?: string;
  readonly togetherApiKey?: string;
  readonly groqApiKey?: string;
}

/** `undefined` leaves a key unchanged; an empty string clears it. */
export interface VoiceCredentialsPatch {
  readonly deepgramApiKey?: string | undefined;
  readonly elevenlabsApiKey?: string | undefined;
}

export interface VoiceServerTtsPreferencesPatch {
  readonly ttsProvider?: string | undefined;
  readonly elevenlabsModel?: string | undefined;
  readonly elevenlabsVoice?: string | undefined;
  readonly deepgramVoice?: string | undefined;
  readonly customVoiceId?: string | undefined;
  readonly customVoiceName?: string | undefined;
  readonly stability?: number | undefined;
  readonly similarityBoost?: number | undefined;
  readonly style?: number | undefined;
  readonly speed?: number | undefined;
  readonly useSpeakerBoost?: boolean | undefined;
}

const VoiceConfigJsonSchema = Schema.fromJsonString(
  Schema.Struct({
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
  }),
);
const decodeVoiceConfigJson = Schema.decodeUnknownEffect(VoiceConfigJsonSchema);
const encodeVoiceConfigJson = Schema.encodeEffect(VoiceConfigJsonSchema);

const VALID_PREFERENCE_PROVIDERS: ReadonlyArray<VoiceTtsProvider> = [
  "auto",
  "elevenlabs",
  "deepgram",
  "openai",
  "macos",
  "browser",
  "off",
];

export interface VoiceTtsSpeakResult {
  readonly bytes: Uint8Array;
  readonly contentType: string;
  /** The provider that synthesized it, set by `speak`. */
  readonly provider?: ServerTtsProvider;
}

export class VoiceTtsService extends Context.Service<
  VoiceTtsService,
  {
    readonly getAvailableTtsInfo: Effect.Effect<VoiceAvailableTtsInfo>;
    readonly speak: (
      req: VoiceSpeakRequest,
    ) => Effect.Effect<VoiceTtsSpeakResult, VoiceTtsUnavailableError | VoiceTtsSynthesisError>;
    readonly transcribeDeepgram: (
      wavBytes: Uint8Array,
      language?: string,
    ) => Effect.Effect<VoiceTranscribeResponse, VoiceTtsUnavailableError | VoiceTtsSynthesisError>;
    readonly saveDeepgramApiKey: (
      apiKey: string,
    ) => Effect.Effect<VoiceCredentialsStatus, VoiceTtsStorageError>;
    readonly saveCredentials: (
      patch: VoiceCredentialsPatch,
    ) => Effect.Effect<VoiceCredentialsStatus, VoiceTtsStorageError>;
    readonly getCredentialsStatus: Effect.Effect<VoiceCredentialsStatus>;
    readonly getTtsPreferences: Effect.Effect<VoiceServerTtsPreferences>;
    /**
     * Voice Mode's voice picker (Matter's presets and the account's voices), with ElevenLabs'
     * free preview clip for each; `include` also describes one more voice, such as a bot's.
     */
    readonly listVoices: (options?: {
      readonly include?: string | null;
    }) => Effect.Effect<MatterVoiceList>;
    /** One page of ElevenLabs' public Voice Library; unavailable without a key. */
    readonly searchVoiceLibrary: (
      query: MatterVoiceLibraryQuery,
    ) => Effect.Effect<MatterVoiceLibraryPage, VoiceLibraryRequestError>;
    readonly saveTtsPreferences: (
      patch: VoiceServerTtsPreferencesPatch,
    ) => Effect.Effect<VoiceServerTtsPreferences, VoiceTtsStorageError>;
    readonly resolveDeepgramApiKey: () => Effect.Effect<string | null>;
    readonly resolveElevenLabsApiKey: () => Effect.Effect<string | null>;
    /** Direct LLM host keys for Voice Mode, from the voice secrets file or the environment. */
    readonly resolveDirectLlmApiKey: (host: "together" | "groq") => Effect.Effect<string | null>;
  }
>()("t3/voiceAssistant/VoiceTtsService") {}

export function sanitizeSpeechText(raw: string, maxLength = DEFAULT_MAX_SPEECH_CHARS): string {
  const cleaned = raw
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/https?:\/\/\S+/gi, "")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/^>\s*/gm, "")
    .replace(/^[\t ]*[-*+]\s+/gm, "")
    .replace(/^[\t ]*\d+\.\s+/gm, "")
    .replace(/^[-*_]{3,}\s*$/gm, " ")
    .replace(/(\*\*|__|~~|\*|_)/g, "")
    .replace(/\s+/g, " ")
    .trim();

  if (cleaned.length <= maxLength) {
    return cleaned;
  }

  const sliced = cleaned.slice(0, maxLength);
  const lastSentence = Math.max(
    sliced.lastIndexOf(". "),
    sliced.lastIndexOf("! "),
    sliced.lastIndexOf("? "),
  );
  if (lastSentence >= Math.floor(maxLength * 0.5)) {
    return sliced.slice(0, lastSentence + 1).trim();
  }
  const lastSpace = sliced.lastIndexOf(" ");
  return (lastSpace >= Math.floor(maxLength * 0.6) ? sliced.slice(0, lastSpace) : sliced).trim();
}

function clampTtsSpeed(speed: number | undefined): number {
  if (speed === undefined || !Number.isFinite(speed)) return 1.08;
  return Math.min(1.5, Math.max(0.75, speed));
}

function parseMacosSayVoices(stdout: string): ReadonlyArray<string> {
  const discovered = new Set<string>();
  for (const line of stdout.split("\n")) {
    const match = /^([A-Za-z][A-Za-z0-9 ()'-]{0,40}?)\s+(en_[A-Z]{2})\s+#/.exec(line.trim());
    if (!match) continue;
    const name = match[1]?.trim();
    if (name && !name.includes("(")) {
      discovered.add(name);
    }
  }
  if (discovered.size === 0) return DEFAULT_MACOS_VOICES;
  const prioritized = DEFAULT_MACOS_VOICES.filter((voice) => discovered.has(voice));
  const rest = [...discovered]
    .filter((voice) => !(prioritized as ReadonlyArray<string>).includes(voice))
    .sort((a, b) => a.localeCompare(b));
  return [...prioritized, ...rest].slice(0, 24);
}

function sanitizeMacosVoice(voice: string | undefined): string {
  const candidate = voice?.trim();
  if (candidate && /^[A-Za-z][A-Za-z0-9 '-]{0,40}$/.test(candidate)) {
    return candidate;
  }
  return DEFAULT_MACOS_VOICES[0];
}

function sanitizeOpenAiVoice(voice: string | undefined): string {
  const candidate = voice?.trim().toLowerCase();
  if (candidate && (OPENAI_TTS_VOICES as ReadonlyArray<string>).includes(candidate)) {
    return candidate;
  }
  return OPENAI_TTS_VOICES[0];
}

function matchDeepgramVoice(voice: string | undefined): string | null {
  const candidate = voice?.trim().toLowerCase();
  return candidate && (DEEPGRAM_TTS_VOICES as ReadonlyArray<string>).includes(candidate)
    ? candidate
    : null;
}

function sanitizeDeepgramVoice(voice: string | undefined, fallback?: string): string {
  return matchDeepgramVoice(voice) ?? matchDeepgramVoice(fallback) ?? DEEPGRAM_TTS_VOICES[0];
}

// ElevenLabs voice ids are opaque alphanumeric ids (20 chars today); custom voices are allowed.
function matchElevenLabsVoice(voice: string | undefined): string | null {
  const candidate = voice?.trim();
  return candidate && /^[A-Za-z0-9]{16,40}$/.test(candidate) ? candidate : null;
}

function sanitizeElevenLabsVoice(voice: string | undefined, fallback?: string): string {
  return matchElevenLabsVoice(voice) ?? matchElevenLabsVoice(fallback) ?? DEFAULT_ELEVENLABS_VOICE;
}

function matchElevenLabsModel(model: string | undefined): ElevenLabsTtsModel | null {
  const candidate = model?.trim().toLowerCase();
  return ELEVENLABS_TTS_MODELS.find((allowed) => allowed === candidate) ?? null;
}

function sanitizeElevenLabsModel(model: string | undefined, fallback?: string): ElevenLabsTtsModel {
  return matchElevenLabsModel(model) ?? matchElevenLabsModel(fallback) ?? DEFAULT_ELEVENLABS_MODEL;
}

function clampUnit(value: number | undefined, min: number, max: number, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.round(Math.min(max, Math.max(min, value)) * 100) / 100;
}

function normalizeElevenLabsVoiceSettings(
  raw: ElevenLabsVoiceSettingsPatch | undefined,
  base: ElevenLabsVoiceSettings = DEFAULT_ELEVENLABS_VOICE_SETTINGS,
): ElevenLabsVoiceSettings {
  return {
    stability: clampUnit(raw?.stability, 0, 1, base.stability),
    similarityBoost: clampUnit(raw?.similarityBoost, 0, 1, base.similarityBoost),
    style: clampUnit(raw?.style, 0, 1, base.style),
    speed: clampUnit(raw?.speed, 0.7, 1.2, base.speed),
    useSpeakerBoost:
      typeof raw?.useSpeakerBoost === "boolean" ? raw.useSpeakerBoost : base.useSpeakerBoost,
  };
}

function sanitizeCustomElevenLabsVoiceId(
  value: string | undefined,
  fallback: string | undefined,
): string {
  if (value === undefined) return matchElevenLabsVoice(fallback) ?? "";
  if (value.trim().length === 0) return "";
  return matchElevenLabsVoice(value) ?? matchElevenLabsVoice(fallback) ?? "";
}

/** A name a client sent for the custom voice: one plain line, kept short. */
function sanitizeCustomVoiceName(value: string | undefined): string {
  return (value ?? "")
    .replace(/\p{Cc}/gu, " ")
    .trim()
    .slice(0, 100);
}

function normalizeTtsPreferences(
  raw: VoiceServerTtsPreferencesPatch,
  base: VoiceServerTtsPreferences = DEFAULT_VOICE_SERVER_TTS_PREFERENCES,
): VoiceServerTtsPreferences {
  const provider = VALID_PREFERENCE_PROVIDERS.find((value) => value === raw.ttsProvider?.trim());
  const baseVoiceSettings = normalizeElevenLabsVoiceSettings({
    stability: base.stability,
    similarityBoost: base.similarityBoost,
    style: base.style,
    speed: base.speed,
    useSpeakerBoost: base.useSpeakerBoost,
  });
  const voiceSettings = normalizeElevenLabsVoiceSettings(
    {
      stability: raw.stability,
      similarityBoost: raw.similarityBoost,
      style: raw.style,
      speed: raw.speed,
      useSpeakerBoost: raw.useSpeakerBoost,
    },
    baseVoiceSettings,
  );
  const customVoiceId = sanitizeCustomElevenLabsVoiceId(raw.customVoiceId, base.customVoiceId);
  return {
    ttsProvider: provider ?? base.ttsProvider,
    elevenlabsModel: sanitizeElevenLabsModel(raw.elevenlabsModel, base.elevenlabsModel),
    elevenlabsVoice: sanitizeElevenLabsVoice(raw.elevenlabsVoice, base.elevenlabsVoice),
    deepgramVoice:
      raw.deepgramVoice === undefined
        ? base.deepgramVoice
        : (matchDeepgramVoice(raw.deepgramVoice) ?? ""),
    customVoiceId,
    // A new custom voice drops the old one's name unless the client names it (older ones don't).
    customVoiceName:
      raw.customVoiceName !== undefined
        ? customVoiceId
          ? sanitizeCustomVoiceName(raw.customVoiceName)
          : ""
        : customVoiceId && customVoiceId === base.customVoiceId
          ? sanitizeCustomVoiceName(base.customVoiceName)
          : "",
    stability: voiceSettings.stability,
    similarityBoost: voiceSettings.similarityBoost,
    style: voiceSettings.style,
    speed: voiceSettings.speed,
    useSpeakerBoost: voiceSettings.useSpeakerBoost,
  };
}

function sanitizeLanguageParam(language: string | undefined): string {
  const candidate = language?.trim();
  if (!candidate || candidate.toLowerCase() === "auto") return "";
  if (!/^[A-Za-z0-9-]{2,16}$/.test(candidate)) return "";
  return `&language=${encodeURIComponent(candidate)}`;
}

function compactSecrets(secrets: {
  readonly deepgramApiKey?: string | undefined;
  readonly elevenlabsApiKey?: string | undefined;
  readonly togetherApiKey?: string | undefined;
  readonly groqApiKey?: string | undefined;
}): VoiceSecretsFile {
  const deepgramApiKey = secrets.deepgramApiKey?.trim();
  const elevenlabsApiKey = secrets.elevenlabsApiKey?.trim();
  const togetherApiKey = secrets.togetherApiKey?.trim();
  const groqApiKey = secrets.groqApiKey?.trim();
  return {
    ...(deepgramApiKey ? { deepgramApiKey } : {}),
    ...(elevenlabsApiKey ? { elevenlabsApiKey } : {}),
    ...(togetherApiKey ? { togetherApiKey } : {}),
    ...(groqApiKey ? { groqApiKey } : {}),
  };
}

const make = Effect.gen(function* () {
  const serverConfig = yield* ServerConfig.ServerConfig;
  const settingsService = yield* ServerSettings.ServerSettingsService;
  const secretResolver = yield* SecretResolver.SecretResolver;
  const httpClient = yield* HttpClient.HttpClient;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const processRunner = yield* ProcessRunner.ProcessRunner;

  const secretsPath = path.join(serverConfig.stateDir, VOICE_SECRETS_FILENAME);
  const configPath = path.join(serverConfig.stateDir, VOICE_CONFIG_FILENAME);
  const secretsLock = yield* Semaphore.make(1);
  const configLock = yield* Semaphore.make(1);

  const platform = yield* HostProcess.Platform;
  const isMacosSayAvailable =
    platform === "darwin"
      ? fileSystem.exists(MACOS_SAY_PATH).pipe(Effect.orElseSucceed(() => false))
      : Effect.succeed(false);

  const loadMacosVoices = yield* Effect.cached(
    Effect.gen(function* () {
      if (!(yield* isMacosSayAvailable)) return [] as ReadonlyArray<string>;
      const result = yield* processRunner
        .run({
          command: MACOS_SAY_PATH,
          args: ["-v", "?"],
          timeout: "3 seconds",
          timeoutBehavior: "timedOutResult",
        })
        .pipe(Effect.orElseSucceed(() => null));
      if (!result || result.timedOut || result.code !== 0) {
        return DEFAULT_MACOS_VOICES;
      }
      return parseMacosSayVoices(result.stdout);
    }),
  );

  const quarantineCorruptFile = Effect.fn("VoiceTtsService.quarantineCorruptFile")(function* (
    filePath: string,
    cause: unknown,
  ) {
    const stamp = DateTime.formatIso(yield* DateTime.now).replaceAll(":", "-");
    const backupPath = `${filePath}.corrupt-${stamp}`;
    yield* fileSystem
      .rename(filePath, backupPath)
      .pipe(
        Effect.mapError(
          (error) => new VoiceTtsStorageError({ operation: "quarantine", detail: error.message }),
        ),
      );
    yield* Effect.logWarning(`${path.basename(filePath)} is unreadable; moved it to ${backupPath}.`, cause);
  });

  const readStoredVoiceSecretsStrict = Effect.fn("VoiceTtsService.readStoredVoiceSecretsStrict")(
    function* () {
      const raw = yield* fileSystem.readFileString(secretsPath).pipe(
        Effect.catchReason("PlatformError", "NotFound", () => Effect.succeed(null)),
        Effect.mapError(
          (error) => new VoiceTtsStorageError({ operation: "read", detail: error.message }),
        ),
      );
      if (raw === null) return {} as VoiceSecretsFile;
      const decoded = yield* decodeVoiceSecretsJson(raw).pipe(
        Effect.catch((error) => quarantineCorruptFile(secretsPath, error).pipe(Effect.as(null))),
      );
      return compactSecrets({
        deepgramApiKey: decoded?.deepgramApiKey,
        elevenlabsApiKey: decoded?.elevenlabsApiKey,
        togetherApiKey: decoded?.togetherApiKey,
        groqApiKey: decoded?.groqApiKey,
      });
    },
  );

  const readStoredVoiceSecrets = Effect.fn("VoiceTtsService.readStoredVoiceSecrets")(function* () {
    return yield* readStoredVoiceSecretsStrict().pipe(
      Effect.tapError((error) => Effect.logWarning("Could not read voice secrets.", error)),
      Effect.orElseSucceed(() => ({}) as VoiceSecretsFile),
    );
  });

  const writeOwnerOnlyFile = Effect.fn("VoiceTtsService.writeOwnerOnlyFile")(function* (
    filePath: string,
    contents: string,
  ) {
    yield* writeFileStringAtomically({ filePath, contents: `${contents}\n` }).pipe(
      Effect.provideService(FileSystem.FileSystem, fileSystem),
      Effect.provideService(Path.Path, path),
      Effect.mapError(
        (error) => new VoiceTtsStorageError({ operation: "save", detail: error.message }),
      ),
    );
    yield* fileSystem.chmod(filePath, 0o600).pipe(Effect.orElseSucceed(() => undefined));
  });

  const resolveElevenLabsKey = Effect.fn("VoiceTtsService.resolveElevenLabsKey")(function* () {
    const stored = yield* readStoredVoiceSecrets();
    if (stored.elevenlabsApiKey) return stored.elevenlabsApiKey;
    const envKey = yield* readEnvElevenLabsKey;
    return envKey.length > 0 ? envKey : null;
  });

  const readTtsPreferencesStrict = Effect.fn("VoiceTtsService.readTtsPreferencesStrict")(
    function* () {
      const raw = yield* fileSystem.readFileString(configPath).pipe(
        Effect.catchReason("PlatformError", "NotFound", () => Effect.succeed(null)),
        Effect.mapError(
          (error) => new VoiceTtsStorageError({ operation: "read", detail: error.message }),
        ),
      );
      if (raw === null) return DEFAULT_VOICE_SERVER_TTS_PREFERENCES;
      const decoded = yield* decodeVoiceConfigJson(raw).pipe(
        Effect.catch((error) => quarantineCorruptFile(configPath, error).pipe(Effect.as(null))),
      );
      return decoded ? normalizeTtsPreferences(decoded) : DEFAULT_VOICE_SERVER_TTS_PREFERENCES;
    },
  );

  const getTtsPreferences: VoiceTtsService["Service"]["getTtsPreferences"] =
    readTtsPreferencesStrict().pipe(
      Effect.tapError((error) => Effect.logWarning("Could not read voice config.", error)),
      Effect.orElseSucceed(() => DEFAULT_VOICE_SERVER_TTS_PREFERENCES),
    );

  const saveTtsPreferences: VoiceTtsService["Service"]["saveTtsPreferences"] = Effect.fn(
    "VoiceTtsService.saveTtsPreferences",
  )(function* (patch) {
    return yield* configLock.withPermit(
      Effect.gen(function* () {
        const next = normalizeTtsPreferences(patch, yield* readTtsPreferencesStrict());
        const encoded = yield* encodeVoiceConfigJson(next).pipe(
          Effect.mapError(
            (error) => new VoiceTtsStorageError({ operation: "encode", detail: String(error) }),
          ),
        );
        yield* writeOwnerOnlyFile(configPath, encoded);
        return next;
      }),
    );
  });

  const resolveDeepgramKey = Effect.fn("VoiceTtsService.resolveDeepgramKey")(function* () {
    const stored = yield* readStoredVoiceSecrets();
    if (stored.deepgramApiKey) return stored.deepgramApiKey;
    const envKey = yield* readEnvDeepgramKey;
    return envKey.length > 0 ? envKey : null;
  });

  const hasDeepgramConfigured = Effect.fn("VoiceTtsService.hasDeepgramConfigured")(function* () {
    return (yield* resolveDeepgramKey()) !== null;
  });

  const hasElevenLabsConfigured = Effect.fn("VoiceTtsService.hasElevenLabsConfigured")(
    function* () {
      return (yield* resolveElevenLabsKey()) !== null;
    },
  );

  const resolveOpenAiKey = Effect.fn("VoiceTtsService.resolveOpenAiKey")(function* () {
    const settings = yield* settingsService.getSettings.pipe(Effect.orElseSucceed(() => null));
    const configured = settings?.cloudSpeechCredentials.openai;
    if (configured) {
      const resolved = yield* requireSettingsSecret(secretResolver, configured).pipe(
        Effect.orElseSucceed(() => ""),
      );
      if (resolved.trim().length > 0) return resolved.trim();
    }
    const envKey = yield* readEnvOpenAiKey;
    return envKey.length > 0 ? envKey : null;
  });

  const hasOpenAiConfigured = Effect.fn("VoiceTtsService.hasOpenAiConfigured")(function* () {
    const settings = yield* settingsService.getSettings.pipe(Effect.orElseSucceed(() => null));
    if (settings?.cloudSpeechCredentials.openai) return true;
    return (yield* readEnvOpenAiKey).length > 0;
  });

  const getCredentialsStatus: VoiceTtsService["Service"]["getCredentialsStatus"] = Effect.gen(
    function* () {
      const [deepgramConfigured, elevenlabsConfigured, openaiConfigured] = yield* Effect.all(
        [hasDeepgramConfigured(), hasElevenLabsConfigured(), hasOpenAiConfigured()],
        { concurrency: "unbounded" },
      );
      return {
        deepgramAvailable: deepgramConfigured,
        deepgramConfigured,
        elevenlabsConfigured,
        openaiConfigured,
      } satisfies VoiceCredentialsStatus;
    },
  );

  const saveCredentials: VoiceTtsService["Service"]["saveCredentials"] = Effect.fn(
    "VoiceTtsService.saveCredentials",
  )(function* (patch) {
    return yield* secretsLock.withPermit(
      Effect.gen(function* () {
        const stored = yield* readStoredVoiceSecretsStrict();
        const next = compactSecrets({
          deepgramApiKey: patch.deepgramApiKey ?? stored.deepgramApiKey,
          elevenlabsApiKey: patch.elevenlabsApiKey ?? stored.elevenlabsApiKey,
          togetherApiKey: stored.togetherApiKey,
          groqApiKey: stored.groqApiKey,
        });
        const encoded = yield* encodeVoiceSecretsJson(next).pipe(
          Effect.mapError(
            (error) => new VoiceTtsStorageError({ operation: "encode", detail: String(error) }),
          ),
        );
        yield* writeOwnerOnlyFile(secretsPath, encoded);
        return yield* getCredentialsStatus;
      }),
    );
  });

  const saveDeepgramApiKey: VoiceTtsService["Service"]["saveDeepgramApiKey"] = (apiKey) =>
    saveCredentials({ deepgramApiKey: apiKey });

  // A voice's details barely change, so each is read once per process (reads are free).
  const voiceDetails = new Map<string, ElevenLabsVoiceDetail>();
  const elevenLabsGet = (apiKey: string, url: string) =>
    httpClient
      .execute(
        HttpClientRequest.get(url).pipe(
          HttpClientRequest.setHeader("xi-api-key", apiKey),
          HttpClientRequest.setHeader("accept", "application/json"),
        ),
      )
      .pipe(
        Effect.provideService(FetchHttpClient.RequestInit, { redirect: "error" }),
        Effect.provideService(HttpClient.TracerPropagationEnabled, false),
      );
  const readVoiceDetail = (apiKey: string, voiceId: string) =>
    elevenLabsGet(apiKey, `${ELEVENLABS_VOICES_URL}/${encodeURIComponent(voiceId)}`).pipe(
      Effect.flatMap((response) =>
        response.status >= 200 && response.status < 300 ? response.json : Effect.succeed(null),
      ),
      Effect.map(readElevenLabsVoiceDetail),
      Effect.tap((detail) =>
        Effect.sync(() => {
          if (detail) voiceDetails.set(voiceId, detail);
        }),
      ),
      Effect.timeoutOrElse({ duration: "8 seconds", orElse: () => Effect.void }),
      Effect.ignore,
    );

  // The account's own voices, paged through once per few minutes and per key.
  let accountVoices: {
    readonly apiKey: string;
    readonly at: number;
    readonly ids: ReadonlyArray<string>;
  } | null = null;
  const readAccountVoiceIds = Effect.fn("VoiceTtsService.readAccountVoiceIds")(function* (
    apiKey: string,
  ) {
    const now = yield* Clock.currentTimeMillis;
    if (accountVoices?.apiKey === apiKey && now - accountVoices.at < ACCOUNT_VOICES_TTL_MS) {
      return accountVoices.ids;
    }
    const ids: Array<string> = [];
    let token: string | null = null;
    for (let page = 0; page < ACCOUNT_VOICES_MAX_PAGES; page += 1) {
      const url: string = `${ELEVENLABS_ACCOUNT_VOICES_URL}?page_size=100${
        token ? `&next_page_token=${encodeURIComponent(token)}` : ""
      }`;
      const response = yield* elevenLabsGet(apiKey, url);
      if (response.status < 200 || response.status >= 300) break;
      const body = readElevenLabsAccountPage(yield* response.json);
      for (const voice of body.voices) {
        voiceDetails.set(voice.id, voice.detail);
        if (!ids.includes(voice.id)) ids.push(voice.id);
      }
      token = body.nextPageToken;
      if (token === null) break;
    }
    accountVoices = { apiKey, at: now, ids };
    return ids;
  });

  const listVoices: VoiceTtsService["Service"]["listVoices"] = Effect.fn(
    "VoiceTtsService.listVoices",
  )(function* (options) {
    const [preferences, apiKey] = yield* Effect.all([getTtsPreferences, resolveElevenLabsKey()], {
      concurrency: "unbounded",
    });
    const include = options?.include?.trim() || null;
    if (!apiKey) {
      return voicePickerList({ preferences, available: false, details: voiceDetails, include });
    }
    // Without the account's list the presets still show, as before it existed.
    const accountIds = yield* readAccountVoiceIds(apiKey).pipe(
      Effect.timeoutOrElse({ duration: "8 seconds", orElse: () => Effect.succeed([]) }),
      Effect.orElseSucceed((): ReadonlyArray<string> => []),
    );
    yield* Effect.forEach(
      [...ELEVENLABS_VOICE_IDS, ...voicePickerExtraIds(preferences, accountIds, include)].filter(
        (id) => !voiceDetails.has(id),
      ),
      (id) => readVoiceDetail(apiKey, id),
      { concurrency: "unbounded", discard: true },
    );
    return voicePickerList({
      preferences,
      available: true,
      details: voiceDetails,
      accountIds,
      include,
    });
  });

  const searchVoiceLibrary: VoiceTtsService["Service"]["searchVoiceLibrary"] = Effect.fn(
    "VoiceTtsService.searchVoiceLibrary",
  )(function* (query) {
    const apiKey = yield* resolveElevenLabsKey();
    if (!apiKey) return { voices: [], hasMore: false, available: false };
    const response = yield* elevenLabsGet(apiKey, voiceLibraryUrl(query)).pipe(
      Effect.timeout("10 seconds"),
      Effect.mapError((cause) => new VoiceLibraryRequestError({ status: null, cause })),
    );
    if (response.status < 200 || response.status >= 300) {
      return yield* new VoiceLibraryRequestError({ status: response.status });
    }
    const json = yield* response.json.pipe(
      Effect.mapError((cause) => new VoiceLibraryRequestError({ status: response.status, cause })),
    );
    return readVoiceLibraryPage(json);
  });

  /** Preferred provider first (when the server default names one), then the auto order. */
  const autoProviderOrder = (preferences: VoiceServerTtsPreferences) => {
    const preferred = isServerTtsProvider(preferences.ttsProvider) ? [preferences.ttsProvider] : [];
    return [...preferred, ...AUTO_TTS_ORDER.filter((provider) => !preferred.includes(provider))];
  };

  const getAvailableTtsInfo: VoiceTtsService["Service"]["getAvailableTtsInfo"] = Effect.gen(
    function* () {
      const [
        elevenlabsAvailable,
        deepgramAvailable,
        openaiAvailable,
        macosAvailable,
        macosVoices,
        preferences,
      ] = yield* Effect.all(
        [
          hasElevenLabsConfigured(),
          hasDeepgramConfigured(),
          hasOpenAiConfigured(),
          isMacosSayAvailable,
          loadMacosVoices,
          getTtsPreferences,
        ],
        { concurrency: "unbounded" },
      );
      const available: Record<ServerTtsProvider, boolean> = {
        elevenlabs: elevenlabsAvailable,
        deepgram: deepgramAvailable,
        openai: openaiAvailable,
        macos: macosAvailable,
      };
      const defaultProvider: VoiceAvailableTtsInfo["defaultProvider"] =
        preferences.ttsProvider === "browser" || preferences.ttsProvider === "off"
          ? "browser"
          : (autoProviderOrder(preferences).find((provider) => available[provider]) ?? "browser");
      return {
        elevenlabsAvailable,
        deepgramAvailable,
        openaiAvailable,
        macosAvailable,
        defaultProvider,
        elevenlabsModels: ELEVENLABS_TTS_MODELS,
        elevenlabsVoices: ELEVENLABS_VOICE_IDS,
        deepgramVoices: DEEPGRAM_TTS_VOICES,
        openaiVoices: OPENAI_TTS_VOICES,
        macosVoices: macosAvailable ? macosVoices : [],
        preferences,
      } satisfies VoiceAvailableTtsInfo;
    },
  );

  const executeAudioRequest = Effect.fn("VoiceTtsService.executeAudioRequest")(function* (
    provider: "elevenlabs" | "deepgram",
    request: HttpClientRequest.HttpClientRequest,
  ) {
    const response = yield* httpClient.execute(request).pipe(
      Effect.provideService(FetchHttpClient.RequestInit, { redirect: "error" }),
      Effect.provideService(HttpClient.TracerPropagationEnabled, false),
      Effect.timeoutOrElse({
        duration: "20 seconds",
        orElse: () => Effect.fail(new VoiceTtsSynthesisError({ provider })),
      }),
      Effect.mapError((cause) =>
        isVoiceTtsSynthesisError(cause) ? cause : new VoiceTtsSynthesisError({ provider, cause }),
      ),
    );
    if (response.status < 200 || response.status >= 300) {
      return yield* new VoiceTtsSynthesisError({ provider, status: response.status });
    }
    const arrayBuffer = yield* response.arrayBuffer.pipe(
      Effect.mapError((cause) => new VoiceTtsSynthesisError({ provider, cause })),
    );
    return {
      bytes: new Uint8Array(arrayBuffer),
      contentType: "audio/mpeg",
    } satisfies VoiceTtsSpeakResult;
  });

  const speakWithElevenLabs = Effect.fn("VoiceTtsService.speakWithElevenLabs")(function* (input: {
    readonly apiKey: string;
    readonly text: string;
    readonly voice: string;
    readonly model: ElevenLabsTtsModel;
    readonly voiceSettings: ElevenLabsVoiceSettings;
  }) {
    const request = HttpClientRequest.post(elevenLabsStreamUrl(input.voice, input.model)).pipe(
      HttpClientRequest.setHeader("xi-api-key", input.apiKey),
      HttpClientRequest.setHeader("accept", "audio/mpeg"),
      HttpClientRequest.bodyJsonUnsafe({
        text: input.text,
        model_id: input.model,
        voice_settings: {
          stability: input.voiceSettings.stability,
          similarity_boost: input.voiceSettings.similarityBoost,
          style: input.voiceSettings.style,
          speed: input.voiceSettings.speed,
          use_speaker_boost: input.voiceSettings.useSpeakerBoost,
        },
      }),
    );
    return yield* executeAudioRequest("elevenlabs", request);
  });

  const speakWithDeepgram = Effect.fn("VoiceTtsService.speakWithDeepgram")(function* (input: {
    readonly apiKey: string;
    readonly text: string;
    readonly voice: string;
  }) {
    const url = `${DEEPGRAM_SPEAK_URL}?model=${encodeURIComponent(input.voice)}&encoding=mp3`;
    const request = HttpClientRequest.post(url).pipe(
      HttpClientRequest.setHeader("authorization", `Token ${input.apiKey}`),
      HttpClientRequest.bodyJsonUnsafe({ text: input.text }),
    );
    return yield* executeAudioRequest("deepgram", request);
  });

  const transcribeDeepgram: VoiceTtsService["Service"]["transcribeDeepgram"] = Effect.fn(
    "VoiceTtsService.transcribeDeepgram",
  )(function* (wavBytes: Uint8Array, language?: string) {
    if (wavBytes.byteLength === 0) {
      return yield* new VoiceTtsUnavailableError({ reason: "empty-text" });
    }
    const apiKey = yield* resolveDeepgramKey();
    if (!apiKey) {
      return yield* new VoiceTtsUnavailableError({ reason: "no-provider" });
    }
    const langParam = sanitizeLanguageParam(language);
    const url = `${DEEPGRAM_LISTEN_URL}?model=nova-3&smart_format=true&punctuate=true${langParam}`;
    const request = HttpClientRequest.post(url).pipe(
      HttpClientRequest.setHeader("authorization", `Token ${apiKey}`),
      HttpClientRequest.bodyUint8Array(wavBytes, "audio/wav"),
    );
    const response = yield* httpClient.execute(request).pipe(
      Effect.provideService(FetchHttpClient.RequestInit, { redirect: "error" }),
      Effect.provideService(HttpClient.TracerPropagationEnabled, false),
      Effect.timeoutOrElse({
        duration: "25 seconds",
        orElse: () => Effect.fail(new VoiceTtsSynthesisError({ provider: "deepgram" })),
      }),
      Effect.mapError((cause) =>
        isVoiceTtsSynthesisError(cause)
          ? cause
          : new VoiceTtsSynthesisError({ provider: "deepgram", cause }),
      ),
    );
    if (response.status < 200 || response.status >= 300) {
      return yield* new VoiceTtsSynthesisError({ provider: "deepgram", status: response.status });
    }
    const rawJson = yield* response.json.pipe(
      Effect.mapError((cause) => new VoiceTtsSynthesisError({ provider: "deepgram", cause })),
    );
    const parsed = yield* decodeDeepgramListenResponse(rawJson).pipe(
      Effect.mapError((cause) => new VoiceTtsSynthesisError({ provider: "deepgram", cause })),
    );
    const transcript = parsed.results?.channels?.[0]?.alternatives?.[0]?.transcript?.trim() ?? "";
    return {
      text: transcript,
      provider: "deepgram",
    } satisfies VoiceTranscribeResponse;
  });

  const callOpenAiTts = Effect.fn("VoiceTtsService.callOpenAiTts")(function* (input: {
    readonly apiKey: string;
    readonly model: "gpt-4o-mini-tts" | "tts-1";
    readonly text: string;
    readonly voice: string;
    readonly speed: number;
  }) {
    const payload =
      input.model === "gpt-4o-mini-tts"
        ? {
            model: input.model,
            input: input.text,
            voice: input.voice,
            speed: input.speed,
            response_format: "mp3",
            instructions: OPENAI_TTS_INSTRUCTIONS,
          }
        : {
            model: input.model,
            input: input.text,
            voice: input.voice,
            speed: input.speed,
            response_format: "mp3",
          };
    const request = HttpClientRequest.post(OPENAI_TTS_URL).pipe(
      HttpClientRequest.bearerToken(Redacted.make(input.apiKey)),
      HttpClientRequest.bodyJsonUnsafe(payload),
    );
    const response = yield* httpClient.execute(request).pipe(
      Effect.provideService(FetchHttpClient.RequestInit, { redirect: "error" }),
      Effect.provideService(HttpClient.TracerPropagationEnabled, false),
      Effect.timeoutOrElse({
        duration: "20 seconds",
        orElse: () => Effect.fail(new VoiceTtsSynthesisError({ provider: "openai" })),
      }),
      Effect.mapError((cause) =>
        isVoiceTtsSynthesisError(cause)
          ? cause
          : new VoiceTtsSynthesisError({ provider: "openai", cause }),
      ),
    );
    if (response.status < 200 || response.status >= 300) {
      return yield* new VoiceTtsSynthesisError({ provider: "openai", status: response.status });
    }
    const arrayBuffer = yield* response.arrayBuffer.pipe(
      Effect.mapError((cause) => new VoiceTtsSynthesisError({ provider: "openai", cause })),
    );
    return {
      bytes: new Uint8Array(arrayBuffer),
      contentType: "audio/mpeg",
    } satisfies VoiceTtsSpeakResult;
  });

  const speakWithOpenAi = Effect.fn("VoiceTtsService.speakWithOpenAi")(function* (input: {
    readonly apiKey: string;
    readonly text: string;
    readonly voice: string | undefined;
    readonly speed: number;
  }) {
    const voice = sanitizeOpenAiVoice(input.voice);
    return yield* callOpenAiTts({
      apiKey: input.apiKey,
      model: "gpt-4o-mini-tts",
      text: input.text,
      voice,
      speed: input.speed,
    }).pipe(
      Effect.catchIf(
        (error) => error.status === 400 || error.status === 404,
        () =>
          callOpenAiTts({
            apiKey: input.apiKey,
            model: "tts-1",
            text: input.text,
            voice,
            speed: input.speed,
          }),
      ),
    );
  });

  const speakWithMacos = Effect.fn("VoiceTtsService.speakWithMacos")(function* (input: {
    readonly text: string;
    readonly voice: string | undefined;
    readonly speed: number;
  }) {
    const voice = sanitizeMacosVoice(input.voice);
    const rate = Math.min(300, Math.max(120, Math.round(180 * input.speed)));
    const tempDir = yield* fileSystem
      .makeTempDirectoryScoped({ prefix: "matter-tts-" })
      .pipe(Effect.mapError((cause) => new VoiceTtsSynthesisError({ provider: "macos", cause })));
    const inputPath = path.join(tempDir, "input.txt");
    const outputPath = path.join(tempDir, "speech.wav");
    yield* fileSystem
      .writeFileString(inputPath, input.text)
      .pipe(Effect.mapError((cause) => new VoiceTtsSynthesisError({ provider: "macos", cause })));

    const runSay = (selectedVoice: string | null) =>
      processRunner
        .run({
          command: MACOS_SAY_PATH,
          args: [
            ...(selectedVoice ? ["-v", selectedVoice] : []),
            "-r",
            String(rate),
            "-f",
            inputPath,
            "-o",
            outputPath,
            "--file-format=WAVE",
            "--data-format=LEI16@22050",
          ],
          timeout: "20 seconds",
        })
        .pipe(Effect.mapError((cause) => new VoiceTtsSynthesisError({ provider: "macos", cause })));

    let result = yield* runSay(voice);
    if (result.code !== 0) {
      result = yield* runSay(null);
    }
    if (result.code !== 0) {
      return yield* new VoiceTtsSynthesisError({
        provider: "macos",
        cause: result.stderr || `say exited with code ${result.code}`,
      });
    }
    const bytes = yield* fileSystem
      .readFile(outputPath)
      .pipe(Effect.mapError((cause) => new VoiceTtsSynthesisError({ provider: "macos", cause })));
    if (bytes.byteLength === 0) {
      return yield* new VoiceTtsSynthesisError({ provider: "macos" });
    }
    return { bytes, contentType: "audio/wav" } satisfies VoiceTtsSpeakResult;
  }, Effect.scoped);

  const speak: VoiceTtsService["Service"]["speak"] = Effect.fn("VoiceTtsService.speak")(
    function* (req) {
      const text = sanitizeSpeechText(req.text);
      if (text.length === 0) {
        return yield* new VoiceTtsUnavailableError({ reason: "empty-text" });
      }
      const speed = clampTtsSpeed(req.speed);
      const requested = req.provider ?? "auto";
      if (requested === "off" || requested === "browser") {
        return yield* new VoiceTtsUnavailableError({ reason: "disabled" });
      }
      const preferences = yield* getTtsPreferences;
      if (
        requested === "auto" &&
        (preferences.ttsProvider === "off" || preferences.ttsProvider === "browser")
      ) {
        return yield* new VoiceTtsUnavailableError({ reason: "disabled" });
      }

      // Each provider only accepts a voice in its own format, so one request voice is safe to
      // pass down the whole auto chain; anything else falls back to the server's saved voice.
      const speakWith = Effect.fn("VoiceTtsService.speakWith")(function* (
        provider: ServerTtsProvider,
      ): Effect.fn.Return<VoiceTtsSpeakResult | null, VoiceTtsSynthesisError> {
        switch (provider) {
          case "elevenlabs": {
            const apiKey = yield* resolveElevenLabsKey();
            if (!apiKey) return null;
            const preferredVoice =
              matchElevenLabsVoice(preferences.customVoiceId) ?? preferences.elevenlabsVoice;
            const savedVoiceSettings = normalizeElevenLabsVoiceSettings({
              stability: preferences.stability,
              similarityBoost: preferences.similarityBoost,
              style: preferences.style,
              speed: preferences.speed,
              useSpeakerBoost: preferences.useSpeakerBoost,
            });
            const voiceSettings = normalizeElevenLabsVoiceSettings(
              req.elevenlabsVoiceSettings,
              savedVoiceSettings,
            );
            return yield* speakWithElevenLabs({
              apiKey,
              text,
              voice: sanitizeElevenLabsVoice(req.voice, preferredVoice),
              model: sanitizeElevenLabsModel(req.model, preferences.elevenlabsModel),
              voiceSettings,
            });
          }
          case "deepgram": {
            const apiKey = yield* resolveDeepgramKey();
            if (!apiKey) return null;
            return yield* speakWithDeepgram({
              apiKey,
              text,
              voice: sanitizeDeepgramVoice(req.voice, preferences.deepgramVoice),
            });
          }
          case "openai": {
            const apiKey = yield* resolveOpenAiKey();
            if (!apiKey) return null;
            return yield* speakWithOpenAi({ apiKey, text, voice: req.voice, speed });
          }
          case "macos": {
            if (!(yield* isMacosSayAvailable)) return null;
            return yield* speakWithMacos({ text, voice: req.voice, speed });
          }
        }
      });

      if (requested !== "auto") {
        const result = yield* speakWith(requested);
        if (!result) return yield* new VoiceTtsUnavailableError({ reason: "no-provider" });
        return { ...result, provider: requested };
      }

      let lastError: VoiceTtsSynthesisError | null = null;
      for (const provider of autoProviderOrder(preferences)) {
        const attempt = yield* speakWith(provider).pipe(
          Effect.map((result) => ({ result, error: null })),
          Effect.catchTags({
            VoiceTtsSynthesisError: (error) =>
              Effect.logWarning("Server TTS failed; falling back to next provider.", {
                provider,
                status: error.status,
              }).pipe(Effect.as({ result: null, error })),
          }),
        );
        if (attempt.result) return { ...attempt.result, provider };
        if (attempt.error) lastError = attempt.error;
      }
      if (lastError) return yield* lastError;
      return yield* new VoiceTtsUnavailableError({ reason: "no-provider" });
    },
  );

  return VoiceTtsService.of({
    getAvailableTtsInfo,
    speak,
    transcribeDeepgram,
    saveDeepgramApiKey,
    saveCredentials,
    getCredentialsStatus,
    getTtsPreferences,
    listVoices,
    searchVoiceLibrary,
    saveTtsPreferences,
    resolveDeepgramApiKey: resolveDeepgramKey,
    resolveElevenLabsApiKey: resolveElevenLabsKey,
    resolveDirectLlmApiKey: Effect.fn("VoiceTtsService.resolveDirectLlmApiKey")(function* (host) {
      const stored = yield* readStoredVoiceSecrets();
      const fromFile = host === "together" ? stored.togetherApiKey : stored.groqApiKey;
      if (fromFile) return fromFile;
      const fromEnv = yield* host === "together" ? readEnvTogetherKey : readEnvGroqKey;
      return fromEnv.length > 0 ? fromEnv : null;
    }),
  });
});

export const layer = Layer.effect(VoiceTtsService, make);
