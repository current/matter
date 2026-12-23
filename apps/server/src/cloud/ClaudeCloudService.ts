import {
  type AddonRuntimeStatus,
  CLAUDE_CLOUD_ADDON_ID,
  CLAUDE_CLOUD_CLI_PERMISSION_MODE,
  type ClaudeCloudAccountStatus,
  type ClaudeCloudAddonSettings,
  type ClaudeCloudBlocker,
  type ClaudeCloudEligibility,
  type ClaudeCloudErrorCode,
  type ClaudeCloudFollowUpResult,
  type ClaudeCloudLaunchRequest,
  type ClaudeCloudLaunchResult,
  type ClaudeCloudRepositoryState,
  type ClaudeCloudSessionState,
  type ClaudeCloudSettingsPatch,
  type ClaudeCloudStatus,
  type ClaudeCloudTeleportResult,
  type ClaudeCloudOffloadAdvice,
  ClaudeSettings,
  CommandId,
  GitRefName,
  type ProjectId,
  type ProviderInstanceConfig,
  ProviderInstanceId,
  ThreadId,
  TrackedClaudeCloudSession,
  claudeCloudAgentInstructions,
  claudeCloudDelegationModeForPolicy,
  claudeCloudPolicyForDelegationMode,
  claudeCloudSessionUrl,
  claudeCloudSettingsFromConfig,
  parseClaudeCloudSessionRef,
  type RuntimeMode,
} from "@t3tools/contracts";
import { setAddonRuntimeInstructions } from "@t3tools/provider-core/server/runtimeInstructions";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { fromJsonStringPretty } from "@t3tools/shared/schemaJson";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";

import * as BackgroundPolicy from "../background/BackgroundPolicy.ts";
import * as AddonConfigService from "../bots/AddonConfigService.ts";
import * as ServerConfig from "../config.ts";
import * as GitWorkflowService from "../git/GitWorkflowService.ts";
import * as StateFile from "../matter/stateFile.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as AgentSessionImporter from "../project/AgentSessionImporter.ts";
import * as ProjectService from "../project/ProjectService.ts";
import {
  claudeCloudLeftOutNote,
  prepareClaudeCloudBranch,
} from "./threads/claudeCloudLaunchBranch.ts";
import {
  makeClaudeEnvironment,
  mergeClaudeProcessEnvironment,
  resolveClaudeHomePath,
} from "../provider/Drivers/ClaudeHome.ts";
import { deriveProviderInstanceConfigMap } from "../provider/ProviderInstanceRegistryHydration.ts";
import { ProviderRegistry } from "../provider/ProviderRegistry.ts";
import * as HostResources from "../resourceTelemetry/HostResources.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as ClaudeCloudRunner from "./ClaudeCloudRunner.ts";
import { claudeCloudOffloadAdvice, usageLimitReasons } from "./claudeCloudOffloadPolicy.ts";
import {
  type ClaudeCloudTurnTarget,
  claudeCloudTurnAdviceLine,
  registerClaudeCloudTurnContext,
} from "./claudeCloudTurnContext.ts";

export const CLAUDE_CLOUD_SESSIONS_FILENAME = "claude-cloud-sessions.json";

const MAX_TRACKED_SESSIONS = 200;
const AUTH_TIMEOUT_MS = 20_000;
const GIT_TIMEOUT_MS = 30_000;
const PUSH_TIMEOUT_MS = 120_000;
const LAUNCH_TIMEOUT_MS = 120_000;
const FOLLOW_UP_TIMEOUT_MS = 10 * 60_000;
const TELEPORT_TIMEOUT_MS = 10 * 60_000;
const ACCOUNT_STATUS_TTL_MS = 5 * 60_000;
// Every sessions API read resolves each account's launch env, which reads Claude's settings files.
// Reads only: a launch or follow-up resolves its own. Kept as long as the account status it pairs with.
const LAUNCH_ENV_TTL_MS = ACCOUNT_STATUS_TTL_MS;
const PREVIEW_LENGTH = 500;
const DEFAULT_TELEPORT_PROMPT =
  "Summarize in a few lines where this session left off and what remains to do.";

// Cloud sessions authenticate with the claude.ai login only; API-key auth fails them outright.
const STRIPPED_ENV_KEYS = ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN"] as const;

const SESSION_URL_IN_OUTPUT = /https:\/\/claude\.ai\/code\/((?:cse|session)_[A-Za-z0-9_-]{4,200})/;
const SESSION_ID_IN_OUTPUT = /\b((?:cse|session)_[A-Za-z0-9]{8,200})\b/;
// The trust dialog starts on "No, exit" when the folder declares hooks, and only the ❯ glyph moves
// on redraw, so the keys are chosen from where the cursor starts.
const TRUST_PROMPT_ON_NO = /❯\s*(?:\d\.\s*)?No,\s*exit\s*(?:\d\.\s*)?Yes\b/i;
const TRUST_PROMPT_ON_YES = /❯\s*(?:\d\.\s*)?Yes,\s*(?:I\s+trust|proceed)/i;

export const CLAUDE_CLOUD_TRUST_ANSWERS: ReadonlyArray<{
  readonly when: RegExp;
  readonly send: string;
}> = [
  { when: TRUST_PROMPT_ON_NO, send: "\u001b[B\r" },
  { when: TRUST_PROMPT_ON_YES, send: "\r" },
];

export class ClaudeCloudError extends Schema.TaggedError<ClaudeCloudError>()("ClaudeCloudError", {
  code: Schema.String,
  message: Schema.String,
}) {}

const fail = (code: ClaudeCloudErrorCode, message: string) =>
  Effect.fail(new ClaudeCloudError({ code, message }));

const DISABLED_MESSAGE =
  "The claude-cloud add-on is disabled. The user can turn it on in Settings → Bots and add-ons.";

export interface ClaudeCloudThreadLaunchInput {
  readonly instanceId: ProviderInstanceId;
  readonly cwd: string;
  readonly title?: string | undefined;
  readonly prompt: string;
  readonly permissionMode: string;
  readonly model?: string | undefined;
  readonly effort?: string | undefined;
}

export interface ClaudeCloudThreadLaunch {
  readonly sessionId: string;
  /** What the session started without, for the thread to say. */
  readonly note: string | null;
}

export interface ClaudeCloudAgentLaunch {
  readonly projectId?: ProjectId | undefined;
  readonly cwd?: string | undefined;
  readonly instanceId?: ProviderInstanceId | undefined;
  readonly pushFirst?: boolean | undefined;
  readonly userApproved?: boolean | undefined;
  readonly reason?: string | undefined;
}

const StoredSessionsFile = Schema.Struct({
  version: Schema.Literal(1),
  sessions: Schema.Array(TrackedClaudeCloudSession),
});
type StoredSessionsFile = typeof StoredSessionsFile.Type;
const StoredSessionsJson = fromJsonStringPretty(StoredSessionsFile);
const decodeStoredSessions = Schema.decodeUnknownSync(StoredSessionsFile);
const sessionEntries = {
  key: "sessions",
  decode: Schema.decodeUnknownSync(TrackedClaudeCloudSession),
};
const encodeStoredSessions = Schema.encodeEffect(StoredSessionsJson);
const decodeClaudeSettings = Schema.decodeUnknownOption(ClaudeSettings);

const AuthStatusJson = Schema.fromJsonString(
  Schema.Struct({
    loggedIn: Schema.optionalKey(Schema.Boolean),
    authMethod: Schema.optionalKey(Schema.String),
    apiProvider: Schema.optionalKey(Schema.String),
    email: Schema.optionalKey(Schema.String),
    planTier: Schema.optionalKey(Schema.String),
    subscriptionType: Schema.optionalKey(Schema.String),
  }),
);
const decodeAuthStatus = Schema.decodeUnknownOption(AuthStatusJson);

