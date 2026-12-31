import { ProviderInstanceConfigMap } from "@t3tools/contracts/providerInstance";
import {
  DEFAULT_SERVER_SETTINGS,
  ServerSettingsPatch,
  type ServerSettings,
} from "@t3tools/contracts/settings";
import { isSecretReference } from "@t3tools/contracts/settingsSecretValue";
import { writeFileStringAtomically } from "@t3tools/shared/atomicWrite";
import { DEFAULT_KEYBINDINGS } from "@t3tools/shared/keybindings";
import { fromLenientJson } from "@t3tools/shared/schemaJson";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

import * as ServerConfig from "../../config.ts";
import * as Keybindings from "../../keybindings.ts";
import * as ServerSettingsService from "../../serverSettings.ts";
import { SECRET_REDACTED } from "../../settingsSecrets.ts";

/**
 * The settings that carry over: how someone likes the app to work, and their accounts. Everything
 * left out holds a sign-in or key, opens this computer to others, runs by itself, or names a
 * folder. `worktreesDirectory` most of all: sharing it would let Matter's cleanup remove
 * T3 Code's worktrees.
 */
const CARRIED_SETTINGS = [
  "addProjectBaseDirectory",
  "branchNameInstructions",
  "branchNamePrefix",
  "branchNamingMode",
  "defaultAutoPull",
  "defaultModelSelection",
  "defaultProjectScripts",
  "defaultRuntimeMode",
  "defaultThreadEnvMode",
  "disabledSkills",
  "fallbackModelSelection",
  "favorites",
  "ghqCloneLayout",
  "newWorktreesStartFromOrigin",
  "projectSettingsOverrides",
  "providerInstances",
  "providerModelPreferences",
  "pullRequestMergeMethod",
  "removeAgentCreditsOnMerge",
  "responseStreamingMode",
  "reviewGuideInstructions",
  "reviewGuideModelSelection",
  "reviewGuidesEnabled",
  "sidebarAutoSettleAfterDays",
  "sidebarAutoSettleKeepPullRequests",
  "snoozePresets",
  "sourceControlWriterModelSelection",
  "sourceControlWritingStyle",
  "textGenerationModelSelection",
  "threadTitleInstructions",
  "usageModelAliases",
  "usagePriceOverrides",
  "worktreeSubmodules",
] as const satisfies ReadonlyArray<keyof ServerSettings & keyof ServerSettingsPatch>;

/** Left out of a project's own overrides for the reasons above. */
const DROPPED_PROJECT_OVERRIDES = [
  "worktreeCleanup",
  "mcpServers",
  "continueThreadsAfterServerUpdate",
];

const decodeJsonObject = Schema.decodeUnknownEffect(
  fromLenientJson(Schema.Record(Schema.String, Schema.Unknown)),
);
const decodeJsonArray = Schema.decodeUnknownEffect(fromLenientJson(Schema.Array(Schema.Unknown)));
const decodePatch = Schema.decodeUnknownOption(ServerSettingsPatch);
const decodeProviderInstances = Schema.decodeUnknownOption(ProviderInstanceConfigMap);

/** A saved key, in any of the shapes a settings file holds one. */
const isSavedSecret = (value: unknown) => value === SECRET_REDACTED || isSecretReference(value);

function withoutSecrets(value: unknown): unknown {
  if (Array.isArray(value))
    return value.filter((entry) => !isSavedSecret(entry)).map(withoutSecrets);
  if (!Predicate.isObject(value)) return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([, entry]) => !isSavedSecret(entry))
      .map(([key, entry]) => [key, withoutSecrets(entry)]),
  );
}

function someString(value: unknown, matches: (text: string) => boolean): boolean {
  if (typeof value === "string") return matches(value);
  if (!Predicate.isObject(value) && !Array.isArray(value)) return false;
  return Object.values(value).some((entry) => someString(entry, matches));
}

/**
 * Accounts Matter doesn't have yet, without their saved keys. One that keeps its files in
 * T3 Code's folder stays behind, or running it here would write there.
 */
