import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { ClaudeSettings } from "@t3tools/contracts/settings";
import { expandHomePath } from "@t3tools/provider-core/server/pathExpansion";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { resolveSpawnCommand } from "@t3tools/shared/shell";
import * as Context from "effect/Context";
import { mayUsePaidOverage } from "@t3tools/shared/usageLimits";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import {
  hasClaudeManagedMcpConfig,
  makeClaudeEnvironment,
  mergeClaudeProcessEnvironment,
} from "../../provider/Drivers/ClaudeHome.ts";
import { readClaudeUserSettings } from "../../provider/Drivers/ClaudeSkills.ts";
import * as ProviderInstanceRegistry from "../../provider/ProviderInstanceRegistry.ts";
import { deriveProviderInstanceConfigMap } from "../../provider/ProviderInstanceRegistryHydration.ts";
import * as ProviderRegistry from "../../provider/ProviderRegistry.ts";
import * as ServerSettings from "../../serverSettings.ts";
import {
  predictionRoutes,
  type PredictionRoute,
  type PredictionRouteTier,
} from "./predictionPolicy.ts";

/** One stateless call: Claude gets the system prompt and a JSON schema, Codex one combined prompt. */
export interface MatterOneShotTask {
  readonly systemPrompt: string;
  readonly prompt: string;
  /** The answer's JSON schema, already serialized. */
  readonly jsonSchema: string;
  /** Codex's text generation has no system prompt or schema, so it reads this instead. */
  readonly codexPrompt: string;
}

export class MatterPredictionRunError extends Schema.TaggedError<MatterPredictionRunError>()(
  "MatterPredictionRunError",
  {
    routeKind: Schema.Literals(["claude", "codex"]),
    instanceId: ProviderInstanceId,
    stage: Schema.Literals(["setup", "spawn", "exit", "output"]),
    /** What the CLI said went wrong, such as "Not logged in". */
    detail: Schema.optional(Schema.String),
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    const failure = `The ${this.routeKind} prediction on ${this.instanceId} failed at ${this.stage}`;
    return this.detail === undefined ? `${failure}.` : `${failure}: ${this.detail}`;
  }
}

// `--setting-sources ""` keeps the user's settings file out, so the keys that sign Claude in
// (a gateway's endpoint and `apiKeyHelper`, say) come back through `--settings`.
const SIGN_IN_SETTINGS: ReadonlySet<string> = new Set([
  "env",
  "apiKeyHelper",
  "awsAuthRefresh",
  "awsCredentialExport",
  "gcpAuthRefresh",
  "forceLoginMethod",
  "forceLoginOrgUUID",
]);

const predictionSettings = (userSettings: Record<string, unknown> | undefined) => ({
  ...Object.fromEntries(
    Object.entries(userSettings ?? {}).filter(([key]) => SIGN_IN_SETTINGS.has(key)),
  ),
  disableAllHooks: true,
});

/**
 * Runs one stateless model call (composer predictions, thread recaps); callers own timing,
 * caching and clean-up.
 */
export class MatterPredictionRunner extends Context.Service<
  MatterPredictionRunner,
  {
    readonly routes: (input: {
      readonly threadInstanceId: ProviderInstanceId | null;
      readonly tier?: PredictionRouteTier | undefined;
    }) => Effect.Effect<ReadonlyArray<PredictionRoute>>;
    /** The model's raw answer for the sanitizer. Interrupting it kills the CLI process. */
    readonly run: (input: {
      readonly route: PredictionRoute;
      readonly threadId: ThreadId;
      readonly task: MatterOneShotTask;
    }) => Effect.Effect<unknown, MatterPredictionRunError>;
  }
>()("t3/matter/composerPredictions/MatterPredictionRunner") {}

const decodeClaudeSettings = Schema.decodeUnknownOption(ClaudeSettings);
const decodeJson = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown));
const ClaudeResult = Schema.Struct({
  is_error: Schema.optional(Schema.Boolean),
  structured_output: Schema.optional(Schema.Unknown),
  result: Schema.optional(Schema.String),
});
const decodeClaudeResult = Schema.decodeUnknownOption(ClaudeResult);
const encodeJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