const CliJsonResult = Schema.fromJsonString(
  Schema.Struct({
    ok: Schema.optionalKey(Schema.Boolean),
    is_error: Schema.optionalKey(Schema.Boolean),
    session_id: Schema.optionalKey(Schema.String),
    error: Schema.optionalKey(Schema.String),
    errors: Schema.optionalKey(Schema.Array(Schema.String)),
    result: Schema.optionalKey(Schema.String),
    reply: Schema.optionalKey(Schema.String),
    message: Schema.optionalKey(Schema.String),
  }),
);
const decodeCliJson = Schema.decodeUnknownOption(CliJsonResult);

/** The last JSON object a CLI printed, which may follow log lines. */
const parseCliJson = (stdout: string) => {
  const trimmed = stdout.trim();
  const whole = decodeCliJson(trimmed);
  if (Option.isSome(whole)) return whole;
  const lines = trimmed.split("\n").reverse();
  for (const line of lines) {
    const parsed = decodeCliJson(line.trim());
    if (Option.isSome(parsed)) return parsed;
  }
  return Option.none();
};

const preview = (text: string) =>
  text.length > PREVIEW_LENGTH ? `${text.slice(0, PREVIEW_LENGTH - 1)}…` : text;

const tail = (text: string) => preview(text.trim().slice(-PREVIEW_LENGTH));

const defaultTitle = (prompt: string) => {
  const firstLine = prompt.trim().split("\n", 1)[0] ?? "";
  return firstLine.length > 60 ? `${firstLine.slice(0, 59)}…` : firstLine || "Matter task";
};

/** Ids of the messages that report a session to its chat start with this. */
export const claudeCloudReportIdPrefix = (sessionId: string) => `claude-cloud-report:${sessionId}:`;

/**
 * Cancels this session's reports still queued in the chat. A busy chat reads queued messages only
 * once its turn ends, so a newer report, a follow-up or an archive would otherwise leave it
 * reading stale ones, one turn each.
 */
export const withdrawQueuedReports = Effect.fn("ClaudeCloudService.withdrawQueuedReports")(
  function* (
    threads: ThreadManagementService.ThreadManagementServiceShape,
    threadId: ThreadId,
    sessionId: string,
    /** The report about to be sent: a retry of it must find it still queued. */
    keepMessageId?: string,
  ) {
    const prefix = claudeCloudReportIdPrefix(sessionId);
    const { runs } = yield* threads.getThreadRecords(threadId, ["runs"]);
    const stale = runs.filter(
      (run) =>
        run.status === "queued" &&
        run.userMessageId.startsWith(prefix) &&
        run.userMessageId !== keepMessageId,
    );
    yield* Effect.forEach(
      stale,
      (run) =>
        threads.dispatch({
          type: "queued-run.cancel",
          commandId: CommandId.make(`claude-cloud-report-withdraw:${run.id}`),
          threadId,
          runId: run.id,
        }),
      { discard: true },
    );
  },
  // The report may have started meanwhile; a stale message beats a failed report.
  Effect.catchCause((cause) =>
    Effect.logWarning("Claude Cloud couldn't withdraw a queued report.", { cause }),
  ),
);

/** Finds the new session in what `claude --cloud` printed, preferring its claude.ai link. */
export const findLaunchedSessionId = (output: string): string | null =>
  SESSION_URL_IN_OUTPUT.exec(output)?.[1] ?? SESSION_ID_IN_OUTPUT.exec(output)?.[1] ?? null;

const isGithubRemote = (url: string) =>
  /^(?:https:\/\/(?:[^@/]+@)?github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)/i.test(
    url.trim(),
  );

export interface ClaudeCloudLaunchInput extends ClaudeCloudLaunchRequest {
  readonly createdBy: "user" | "agent";
  /** Where to launch from; defaults to the project's root. An agent's thread passes its worktree. */
  readonly cwd?: string;
  readonly sourceThreadId?: ThreadId;
  /** An agent in Ask-first mode passes this only after the user agreed. */
  readonly userApproved?: boolean;
  /** An agent's reason, required while the user has delegation rules. */
  readonly reason?: string;
}

interface ClaudeInstance {
  readonly instanceId: ProviderInstanceId;
  readonly displayName: string;
  readonly config: ProviderInstanceConfig;
}

export interface ClaudeCloudAccountLaunch {
  readonly instanceId: ProviderInstanceId;
  readonly displayName: string;
  readonly account: ClaudeCloudAccountStatus;
  readonly command: string;
  readonly env: NodeJS.ProcessEnv;
  readonly configDir: string | undefined;
  readonly resolvedHomePath: string;
}

export class ClaudeCloudService extends Context.Service<
  ClaudeCloudService,
  {
    /** Whether agents should see the claude_cloud_* tools right now. */
    readonly agentToolsListed: Effect.Effect<boolean>;
    readonly addonStatus: Effect.Effect<AddonRuntimeStatus>;
    readonly getStatus: (options?: {
      readonly refresh?: boolean;
      readonly projectId?: ProjectId;
      /** The checkout to judge readiness by, such as a worktree thread's; else the project root. */
      readonly cwd?: string;
    }) => Effect.Effect<ClaudeCloudStatus, ClaudeCloudError>;
    readonly updateSettings: (
      patch: ClaudeCloudSettingsPatch,
    ) => Effect.Effect<ClaudeCloudAddonSettings, ClaudeCloudError>;
    readonly checkEligibility: (input: {
      readonly instanceId?: ProviderInstanceId;
      readonly projectId?: ProjectId;
      readonly cwd?: string;
    }) => Effect.Effect<ClaudeCloudEligibility, ClaudeCloudError>;
    readonly launchSession: (
      input: ClaudeCloudLaunchInput,
    ) => Effect.Effect<ClaudeCloudLaunchResult, ClaudeCloudError>;
    /** Starts the session a Claude Cloud thread runs in; the thread, not the tracked list, owns it. */
    readonly launchForThread: (
      input: ClaudeCloudThreadLaunchInput,
    ) => Effect.Effect<ClaudeCloudThreadLaunch, ClaudeCloudError>;
    /** Puts a checkout's branch on GitHub as a launch would, and says where the session starts. */
    readonly prepareThreadBranch: (cwd: string) => Effect.Effect<
      {
        readonly branch: string;
        readonly commit: string;
        readonly dirty: boolean;
        readonly leftOut: number;
      },
      ClaudeCloudError
    >;
    /**
     * Checks the user's rules for work agents send here and pushes when asked. Returns the account
     * and runtime mode for the subagent that then runs in the cloud.
     */
    readonly prepareAgentLaunch: (
      input: ClaudeCloudAgentLaunch,
    ) => Effect.Effect<
      { readonly instanceId: ProviderInstanceId; readonly runtimeMode: RuntimeMode },
      ClaudeCloudError
    >;
    readonly sendFollowUp: (input: {
      readonly sessionId: string;
      readonly prompt: string;
      readonly instanceId?: ProviderInstanceId;
    }) => Effect.Effect<ClaudeCloudFollowUpResult, ClaudeCloudError>;
    readonly teleportToWorktree: (input: {
      readonly sessionId: string;
      readonly projectId: ProjectId;
      readonly instanceId?: ProviderInstanceId;
      readonly prompt?: string;
    }) => Effect.Effect<ClaudeCloudTeleportResult, ClaudeCloudError>;
    readonly listSessions: (
      projectId?: ProjectId,
    ) => Effect.Effect<ReadonlyArray<TrackedClaudeCloudSession>, ClaudeCloudError>;
    readonly forgetSession: (sessionId: string) => Effect.Effect<boolean, ClaudeCloudError>;
    /** Cancels the session's reports still queued in its chat; the caller acted on it. */
    readonly withdrawQueuedReports: (sessionId: string) => Effect.Effect<void>;
    /** Records what the source thread was last told about a session. */
    readonly recordReportedState: (
      sessionId: string,
      state: ClaudeCloudSessionState | null,
    ) => Effect.Effect<void, ClaudeCloudError>;
    readonly listClaudeAccounts: (options?: {
      readonly refresh?: boolean;
    }) => Effect.Effect<ReadonlyArray<ClaudeCloudAccountLaunch>, ClaudeCloudError>;
    /** Whether the add-on is on and its settings, from the add-on config's cache. */
    readonly currentSettings: Effect.Effect<{
      readonly enabled: boolean;
      readonly settings: ClaudeCloudAddonSettings;
    }>;
    /** Rewrites one tracked session's record; false when Matter doesn't track it. */
    readonly updateTrackedSession: (
      sessionId: string,
      update: (session: TrackedClaudeCloudSession) => TrackedClaudeCloudSession,
    ) => Effect.Effect<boolean, ClaudeCloudError>;
  }
