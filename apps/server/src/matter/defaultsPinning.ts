import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as SqlClient from "effect/sql/SqlClient";
import { writeFileStringAtomically } from "@t3tools/shared/atomicWrite";
import {
  MATTER_DEFAULTS_PINS_FILE,
  applyObjectDefaultPins,
  parsePinMarker,
  planDefaultPins,
  serializePinMarker,
  type ObjectDefaultPin,
} from "@t3tools/shared/matterDefaultsPinning";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";

/**
 * Legacy server defaults pinned once for existing installs when a default changes for new installs.
 * Each item adds one entry with a unique ID so commits can be taken or dropped independently.
 */
export const SERVER_DEFAULT_PINS: readonly ObjectDefaultPin[] = [
  {
    id: "storage-cleanup-worktree-after-days-v1",
    path: ["storageCleanup", "worktreeAfterDays"],
    legacyDefault: 14,
  },
  {
    id: "storage-cleanup-worktree-settled-after-days-v1",
    path: ["storageCleanup", "worktreeSettledAfterDays"],
    legacyDefault: 2,
  },
  {
    id: "storage-cleanup-worktree-on-merge-v1",
    path: ["storageCleanup", "worktreeOnMerge"],
    legacyDefault: true,
  },
  {
    id: "storage-cleanup-worktree-on-delete-v1",
    path: ["storageCleanup", "worktreeOnDelete"],
    legacyDefault: true,
  },
  {
    id: "fallback-to-available-accounts-v1",
    path: ["fallbackToAvailableAccounts"],
    legacyDefault: true,
  },
  {
    id: "delegation-max-per-account-v1",
    path: ["mattrDelegationMaxPerAccount"],
    legacyDefault: 0,
  },
  {
    id: "delegation-allow-pay-per-use-v1",
    path: ["mattrDelegationAllowPayPerUse"],
    legacyDefault: true,
  },
  {
    id: "prompt-suggestions-enabled-v1",
    path: ["promptSuggestionsEnabled"],
    legacyDefault: true,
  },
];

// Files created only by prior user activity or Matter state (never during clean server startup
// before `ServerSettingsService.start`, unlike `statev2.sqlite`, `server-runtime.json`,
// `environment-id`, and `anonymous-id`).
const PRE_PIN_STATE_FILES = [
  "state.sqlite",
  "client-settings.json",
  "saved-environments.json",
  "mattr-addons.json",
  "mattr-tasks.json",
  "mattr-voice-config.json",
  "mattr-voice-secrets.json",
  "claude-cloud-sessions.json",
] as const;

const PRE_PIN_DB_TABLES = [
  "projection_projects",
  "projection_threads",
  "orchestration_events",
  "orchestration_v2_events",
  "orchestration_v2_projection_threads",
  "provider_session_runtime",
  "auth_sessions",
] as const;

const hasExistingDatabaseActivity = Effect.fn("matter.defaultsPinning.hasExistingDatabaseActivity")(
  function* (sql: SqlClient.SqlClient) {
    for (const table of PRE_PIN_DB_TABLES) {
      const rows = yield* sql<{ readonly present: number }>`
      SELECT 1 AS "present" FROM ${sql(table)} LIMIT 1
    `.pipe(
        NodeSqliteClient.readOnly,
        Effect.orElseSucceed(() => [] as ReadonlyArray<{ readonly present: number }>),
      );
      if (rows.length > 0) return true;
    }
    return false;
  },
);

const hasPrePinServerState = Effect.fn("matter.defaultsPinning.hasPrePinServerState")(function* (
  stateDir: string,
  settingsExists: boolean,
  sql: SqlClient.SqlClient,
) {
  if (settingsExists) return true;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  for (const name of PRE_PIN_STATE_FILES) {
    const exists = yield* fs
      .exists(path.join(stateDir, name))
      .pipe(Effect.orElseSucceed(() => false));
    if (exists) return true;
  }
  return yield* hasExistingDatabaseActivity(sql);
});

export interface PinExistingServerDefaultsResult {
  readonly pinned: boolean;
  readonly nextRaw: Record<string, unknown>;
  readonly commitMarker: Effect.Effect<void>;
}

/**
 * Evaluates legacy server default pins against a trusted parsed settings object.
 * Caller persists `settings.json` before running `commitMarker` so a crash mid-write retries.
 */
export const pinExistingServerDefaults = Effect.fn(
  "matter.defaultsPinning.pinExistingServerDefaults",
)(function* (input: {
  readonly stateDir: string;
  readonly settingsExists: boolean;
  readonly rawSettings: Record<string, unknown>;
  readonly sql: SqlClient.SqlClient;
  readonly pins?: readonly ObjectDefaultPin[];
}): Effect.fn.Return<PinExistingServerDefaultsResult, never, FileSystem.FileSystem | Path.Path> {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const pins = input.pins ?? SERVER_DEFAULT_PINS;
  const markerPath = path.join(input.stateDir, MATTER_DEFAULTS_PINS_FILE);

  const markerRaw = yield* fs.readFileString(markerPath).pipe(Effect.option);
  const marker = Option.isSome(markerRaw) ? parsePinMarker(markerRaw.value) : null;
  const isExistingPrePinInstall =
    marker === null
      ? yield* hasPrePinServerState(input.stateDir, input.settingsExists, input.sql)
      : true;

  const plan = planDefaultPins({ marker, isExistingPrePinInstall, pins });
  const applied =
    plan.toApply.length > 0
      ? applyObjectDefaultPins(input.rawSettings, plan.toApply)
      : { changed: false, next: input.rawSettings };

  const commitMarker = plan.markerChanged
    ? writeFileStringAtomically({
        filePath: markerPath,
        contents: serializePinMarker(plan.nextEvaluated),
      }).pipe(
        Effect.provideService(FileSystem.FileSystem, fs),
        Effect.provideService(Path.Path, path),
        Effect.catch((cause) =>
          Effect.logWarning("failed to write Matter defaults pin marker", {
            markerPath,
            cause,
          }),
        ),
      )
    : Effect.void;

  return {
    pinned: applied.changed,
    nextRaw: applied.next,
    commitMarker,
  };
});