function carriedProviderInstances(
  source: unknown,
  current: ServerSettings["providerInstances"],
  isInT3Home: (text: string) => boolean,
): ServerSettings["providerInstances"] {
  if (!Predicate.isObject(source)) return current;
  const carried = Object.entries(source).flatMap(([id, entry]) => {
    if (Object.hasOwn(current, id) || someString(entry, isInT3Home)) return [];
    if (!Predicate.isObject(entry)) return [];
    const { environment, ...rest } = entry as Record<string, unknown>;
    const variables = Array.isArray(environment)
      ? environment.filter(
          (variable) =>
            Predicate.isObject(variable) &&
            (variable as { sensitive?: unknown }).sensitive !== true &&
            typeof (variable as { value?: unknown }).value === "string",
        )
      : [];
    const decoded = decodeProviderInstances({
      [id]: {
        ...(withoutSecrets(rest) as object),
        ...(variables.length > 0 ? { environment: variables } : {}),
      },
    });
    return Option.isSome(decoded) ? Object.entries(decoded.value) : [];
  });
  return { ...current, ...Object.fromEntries(carried) };
}

/** T3 Code's choices for every setting the user hasn't changed in Matter. */
function carriedSettingsPatch(
  source: Readonly<Record<string, unknown>>,
  current: ServerSettings,
  isInT3Home: (text: string) => boolean,
): ServerSettingsPatch {
  const patches: ServerSettingsPatch[] = [];
  for (const key of CARRIED_SETTINGS) {
    if (!Object.hasOwn(source, key)) continue;
    if (key === "providerInstances") {
      const instances = carriedProviderInstances(
        source[key],
        current.providerInstances,
        isInT3Home,
      );
      if (Object.keys(instances).length > Object.keys(current.providerInstances).length)
        patches.push({ providerInstances: instances });
      continue;
    }
    if (!Equal.equals(current[key], DEFAULT_SERVER_SETTINGS[key])) continue;
    const value =
      key === "projectSettingsOverrides" && Predicate.isObject(source[key])
        ? Object.fromEntries(
            Object.entries(source[key]).map(([id, overrides]) => [
              id,
              Predicate.isObject(overrides)
                ? Object.fromEntries(
                    Object.entries(overrides).filter(
                      ([name]) => !DROPPED_PROJECT_OVERRIDES.includes(name),
                    ),
                  )
                : overrides,
            ]),
          )
        : source[key];
    // One at a time, so a value this version can't read costs only itself.
    const decoded = decodePatch({ [key]: value });
    if (Option.isSome(decoded)) patches.push(decoded.value);
  }
  return Object.assign({}, ...patches) as ServerSettingsPatch;
}

export const makeSettingsImport = Effect.gen(function* () {
  const config = yield* ServerConfig.ServerConfig;
  const settings = yield* ServerSettingsService.ServerSettingsService;
  const keybindings = yield* Keybindings.Keybindings;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;

  const copyKeybindings = Effect.fn("MatterT3Import.copyKeybindings")(function* (
    sourceStateDir: string,
  ) {
    const source = path.join(sourceStateDir, "keybindings.json");
    if (!(yield* fs.exists(source))) return;
    const contents = yield* fs.readFileString(source);
    yield* decodeJsonArray(contents);
    if (yield* fs.exists(config.keybindingsConfigPath)) {
      const mine = yield* fs
        .readFileString(config.keybindingsConfigPath)
        .pipe(Effect.flatMap(decodeJsonArray));
      if (!Equal.equals(mine, DEFAULT_KEYBINDINGS)) return;
    }
    yield* writeFileStringAtomically({ filePath: config.keybindingsConfigPath, contents });
    // Adds the shortcuts only Matter has, as after an update.
    yield* keybindings.syncDefaultKeybindingsOnStartup;
    yield* keybindings.revalidate;
  });

  const copySettings = Effect.fn("MatterT3Import.copySettings")(function* (source: {
    readonly baseDir: string;
    readonly stateDir: string;
  }) {
    const file = path.join(source.stateDir, "settings.json");
    if (!(yield* fs.exists(file))) return;
    const saved = yield* fs.readFileString(file).pipe(Effect.flatMap(decodeJsonObject));
    const inT3Home = [source.baseDir, "~/.t3", "$HOME/.t3"].map((dir) => dir.replaceAll("\\", "/"));
    const patch = carriedSettingsPatch(saved, yield* settings.getSettings, (text) => {
      const normalized = text.replaceAll("\\", "/");
      return inT3Home.some((dir) => normalized === dir || normalized.startsWith(`${dir}/`));
    });
    if (Object.keys(patch).length > 0) yield* settings.updateSettings(patch);
  });

  return {
    importFrom: (source: { readonly baseDir: string; readonly stateDir: string }) =>
      copySettings(source).pipe(
        Effect.andThen(copyKeybindings(source.stateDir)),
        Effect.provideService(FileSystem.FileSystem, fs),
        Effect.provideService(Path.Path, path),
      ),
  };
});