>()("t3/cloud/ClaudeCloudService") {}

export const make = Effect.gen(function* () {
  const addons = yield* AddonConfigService.AddonConfigService;
  const serverConfig = yield* ServerConfig.ServerConfig;
  const serverSettings = yield* ServerSettings.ServerSettingsService;
  const runner = yield* ClaudeCloudRunner.ClaudeCloudRunner;
  const projects = yield* ProjectService.ProjectService;
  const git = yield* GitWorkflowService.GitWorkflowService;
  const importer = yield* AgentSessionImporter.AgentSessionImporter;
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const path = yield* Path.Path;
  const random = yield* SecureRandom.SecureRandom;
  const home = yield* HostProcess.HomeDirectory;
  const services = yield* Effect.context<FileSystem.FileSystem | Path.Path>();
  // Optional so test and HTTP-only layers build without them; advice then sees no pressure or usage.
  const backgroundPolicy = yield* Effect.serviceOption(BackgroundPolicy.BackgroundPolicy);
  const providerRegistry = yield* Effect.serviceOption(ProviderRegistry);
  const hostResources = yield* Effect.serviceOption(HostResources.HostResources);
  const sessionsFile = yield* StateFile.make<StoredSessionsFile>({
    filePath: path.join(serverConfig.stateDir, CLAUDE_CLOUD_SESSIONS_FILENAME),
    empty: { version: 1, sessions: [] },
    decode: decodeStoredSessions,
    entries: sessionEntries,
  });
  const storageError = (error: StateFile.StateFileError) =>
    new ClaudeCloudError({ code: "cli_failed", message: error.message });

  const writeLock = yield* Semaphore.make(1);
  const sessionsCache = yield* Ref.make<ReadonlyArray<TrackedClaudeCloudSession> | null>(null);
  const accountCache = yield* Ref.make<
    ReadonlyMap<string, { readonly status: ClaudeCloudAccountStatus; readonly at: number }>
  >(new Map());

  // Read synchronously when a provider session starts, so it is kept current here.
  let snapshot: { enabled: boolean; settings: ClaudeCloudAddonSettings } = {
    enabled: false,
    settings: claudeCloudSettingsFromConfig({}),
  };
  const readSettings = addons.getConfig(CLAUDE_CLOUD_ADDON_ID).pipe(
    Effect.map(claudeCloudSettingsFromConfig),
    Effect.orElseSucceed(() => claudeCloudSettingsFromConfig({})),
  );
  const refreshSnapshot = Effect.gen(function* () {
    snapshot = {
      enabled: yield* addons.isEnabled(CLAUDE_CLOUD_ADDON_ID),
      settings: yield* readSettings,
    };
  });
  yield* refreshSnapshot;
  yield* Stream.merge(
    addons.changes.pipe(Stream.map((change) => change.id)),
    addons.configChanges,
  ).pipe(
    Stream.filter((id) => id === CLAUDE_CLOUD_ADDON_ID),
    Stream.runForEach(() => refreshSnapshot),
    Effect.forkScoped,
  );
  yield* Effect.acquireRelease(
    Effect.sync(() =>
      setAddonRuntimeInstructions(CLAUDE_CLOUD_ADDON_ID, () =>
        snapshot.enabled ? claudeCloudAgentInstructions(snapshot.settings) : "",
      ),
    ),
    () => Effect.sync(() => setAddonRuntimeInstructions(CLAUDE_CLOUD_ADDON_ID, null)),
  );

  const requireEnabled = Effect.gen(function* () {
    if (!(yield* addons.isEnabled(CLAUDE_CLOUD_ADDON_ID))) {
      return yield* fail("addon_disabled", DISABLED_MESSAGE);
    }
    return yield* readSettings;
  });

  const nowIso = Effect.map(DateTime.now, DateTime.formatIso);

  const loadSessions = Effect.gen(function* () {
    const cached = yield* Ref.get(sessionsCache);
    if (cached) return cached;
    const { sessions } = yield* sessionsFile.read.pipe(Effect.mapError(storageError));
    // A save that landed during this read is newer than what it read.
    return yield* Ref.updateAndGet(sessionsCache, (current) => current ?? sessions).pipe(
      Effect.map((current) => current ?? sessions),
    );
  });

  const persistSessions = Effect.fn("ClaudeCloudService.persistSessions")(function* (
    sessions: ReadonlyArray<TrackedClaudeCloudSession>,
  ) {
    const next: StoredSessionsFile = {
      version: 1,
      sessions: sessions.slice(0, MAX_TRACKED_SESSIONS),
    };
    const encoded = yield* encodeStoredSessions(next).pipe(
      Effect.mapError(
        (error) => new ClaudeCloudError({ code: "cli_failed", message: String(error) }),
      ),
    );
    yield* sessionsFile.write(`${encoded}\n`).pipe(Effect.mapError(storageError));
    yield* Ref.set(sessionsCache, next.sessions);
  });

  const updateSessions = (
    update: (
      sessions: ReadonlyArray<TrackedClaudeCloudSession>,
    ) => ReadonlyArray<TrackedClaudeCloudSession>,
  ) =>
    writeLock.withPermit(
      Effect.gen(function* () {
        const next = update(yield* loadSessions);
        yield* persistSessions(next);
        return next;
      }),
    );

  const patchSession = (id: string, patch: Partial<TrackedClaudeCloudSession>) =>
    updateSessions((sessions) =>
      sessions.map((session) => (session.id === id ? { ...session, ...patch } : session)),
    );

  const claudeInstances = Effect.gen(function* () {
    const settings = yield* serverSettings.getSettings.pipe(
      Effect.mapError(
        (error) => new ClaudeCloudError({ code: "cli_failed", message: String(error) }),
      ),
    );
    return Object.entries(deriveProviderInstanceConfigMap(settings))
      .filter(([, instance]) => instance.driver === "claudeAgent")
      .map(([instanceId, config]): ClaudeInstance => ({
        instanceId: ProviderInstanceId.make(instanceId),
        displayName: config.displayName ?? instanceId,
        config,
      }));
  });

  const instanceLaunch = Effect.fn("ClaudeCloudService.instanceLaunch")(function* (
    instance: ClaudeInstance,
  ) {
    const claudeConfig = Option.getOrElse(decodeClaudeSettings(instance.config.config ?? {}), () =>
      Option.getOrThrow(decodeClaudeSettings({})),
    );
    const processEnv = yield* mergeClaudeProcessEnvironment(
      claudeConfig,
      instance.config.environment,
      process.env,
    );
    const env: NodeJS.ProcessEnv = { ...(yield* makeClaudeEnvironment(claudeConfig, processEnv)) };
    for (const key of STRIPPED_ENV_KEYS) delete env[key];
    const binary = claudeConfig.binaryPath.trim();
    const explicitConfigDir = env.CLAUDE_CONFIG_DIR?.trim();
    const configDir =
      explicitConfigDir !== undefined && explicitConfigDir.length > 0
        ? path.resolve(explicitConfigDir)
        : undefined;
    const resolvedHomePath = yield* resolveClaudeHomePath(claudeConfig, env);
    return {
      command: binary.length > 0 ? binary : "claude",
      env,
      configDir,
      resolvedHomePath,
    };
  }, Effect.provide(services));

  const launchCache = new Map<
    string,
    {
      readonly config: ClaudeInstance["config"];
      readonly at: number;
      readonly launch: Effect.Success<ReturnType<typeof instanceLaunch>>;
    }
  >();

  /** For reads only: launches and follow-ups resolve a fresh env. */
  const cachedInstanceLaunch = Effect.fnUntraced(function* (instance: ClaudeInstance) {
    const now = yield* Clock.currentTimeMillis;
    const cached = launchCache.get(instance.instanceId);
    if (
      cached !== undefined &&
      now - cached.at < LAUNCH_ENV_TTL_MS &&
      Equal.equals(cached.config, instance.config)
    ) {
      return cached.launch;
    }
    const launch = yield* instanceLaunch(instance);
    launchCache.set(instance.instanceId, { config: instance.config, at: now, launch });
    return launch;
  });

  const probeAccount = Effect.fn("ClaudeCloudService.probeAccount")(function* (
    instance: ClaudeInstance,
  ) {
    const launch = yield* instanceLaunch(instance);
    const checkedAt = yield* nowIso;
    const base = {
      instanceId: instance.instanceId,
      displayName: instance.displayName,
      checkedAt,
    };
    const result = yield* runner
      .exec({
        command: launch.command,
        args: ["auth", "status", "--json"],
        cwd: home,
        env: launch.env,
        timeoutMs: AUTH_TIMEOUT_MS,
      })
      .pipe(Effect.result);
    if (result._tag === "Failure") {
      return {
        ...base,
        ready: false,
        problem: "cli_unavailable",
        detail: result.failure.message,
      } satisfies ClaudeCloudAccountStatus;
    }
    const auth = decodeAuthStatus(result.success.stdout.trim());
    if (Option.isNone(auth)) {
      return {
        ...base,
        ready: false,
        problem: "error",
        detail: tail(result.success.stderr || result.success.stdout) || "No auth status.",
      } satisfies ClaudeCloudAccountStatus;
    }
    const { loggedIn, authMethod, apiProvider, email, planTier, subscriptionType } = auth.value;
    const identity = {
      ...(email === undefined ? {} : { email }),
      ...((planTier ?? subscriptionType) ? { planTier: planTier ?? subscriptionType } : {}),
    };
    if (loggedIn !== true) {
      return {
        ...base,
        ready: false,
        problem: "signed_out",
        detail: "Sign in with `claude auth login` using this instance's config folder.",
      } satisfies ClaudeCloudAccountStatus;
    }
    if (authMethod !== "claude.ai" || (apiProvider !== undefined && apiProvider !== "firstParty")) {
      return {
        ...base,
        ...identity,
        ready: false,
        problem: /api.?key/i.test(authMethod ?? "") ? "api_key_auth" : "not_claude_ai",
        detail:
          "Cloud sessions need a claude.ai subscription login, not API, Bedrock or Vertex auth.",
      } satisfies ClaudeCloudAccountStatus;
    }
    return { ...base, ...identity, ready: true } satisfies ClaudeCloudAccountStatus;
  });

  // Cache hits stay untraced; only a probe is worth a span.
  const accountStatus = Effect.fnUntraced(function* (instance: ClaudeInstance, refresh: boolean) {
    const cached = (yield* Ref.get(accountCache)).get(instance.instanceId);
    const now = yield* Clock.currentTimeMillis;
    if (!refresh && cached !== undefined && now - cached.at < ACCOUNT_STATUS_TTL_MS) {
      return cached.status;
    }
    const status = yield* probeAccount(instance);
    const at = yield* Clock.currentTimeMillis;
    yield* Ref.update(accountCache, (map) => new Map(map).set(instance.instanceId, { status, at }));
    return status;
  });

  // Accounts the user keeps out of switched or delegated work are never picked automatically.
  const excludedInstanceIds = serverSettings.getSettings.pipe(
    Effect.map(
      (settings) =>
        new Set<string>([
          ...settings.fallbackExcludedInstanceIds,
          ...(settings.mattrMultiProviderDelegation
            ? settings.mattrDelegationExcludedInstanceIds
            : []),
        ]),
    ),
    Effect.orElseSucceed(() => new Set<string>()),
  );

  const pickableInstances = Effect.gen(function* () {
    const excluded = yield* excludedInstanceIds;
    return (yield* claudeInstances).filter((instance) => !excluded.has(instance.instanceId));
  });

  const resolveInstance = Effect.fn("ClaudeCloudService.resolveInstance")(function* (
    requested: ProviderInstanceId | undefined,
    settings: ClaudeCloudAddonSettings,
  ) {
    const wanted = requested ?? settings.defaultInstanceId;
    if (wanted !== null && wanted !== undefined) {
      const instance = (yield* claudeInstances).find((entry) => entry.instanceId === wanted);
      if (instance === undefined) {
        return yield* fail("invalid_request", `No Claude instance named "${wanted}".`);
      }
      return { instance, account: yield* accountStatus(instance, false) };
    }
    const instances = yield* pickableInstances;
    for (const instance of instances) {
      const account = yield* accountStatus(instance, false);
      if (account.ready) return { instance, account };
    }
    const first = instances[0];
    if (first === undefined) {
      return yield* fail(
        "account_not_ready",
        (yield* claudeInstances).length > 0
          ? "Every Claude account is kept out of automatic picks. Choose one under Account for cloud sessions in Settings → Bots and add-ons."
          : "No Claude instance is set up.",
      );
    }
    return { instance: first, account: yield* accountStatus(first, false) };
  });

  const requireReadyAccount = (account: ClaudeCloudAccountStatus) =>
    account.ready
      ? Effect.void
      : fail(
          "account_not_ready",
          `${account.displayName} can't run cloud sessions: ${account.detail ?? account.problem ?? "not ready"}`,
        );

  const gitOut = (cwd: string, args: ReadonlyArray<string>, timeoutMs = GIT_TIMEOUT_MS) =>
    runner.exec({ command: "git", args, cwd, env: process.env, timeoutMs }).pipe(
      Effect.map((result) => (result.exitCode === 0 ? result.stdout.trim() : null)),
      Effect.orElseSucceed(() => null),
    );

  const repositoryState = Effect.fn("ClaudeCloudService.repositoryState")(function* (cwd: string) {
    const [remote, branch, upstream, porcelain] = yield* Effect.all(
      [
        gitOut(cwd, ["remote", "get-url", "origin"]),
        gitOut(cwd, ["rev-parse", "--abbrev-ref", "HEAD"]),
        gitOut(cwd, ["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"]),
        gitOut(cwd, ["status", "--porcelain"]),
      ],
      { concurrency: "unbounded" },
    );
    const hasUpstream = upstream !== null && upstream !== "";
    const ahead = yield* gitOut(
      cwd,
      hasUpstream
        ? ["rev-list", "--count", "@{u}..HEAD"]
        : ["rev-list", "--count", "HEAD", "--not", "--remotes=origin"],
    );
    return {
      cwd,
      githubRemote: remote !== null && isGithubRemote(remote) ? remote : null,
      branch: branch === null || branch === "HEAD" ? null : branch,
      hasUpstream,
      aheadCount: Number(ahead ?? 0) || 0,
      dirty: porcelain !== null && porcelain.length > 0,
    } satisfies ClaudeCloudRepositoryState;
  });

  const blockersFor = (repository: ClaudeCloudRepositoryState | null) => {
    const blockers: Array<ClaudeCloudBlocker> = [];
    if (repository === null) return ["no_project"] satisfies Array<ClaudeCloudBlocker>;
    if (repository.githubRemote === null) blockers.push("no_github_remote");
    if (repository.branch === null) blockers.push("detached_head");
    else if (!repository.hasUpstream || repository.aheadCount > 0)
      blockers.push("unpushed_commits");
    return blockers;
  };

  const warningsFor = (repository: ClaudeCloudRepositoryState | null) =>
    repository?.dirty === true
      ? [
          "Uncommitted changes stay on this computer; the cloud session starts from the pushed branch.",
        ]
      : [];

  const projectRoot = (projectId: ProjectId) =>
    projects.getById(projectId).pipe(
      Effect.mapError(
        (error) => new ClaudeCloudError({ code: "project_not_found", message: String(error) }),
      ),
      Effect.flatMap(
        Option.match({
          onNone: () => fail("project_not_found", `Project "${projectId}" was not found.`),
          onSome: (project) => Effect.succeed(project.workspaceRoot),
        }),
      ),
    );

  const resolveCwd = (input: {
    readonly projectId?: ProjectId | undefined;
    readonly cwd?: string | undefined;
  }) =>
    input.cwd !== undefined
      ? Effect.succeed<string | null>(input.cwd)
      : input.projectId !== undefined
        ? projectRoot(input.projectId)
        : Effect.succeed<string | null>(null);

  const usageWindowsFor = (instanceId: ProviderInstanceId) =>
    Option.match(providerRegistry, {
      onNone: () => Effect.succeed([]),
      onSome: (registry) =>
        registry.getProviders.pipe(
          Effect.map(
            (providers) =>
              providers.find((provider) => provider.instanceId === instanceId)?.usageLimits
                ?.windows ?? [],
          ),
        ),
    });

  const adviceFor = Effect.fn("ClaudeCloudService.adviceFor")(function* (input: {
    readonly settings: ClaudeCloudAddonSettings;
    readonly instanceId: ProviderInstanceId | null;
    readonly account: ClaudeCloudAccountStatus | null;
    readonly blockers: ReadonlyArray<ClaudeCloudBlocker>;
  }) {
    return claudeCloudOffloadAdvice({
      policy: input.settings.offloadPolicy,
      hostPower: Option.isSome(backgroundPolicy)
        ? (yield* backgroundPolicy.value.snapshot).hostPower
        : null,
      hostLoad: Option.isSome(hostResources)
        ? yield* hostResources.value.readPressure.pipe(
            Effect.timeout("1 second"),
            Effect.orElseSucceed(() => null),
          )
        : null,
      usageWindows: input.instanceId === null ? [] : yield* usageWindowsFor(input.instanceId),
      account: input.account,
      blockers: input.blockers,
    }) satisfies ClaudeCloudOffloadAdvice;
  });

  /** The account a launch would use, from cached checks only, so status never runs the CLI. */
  const likelyInstance = Effect.fn("ClaudeCloudService.likelyInstance")(function* (
    settings: ClaudeCloudAddonSettings,
  ) {
    const cache = yield* Ref.get(accountCache);
    const candidates =
      settings.defaultInstanceId === null
        ? yield* pickableInstances
        : (yield* claudeInstances).filter(
            (instance) => instance.instanceId === settings.defaultInstanceId,
          );
    const ready = candidates.find((instance) => cache.get(instance.instanceId)?.status.ready);
    const instance = ready ?? candidates[0];
    return instance === undefined
      ? { instanceId: null, account: null }
      : {
          instanceId: instance.instanceId,
          account: cache.get(instance.instanceId)?.status ?? null,
        };
  });

  const getStatus = Effect.fn("ClaudeCloudService.getStatus")(function* (options?: {
    readonly refresh?: boolean;
    readonly projectId?: ProjectId;
    readonly cwd?: string;
  }) {
    const enabled = yield* addons.isEnabled(CLAUDE_CLOUD_ADDON_ID);
    const settings = yield* readSettings;
    if (!enabled) {
      return {
        enabled,
        settings,
        instances: [],
        accounts: [],
        sessions: [],
      } satisfies ClaudeCloudStatus;
    }
    const instances = yield* claudeInstances;
    const accounts =
      options?.refresh === true
        ? yield* Effect.forEach(instances, (instance) => accountStatus(instance, true), {
            concurrency: "unbounded",
          })
        : [...(yield* Ref.get(accountCache)).values()].map((entry) => entry.status);
    const sessions = yield* listSessions(options?.projectId);
    const likely = yield* likelyInstance(settings);
    const cwd =
      options?.cwd ??
      (options?.projectId === undefined
        ? null
        : yield* projectRoot(options.projectId).pipe(Effect.orElseSucceed(() => null)));
    const advice = yield* adviceFor({
      settings,
      instanceId: likely.instanceId,
      account:
        accounts.find((account) => account.instanceId === likely.instanceId) ?? likely.account,
      blockers:
        cwd === null
          ? likely.instanceId === null
            ? ["account_not_ready"]
            : []
          : blockersFor(yield* repositoryState(cwd)),
    });
    return {
      enabled,
      settings,
      advice,
      instances: instances.map(({ instanceId, displayName }) => ({ instanceId, displayName })),
      accounts,
      sessions,
    } satisfies ClaudeCloudStatus;
  });

  /**
   * A turn's live advice line. Repository checks run only once the machine's state says prefer
   * the cloud, and only the two that block a launch, so a calm turn spawns no git.
   */
  const turnContext = Effect.fn("ClaudeCloudService.turnContext")(function* (
    target: ClaudeCloudTurnTarget,
  ) {
    const { enabled, settings } = snapshot;
    if (!enabled || settings.agentDelegationMode === "off") return "";
    const likely = yield* likelyInstance(settings);
    const base = { settings, instanceId: likely.instanceId, account: likely.account };
    const machine = yield* adviceFor({
      ...base,
      blockers: likely.instanceId === null ? ["account_not_ready"] : [],
    });
    if (machine.level !== "prefer_cloud") return "";
    const cwd =
      target.cwd ?? (yield* projectRoot(target.projectId).pipe(Effect.orElseSucceed(() => null)));
    if (cwd === null) return "";
    const [remote, branch] = yield* Effect.all(
      [
        gitOut(cwd, ["remote", "get-url", "origin"], 2_000),
        gitOut(cwd, ["rev-parse", "--abbrev-ref", "HEAD"], 2_000),
      ],
      { concurrency: "unbounded" },
    );
    const blockers: Array<ClaudeCloudBlocker> = [];
    if (remote === null || !isGithubRemote(remote)) blockers.push("no_github_remote");
    if (branch === null || branch === "HEAD") blockers.push("detached_head");
    return claudeCloudTurnAdviceLine(
      blockers.length === 0 ? machine : yield* adviceFor({ ...base, blockers }),
      settings,
    );
  });
  yield* Effect.acquireRelease(
    Effect.sync(() =>
      registerClaudeCloudTurnContext((target) =>
        turnContext(target).pipe(Effect.orElseSucceed(() => "")),
      ),
    ),
    () => Effect.sync(() => registerClaudeCloudTurnContext(null)),
  );

  const updateSettings = Effect.fn("ClaudeCloudService.updateSettings")(function* (
    patch: ClaudeCloudSettingsPatch,
  ) {
    const current = yield* requireEnabled;
    // Both keys are written together so older clients that only know the mode stay in step.
    const offloadPolicy =
      patch.offloadPolicy ??
      (patch.agentDelegationMode === undefined ||
      claudeCloudDelegationModeForPolicy(current.offloadPolicy) === patch.agentDelegationMode
        ? undefined
        : claudeCloudPolicyForDelegationMode(patch.agentDelegationMode));
    const config = yield* addons
      .updateConfig(CLAUDE_CLOUD_ADDON_ID, {
        ...(patch.defaultInstanceId === undefined
          ? {}
          : { defaultInstanceId: patch.defaultInstanceId }),
        ...(offloadPolicy === undefined
          ? {}
          : {
              offloadPolicy,
              agentDelegationMode: claudeCloudDelegationModeForPolicy(offloadPolicy),
            }),
        ...(patch.delegationRules === undefined ? {} : { delegationRules: patch.delegationRules }),
        ...(patch.autoPushBeforeLaunch === undefined
          ? {}
          : { autoPushBeforeLaunch: patch.autoPushBeforeLaunch }),
        ...(patch.permissionLevel === undefined ? {} : { permissionLevel: patch.permissionLevel }),
        ...(patch.fullAccess === undefined ? {} : { fullAccess: patch.fullAccess }),
        ...(patch.promptAnswering === undefined ? {} : { promptAnswering: patch.promptAnswering }),
      })
      .pipe(
        Effect.mapError(
          (error) =>
            new ClaudeCloudError({
              code: "invalid_request",
              message: error.detail ?? error.reason,
            }),
        ),
      );
    return claudeCloudSettingsFromConfig(config);
  });

  const checkEligibility = Effect.fn("ClaudeCloudService.checkEligibility")(function* (input: {
    readonly instanceId?: ProviderInstanceId;
    readonly projectId?: ProjectId;
    readonly cwd?: string;
  }) {
    const settings = yield* requireEnabled;
    const { account } = yield* resolveInstance(input.instanceId, settings);
    const cwd = yield* resolveCwd(input);
    const repository = cwd === null ? null : yield* repositoryState(cwd);
    const blockers = blockersFor(repository);
    if (!account.ready) blockers.unshift("account_not_ready");
    return {
      account,
      repository,
      blockers,
      warnings: warningsFor(repository),
    } satisfies ClaudeCloudEligibility;
  });

  /** A user launching from a chat starts from that chat's checkout and reports back to it. */
  const launchSource = Effect.fn("ClaudeCloudService.launchSource")(function* (
    input: ClaudeCloudLaunchInput,
  ) {
    const plain = {
      projectId: input.projectId,
      cwd: input.cwd,
      sourceThreadId: input.sourceThreadId,
    };
    if (input.threadId === undefined || input.sourceThreadId !== undefined) return plain;
    const shell = yield* threads
      .getThreadShell(input.threadId)
      .pipe(Effect.orElseSucceed(() => null));
    if (shell === null) {
      return yield* fail("invalid_request", `Thread "${input.threadId}" was not found.`);
    }
    const projectId = input.projectId ?? shell.projectId;
    const ownCheckout = projectId === shell.projectId && shell.worktreePath !== null;
    return {
      projectId,
      cwd: input.cwd ?? (ownCheckout ? shell.worktreePath : null) ?? undefined,
      sourceThreadId: shell.id,
    };
  });

  interface RemoteLaunchInput {
    readonly instance: ClaudeInstance;
    readonly cwd: string;
    readonly title: string;
    readonly prompt: string;
    /** The CLI's own `--permission-mode` value. */
    readonly permissionMode: string;
    readonly model?: string | undefined;
    readonly effort?: string | undefined;
  }

  /** Pushes if asked, then starts a remote session with the CLI and returns its id. */
  const launchRemote = Effect.fn("ClaudeCloudService.launchRemote")(function* (
    input: RemoteLaunchInput & { readonly push: boolean },
  ) {
    const repository = yield* repositoryState(input.cwd);
    const blockers = blockersFor(repository);
    if (blockers.includes("no_github_remote")) {
      return yield* fail(
        "not_eligible",
        "This repository has no GitHub `origin` remote, which Claude Cloud clones from.",
      );
    }
    if (blockers.includes("detached_head")) {
      return yield* fail(
        "not_eligible",
        "Check out a branch first; Claude Cloud starts from a pushed branch.",
      );
    }
    let pushed = false;
    if (blockers.includes("unpushed_commits")) {
      if (!input.push) {
        return yield* fail(
          "not_eligible",
          `Branch ${repository.branch} has ${repository.hasUpstream ? `${repository.aheadCount} unpushed commit(s)` : "never been pushed"}. Push it, or launch with pushFirst.`,
        );
      }
      const push = yield* runner
        .exec({
          command: "git",
          args: ["push", "-u", "origin", "HEAD"],
          cwd: input.cwd,
          env: process.env,
          timeoutMs: PUSH_TIMEOUT_MS,
        })
        .pipe(
          Effect.mapError(
            (error) => new ClaudeCloudError({ code: "cli_failed", message: error.message }),
          ),
        );
      if (push.exitCode !== 0) {
        return yield* fail("cli_failed", `git push failed: ${tail(push.stderr || push.stdout)}`);
      }
      pushed = true;
    }
    return { sessionId: yield* startRemote(input), repository, pushed };
  });

  /** Starts a remote session on the checkout's branch with the CLI and returns its id. */
  const startRemote = Effect.fn("ClaudeCloudService.startRemote")(function* (
    input: RemoteLaunchInput,
  ) {
    const launch = yield* instanceLaunch(input.instance);
    const run = yield* runner
      .runPty({
        command: launch.command,
        // `--cloud` takes the task as its own value; a positional prompt is rejected. The mode only
        // reaches the session here: follow-ups through `-p --cloud <id>` ignore it.
        args: [
          "-n",
          input.title,
          "--permission-mode",
          input.permissionMode,
          ...(input.model === undefined ? [] : ["--model", input.model]),
          ...(input.effort === undefined ? [] : ["--effort", input.effort]),
          // One argument, so a prompt that opens with a dash isn't read as an option.
          `--cloud=${input.prompt}`,
        ],
        cwd: input.cwd,
        env: launch.env,
        timeoutMs: LAUNCH_TIMEOUT_MS,
        match: findLaunchedSessionId,
        // Matter already runs Claude in this project; the folder-trust prompt defaults to yes.
        answers: CLAUDE_CLOUD_TRUST_ANSWERS,
      })
      .pipe(
        Effect.mapError(
          (error) => new ClaudeCloudError({ code: "cli_failed", message: error.message }),
        ),
      );
    if (run.match === null) {
      return yield* fail(
        run.timedOut ? "launch_timeout" : "cli_failed",
        `claude --cloud did not report a session${run.timedOut ? " in time" : ""}. Last output: ${tail(run.output) || "(none)"}`,
      );
    }
    return run.match;
  });

  const launchForThread = Effect.fn("ClaudeCloudService.launchForThread")(function* (
    input: ClaudeCloudThreadLaunchInput,
  ) {
    const settings = yield* requireEnabled;
    const { instance, account } = yield* resolveInstance(input.instanceId, settings);
    yield* requireReadyAccount(account);
    const prepared = yield* prepareBranch(input.cwd, settings.autoPushBeforeLaunch);
    const sessionId = yield* startRemote({
      ...input,
      instance,
      title: input.title ?? defaultTitle(input.prompt),
    });
    return { sessionId, note: claudeCloudLeftOutNote(prepared) };
  });

  const prepareBranch = Effect.fn("ClaudeCloudService.prepareBranch")(function* (
    cwd: string,
    mayPush: boolean,
  ) {
    const { githubRemote, branch, dirty } = yield* repositoryState(cwd);
    if (githubRemote === null) {
      return yield* fail(
        "not_eligible",
        "This repository has no GitHub `origin` remote, which Claude Cloud clones from.",
      );
    }
    if (branch === null) {
      return yield* fail(
        "not_eligible",
        "Check out a branch first; Claude Cloud starts from a pushed branch.",
      );
    }
    const { commit, leftOut } = yield* prepareClaudeCloudBranch({
      branch,
      mayPush,
      git: (args) =>
        runner.exec({ command: "git", args, cwd, env: process.env, timeoutMs: PUSH_TIMEOUT_MS }),
    }).pipe(
      Effect.mapError(
        (error) =>
          new ClaudeCloudError({
            code: "code" in error ? error.code : "cli_failed",
            message: error.message,
          }),
      ),
    );
    return { branch, commit, dirty, leftOut };
  });

  const prepareThreadBranch = Effect.fn("ClaudeCloudService.prepareThreadBranch")(function* (
    cwd: string,
  ) {
    const settings = yield* requireEnabled;
    return yield* prepareBranch(cwd, settings.autoPushBeforeLaunch);
  });

  const prepareAgentLaunch = Effect.fn("ClaudeCloudService.prepareAgentLaunch")(function* (
    input: ClaudeCloudAgentLaunch,
  ) {
    const settings = yield* requireEnabled;
    yield* requireAgentConsent(input, settings);
    const { instance, account } = yield* resolveInstance(input.instanceId, settings);
    yield* requireReadyAccount(account);
    yield* requireAgentUsage(input, instance.instanceId);
    const cwd = yield* resolveCwd(input);
    if (cwd !== null && input.pushFirst === true) yield* prepareBranch(cwd, true);
    return {
      instanceId: instance.instanceId,
      runtimeMode:
        settings.permissionLevel === "auto" && settings.fullAccess === true
          ? ("full-access" as const)
          : settings.permissionLevel,
    };
  });

  /** The user's own rules for agents: delegation off, ask first, or give a reason. */
  const requireAgentConsent = Effect.fn("ClaudeCloudService.requireAgentConsent")(function* (
    input: { readonly userApproved?: boolean | undefined; readonly reason?: string | undefined },
    settings: ClaudeCloudAddonSettings,
  ) {
    if (settings.agentDelegationMode === "off") {
      return yield* fail(
        "delegation_off",
        "The user turned off agent delegation to Claude Cloud. Run the work locally, or ask the user to launch it.",
      );
    }
    if (settings.agentDelegationMode === "ask" && input.userApproved !== true) {
      return yield* fail(
        "approval_required",
        "The user wants to be asked before work goes to Claude Cloud. Ask them, then call again with userApproved: true.",
      );
    }
    if (settings.delegationRules.trim() !== "" && (input.reason?.trim() ?? "") === "") {
      return yield* fail(
        "reason_required",
        `Give a reason that fits the user's delegation rules: ${settings.delegationRules.trim()}`,
      );
    }
  });

  const requireAgentUsage = Effect.fn("ClaudeCloudService.requireAgentUsage")(function* (
    input: { readonly userApproved?: boolean | undefined },
    instanceId: ProviderInstanceId,
  ) {
    if (input.userApproved === true) return;
    const limits = usageLimitReasons(yield* usageWindowsFor(instanceId));
    if (limits.length > 0) {
      return yield* fail(
        "usage_limit",
        `${limits.join("; ")}. Run the work locally, or ask the user and call again with userApproved: true.`,
      );
    }
  });

  const launchSession = Effect.fn("ClaudeCloudService.launchSession")(function* (
    input: ClaudeCloudLaunchInput,
  ) {
    const settings = yield* requireEnabled;
    if (input.createdBy === "agent") yield* requireAgentConsent(input, settings);
    const source = yield* launchSource(input);
    const { instance, account } = yield* resolveInstance(input.instanceId, settings);
    yield* requireReadyAccount(account);
    if (input.createdBy === "agent") yield* requireAgentUsage(input, instance.instanceId);
    const cwd = yield* resolveCwd(source);
    if (cwd === null) {
      return yield* fail(
        "invalid_request",
        "Pass a projectId: cloud sessions start from a GitHub repository.",
      );
    }
    const title = input.title ?? defaultTitle(input.prompt);
    const permissionLevel = input.permissionLevel ?? settings.permissionLevel;
    const fullAccess =
      permissionLevel === "auto" &&
      (input.fullAccess ?? (input.permissionLevel === undefined && settings.fullAccess === true));
    const { sessionId, repository, pushed } = yield* launchRemote({
      instance,
      cwd,
      title,
      prompt: input.prompt,
      permissionMode: CLAUDE_CLOUD_CLI_PERMISSION_MODE[permissionLevel],
      model: input.model,
      effort: input.effort,
      push: input.pushFirst === true || settings.autoPushBeforeLaunch,
    });
    const session: TrackedClaudeCloudSession = {
      id: sessionId,
      url: claudeCloudSessionUrl(sessionId),
      title,
      promptPreview: preview(input.prompt),
      instanceId: instance.instanceId,
      projectId: source.projectId ?? null,
      cwd,
      branch: repository.branch,
      createdBy: input.createdBy,
      sourceThreadId: source.sourceThreadId ?? null,
      reason: input.reason?.trim() || null,
      createdAt: yield* nowIso,
      lastMessageAt: null,
      lastReplyPreview: null,
      teleportedThreadId: null,
      teleportedWorktreePath: null,
      ...(fullAccess ? { fullAccess: true } : {}),
    };
    yield* updateSessions((sessions) => [
      session,
      ...sessions.filter((entry) => entry.id !== session.id),
    ]);
    return { session, pushed, warnings: warningsFor(repository) } satisfies ClaudeCloudLaunchResult;
  });

  const requireSessionRef = (ref: string) => {
    const id = parseClaudeCloudSessionRef(ref);
    return id === null
      ? fail("invalid_request", "Pass a cse_… or session_… id, or a claude.ai/code link.")
      : Effect.succeed(id);
  };

  const sendFollowUp = Effect.fn("ClaudeCloudService.sendFollowUp")(function* (input: {
    readonly sessionId: string;
    readonly prompt: string;
    readonly instanceId?: ProviderInstanceId;
  }) {
    const settings = yield* requireEnabled;
    const id = yield* requireSessionRef(input.sessionId);
    const tracked = (yield* loadSessions).find((session) => session.id === id);
    const { instance, account } = yield* resolveInstance(
      input.instanceId ?? tracked?.instanceId,
      settings,
    );
    yield* requireReadyAccount(account);
    const launch = yield* instanceLaunch(instance);
    const result = yield* runner
      .exec({
        command: launch.command,
        args: ["-p", "--cloud", id, "--output-format", "json", "--", input.prompt],
        cwd: tracked?.cwd ?? home,
        env: launch.env,
        timeoutMs: FOLLOW_UP_TIMEOUT_MS,
      })
      .pipe(
        Effect.mapError(
          (error) => new ClaudeCloudError({ code: "cli_failed", message: error.message }),
        ),
      );
    const parsed = parseCliJson(result.stdout);
    const body = Option.getOrUndefined(parsed);
    const error =
      body?.ok === false || body?.is_error === true
        ? (body.error ?? body.errors?.join("; ") ?? "The cloud session refused the message.")
        : result.exitCode !== 0
          ? tail(result.stderr || result.stdout) || `claude exited with ${result.exitCode}`
          : null;
    if (error !== null) {
      return yield* fail(/not found/i.test(error) ? "not_found" : "cli_failed", error);
    }
    const reply = body?.result ?? body?.reply ?? body?.message ?? null;
    if (tracked !== undefined) {
      yield* patchSession(id, {
        lastMessageAt: yield* nowIso,
        lastReplyPreview: reply === null ? tracked.lastReplyPreview : preview(reply),
        // A follow-up starts a new run, so its end is reported again.
        reportedState: null,
      });
      yield* withdrawQueuedReportsOf(id);
    }
    return { sessionId: id, reply } satisfies ClaudeCloudFollowUpResult;
  });

  const teleportToWorktree = Effect.fn("ClaudeCloudService.teleportToWorktree")(function* (input: {
    readonly sessionId: string;
    readonly projectId: ProjectId;
    readonly instanceId?: ProviderInstanceId;
    readonly prompt?: string;
  }) {
    const settings = yield* requireEnabled;
    const id = yield* requireSessionRef(input.sessionId);
    const tracked = (yield* loadSessions).find((session) => session.id === id);
    const { instance, account } = yield* resolveInstance(
      input.instanceId ?? tracked?.instanceId,
      settings,
    );
    yield* requireReadyAccount(account);
    const root = yield* projectRoot(input.projectId);
    const base = yield* gitOut(root, ["rev-parse", "--abbrev-ref", "HEAD"]);
    if (base === null || base === "HEAD") {
      return yield* fail(
        "not_eligible",
        "The project's checkout has no branch to start a worktree from.",
      );
    }
    const suffix = (yield* random.uuidV4()).slice(0, 8);
    // --teleport refuses a dirty tree, so it always runs in a fresh worktree.
    const created = yield* git
      .createWorktree({
        cwd: root,
        refName: GitRefName.make(base),
        newRefName: GitRefName.make(`claude-cloud/${id.slice(0, 24)}-${suffix}`),
        path: null,
      })
      .pipe(
        Effect.mapError(
          (error) => new ClaudeCloudError({ code: "teleport_failed", message: error.message }),
        ),
      );
    const worktreePath = created.worktree.path;
    const launch = yield* instanceLaunch(instance);
    const result = yield* runner
      .exec({
        command: launch.command,
        args: [
          "--teleport",
          id,
          "-p",
          input.prompt ?? DEFAULT_TELEPORT_PROMPT,
          "--output-format",
          "json",
        ],
        cwd: worktreePath,
        env: launch.env,
        timeoutMs: TELEPORT_TIMEOUT_MS,
      })
      .pipe(
        Effect.mapError(
          (error) => new ClaudeCloudError({ code: "teleport_failed", message: error.message }),
        ),
      );
    const body = Option.getOrUndefined(parseCliJson(result.stdout));
    if (result.exitCode !== 0 || body?.is_error === true || body?.ok === false) {
      const detail =
        body?.error ??
        body?.errors?.join("; ") ??
        (tail(result.stderr || result.stdout) || "unknown error");
      return yield* fail(
        /not found/i.test(detail) ? "not_found" : "teleport_failed",
        `Teleport failed in ${worktreePath}: ${detail}`,
      );
    }
    const branch = yield* gitOut(worktreePath, ["rev-parse", "--abbrev-ref", "HEAD"]);
    yield* importer.importRecentAgentThreads({ projectId: input.projectId }).pipe(
      Effect.tapError((error) => Effect.logWarning("Claude Cloud teleport import failed.", error)),
      Effect.ignore,
    );
    const localSessionId = body?.session_id;
    const candidate =
      localSessionId === undefined
        ? null
        : ThreadId.make(`import:${instance.instanceId}:${localSessionId}`);
    const shell =
      candidate === null
        ? null
        : yield* threads.getThreadShell(candidate).pipe(Effect.orElseSucceed(() => null));
    const threadId = shell === null || shell === undefined ? null : candidate;
    if (threadId !== null) {
      // Imports arrive archived; a teleported session is live work.
      yield* threads
        .dispatch({
          type: "thread.unsettle",
          commandId: CommandId.make(`claude-cloud:${yield* random.uuidV4()}`),
          threadId,
          reason: "user",
        })
        .pipe(Effect.ignore);
    }
    if (tracked !== undefined) {
      yield* patchSession(id, {
        teleportedThreadId: threadId,
        teleportedWorktreePath: worktreePath,
      });
    }
    return {
      sessionId: id,
      worktreePath,
      branch: branch === null || branch === "HEAD" ? null : branch,
      threadId,
    } satisfies ClaudeCloudTeleportResult;
  });

  const listSessions = Effect.fn("ClaudeCloudService.listSessions")(function* (
    projectId?: ProjectId,
  ) {
    const sessions = yield* loadSessions;
    return projectId === undefined
      ? sessions
      : sessions.filter((session) => session.projectId === projectId);
  });

  const forgetSession = Effect.fn("ClaudeCloudService.forgetSession")(function* (ref: string) {
    const id = parseClaudeCloudSessionRef(ref) ?? ref;
    const before = yield* loadSessions;
    if (!before.some((session) => session.id === id)) return false;
    yield* updateSessions((sessions) => sessions.filter((session) => session.id !== id));
    return true;
  });

  const withdrawQueuedReportsOf = Effect.fn("ClaudeCloudService.withdrawQueuedReportsOf")(
    function* (sessionId: string) {
      const sessions = yield* loadSessions.pipe(Effect.orElseSucceed(() => []));
      const tracked = sessions.find((session) => session.id === sessionId);
      const threadId = tracked?.sourceThreadId ?? null;
      if (threadId !== null) yield* withdrawQueuedReports(threads, threadId, sessionId);
    },
  );

  const recordReportedState = (sessionId: string, state: ClaudeCloudSessionState | null) =>
    patchSession(sessionId, { reportedState: state }).pipe(Effect.asVoid);

  const listClaudeAccounts = Effect.fn("ClaudeCloudService.listClaudeAccounts")(
    function* (options?: { readonly refresh?: boolean }) {
      yield* requireEnabled;
      const instances = yield* claudeInstances;
      return yield* Effect.forEach(
        instances,
        (instance) =>
          Effect.gen(function* () {
            const [account, launch] = yield* Effect.all(
              [accountStatus(instance, options?.refresh === true), cachedInstanceLaunch(instance)],
              { concurrency: "unbounded" },
            );
            return {
              instanceId: instance.instanceId,
              displayName: instance.displayName,
              account,
              command: launch.command,
              env: launch.env,
              configDir: launch.configDir,
              resolvedHomePath: launch.resolvedHomePath,
            } satisfies ClaudeCloudAccountLaunch;
          }),
        { concurrency: "unbounded" },
      );
    },
  );

  const currentSettings = Effect.gen(function* () {
    return {
      enabled: yield* addons.isEnabled(CLAUDE_CLOUD_ADDON_ID),
      settings: yield* readSettings,
    };
  });

  const updateTrackedSession = (
    sessionId: string,
    update: (session: TrackedClaudeCloudSession) => TrackedClaudeCloudSession,
  ) =>
    updateSessions((sessions) =>
      sessions.map((session) => (session.id === sessionId ? update(session) : session)),
    ).pipe(Effect.map((sessions) => sessions.some((session) => session.id === sessionId)));

  const agentToolsListed = Effect.gen(function* () {
    if (!(yield* addons.isEnabled(CLAUDE_CLOUD_ADDON_ID))) return false;
    return (yield* readSettings).agentDelegationMode !== "off";
  });

  // Never probes the CLI here: this runs whenever a client loads the add-on list.
  const addonStatus = Effect.gen(function* () {
    const accounts = [...(yield* Ref.get(accountCache)).values()].map((entry) => entry.status);
    if (accounts.length === 0) {
      return {
        kind: "enabled_unconfigured",
        detail: "Check your Claude accounts in Settings → Bots and add-ons.",
      } satisfies AddonRuntimeStatus;
    }
    if (accounts.some((account) => account.ready))
      return { kind: "connected" } satisfies AddonRuntimeStatus;
    return {
      kind: "auth_required",
      detail: "No Claude instance has a claude.ai login that can run cloud sessions.",
      action: { kind: "sign-in" },
    } satisfies AddonRuntimeStatus;
  });

  return ClaudeCloudService.of({
    agentToolsListed,
    addonStatus,
    getStatus,
    updateSettings,
    checkEligibility,
    launchSession,
    launchForThread,
    prepareThreadBranch,
    prepareAgentLaunch,
    sendFollowUp,
    teleportToWorktree,
    listSessions,
    forgetSession,
    withdrawQueuedReports: withdrawQueuedReportsOf,
    recordReportedState,
    listClaudeAccounts,
    currentSettings,
    updateTrackedSession,
  });
});

const layer = Layer.effect(ClaudeCloudService, make);

/**
 * The service with its real runner. One reference for every user (HTTP routes and /mcp), so
 * layer memoization builds it, and registers its agent instructions, once.
 */
export const layerWithRunner = layer.pipe(
  Layer.provide(ClaudeCloudRunner.layer),
  Layer.provide(AddonConfigService.layer),
);