const DETAIL_LIMIT = 300;

/** Claude reports its own errors as the JSON result; stderr may hold only wrapper notices. */
function claudeFailureDetail(stdout: string, stderr: string): string | undefined {
  const reported = decodeJson(stdout).pipe(
    Option.flatMap(decodeClaudeResult),
    Option.filter((result) => result.is_error === true),
    Option.flatMap((result) => Option.fromNullishOr(result.result)),
  );
  const detail = Option.getOrElse(reported, () => stderr).trim();
  return detail.length === 0 ? undefined : detail.slice(-DETAIL_LIMIT);
}

const make = Effect.gen(function* () {
  const settingsService = yield* ServerSettings.ServerSettingsService;
  const providerRegistry = yield* ProviderRegistry.ProviderRegistry;
  const instanceRegistry = yield* ProviderInstanceRegistry.ProviderInstanceRegistry;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const fileSystem = yield* FileSystem.FileSystem;
  const services = yield* Effect.context<FileSystem.FileSystem | Path.Path>();

  const readSettings = settingsService.getSettings.pipe(Effect.option);

  const routes = Effect.fn("MatterPredictionRunner.routes")(function* (input: {
    readonly threadInstanceId: ProviderInstanceId | null;
    readonly tier?: PredictionRouteTier | undefined;
  }) {
    const settings = yield* readSettings;
    if (Option.isNone(settings)) return [];
    const configs = deriveProviderInstanceConfigMap(settings.value);
    // A secret-backed variable the predictor cannot read would fall back to another login.
    const unreadableInstanceIds = new Set(
      Object.entries(configs)
        .filter(([, config]) =>
          (config.environment ?? []).some((variable) => typeof variable.value !== "string"),
        )
        .map(([instanceId]) => ProviderInstanceId.make(instanceId)),
    );
    return predictionRoutes({
      providers: yield* providerRegistry.getProviders,
      threadInstanceId: input.threadInstanceId,
      excludedInstanceIds: settings.value.fallbackExcludedInstanceIds,
      unreadableInstanceIds,
      tier: input.tier,
      mayUsePaidOverage: (instanceId) => mayUsePaidOverage(settings.value, instanceId),
      nowMs: DateTime.toEpochMillis(yield* DateTime.now),
    });
  });

  const fail = (
    route: PredictionRoute,
    stage: MatterPredictionRunError["stage"],
    cause?: unknown,
    detail?: string,
  ) =>
    new MatterPredictionRunError({
      routeKind: route.kind,
      instanceId: route.instanceId,
      stage,
      ...(detail === undefined ? {} : { detail }),
      ...(cause === undefined ? {} : { cause }),
    });

  const collect = <E>(stream: Stream.Stream<Uint8Array, E>) =>
    stream.pipe(
      Stream.decodeText(),
      Stream.runFold(
        () => "",
        (acc, chunk) => acc + chunk,
      ),
    );

  const runClaude = Effect.fn("MatterPredictionRunner.runClaude")(
    function* (route: PredictionRoute, task: MatterOneShotTask) {
      const settings = yield* readSettings;
      const config = Option.isSome(settings)
        ? deriveProviderInstanceConfigMap(settings.value)[route.instanceId]
        : undefined;
      if (config === undefined) return yield* fail(route, "setup");
      const claudeConfig = Option.getOrElse(decodeClaudeSettings(config.config ?? {}), () =>
        Option.getOrThrow(decodeClaudeSettings({})),
      );
      const processEnv = yield* mergeClaudeProcessEnvironment(
        claudeConfig,
        config.environment,
        process.env,
      );
      const env = yield* makeClaudeEnvironment(claudeConfig, processEnv);
      const binary = claudeConfig.binaryPath.trim();
      const command =
        binary.length > 0 ? expandHomePath(binary, yield* HostProcess.HomeDirectory) : "claude";
      // An empty folder keeps project CLAUDE.md files and settings out of the call.
      const cwd = yield* fileSystem
        .makeTempDirectoryScoped({ prefix: "matter-prediction-" })
        .pipe(Effect.mapError((cause) => fail(route, "setup", cause)));
      // A file keeps credentials in the user's settings out of the process list.
      const userSettings = yield* readClaudeUserSettings(claudeConfig, undefined, env);
      const settingsFile = yield* fileSystem
        .makeTempFileScoped({ prefix: "matter-prediction-settings-", suffix: ".json" })
        .pipe(
          Effect.tap((file) =>
            fileSystem.writeFileString(file, encodeJson(predictionSettings(userSettings))),
          ),
          Effect.mapError((cause) => fail(route, "setup", cause)),
        );
      const managedMcpConfig = yield* hasClaudeManagedMcpConfig();
      const spawnCommand = yield* resolveSpawnCommand(
        command,
        [
          "-p",
          "--setting-sources",
          "",
          ...(managedMcpConfig ? [] : ["--strict-mcp-config"]),
          "--no-session-persistence",
          "--tools",
          "",
          "--disable-slash-commands",
          "--permission-mode",
          "dontAsk",
          "--settings",
          settingsFile,
          "--system-prompt",
          task.systemPrompt,
          "--output-format",
          "json",
          "--json-schema",
          task.jsonSchema,
          "--model",
          route.model,
          "--effort",
          "low",
        ],
        { env },
      );
      // The prompt goes in on stdin, which then closes, so the CLI never waits for input.
      const child = yield* spawner
        .spawn(
          ChildProcess.make(spawnCommand.command, spawnCommand.args, {
            env,
            cwd,
            shell: spawnCommand.shell,
            stdin: { stream: Stream.encodeText(Stream.make(task.prompt)) },
            forceKillAfter: "1 second",
          }),
        )
        .pipe(Effect.mapError((cause) => fail(route, "spawn", cause)));
      const [stdout, stderr, exitCode] = yield* Effect.all(
        [collect(child.stdout), collect(child.stderr), child.exitCode],
        { concurrency: "unbounded" },
      ).pipe(Effect.mapError((cause) => fail(route, "exit", cause)));
      const result = decodeJson(stdout).pipe(Option.flatMap(decodeClaudeResult));
      if (exitCode !== 0 || Option.isNone(result) || result.value.is_error === true) {
        return yield* fail(
          route,
          exitCode !== 0 ? "exit" : "output",
          undefined,
          claudeFailureDetail(stdout, stderr),
        );
      }
      return result.value.structured_output ?? result.value.result ?? null;
    },
    Effect.scoped,
    Effect.provide(services),
  );

  const runCodex = Effect.fn("MatterPredictionRunner.runCodex")(function* (
    route: PredictionRoute,
    task: MatterOneShotTask,
  ) {
    const instance = yield* instanceRegistry.getInstance(route.instanceId);
    if (instance === undefined) return yield* fail(route, "setup");
    const cwd = yield* fileSystem
      .makeTempDirectoryScoped({ prefix: "matter-prediction-" })
      .pipe(Effect.mapError((cause) => fail(route, "setup", cause)));
    const generated = yield* instance.textGeneration
      .generateTranscriptionPostProcessing({
        cwd,
        prompt: task.codexPrompt,
        modelSelection: { instanceId: route.instanceId, model: route.model },
      })
      .pipe(Effect.mapError((cause) => fail(route, "output", cause)));
    return generated.transcription.trim().length === 0 ? null : generated.transcription;
  }, Effect.scoped);

  const run = Effect.fn("MatterPredictionRunner.run")(function* (input: {
    readonly route: PredictionRoute;
    readonly threadId: ThreadId;
    readonly task: MatterOneShotTask;
  }) {
    yield* Effect.annotateCurrentSpan({
      "matter.prediction.route": input.route.kind,
      "matter.prediction.instance_id": input.route.instanceId,
      "orchestration_v2.thread_id": input.threadId,
    });
    return input.route.kind === "claude"
      ? yield* runClaude(input.route, input.task)
      : yield* runCodex(input.route, input.task);
  });

  return MatterPredictionRunner.of({ routes, run });
});

export const layer = Layer.effect(MatterPredictionRunner, make);
