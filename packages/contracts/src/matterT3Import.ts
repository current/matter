import * as Schema from "effect/Schema";

export const MATTER_T3_IMPORT_PATH = "/api/mattr/t3-import";

export const MatterT3ImportAvailability = Schema.Literals([
  "ready",
  "not_found",
  "same_install",
  "empty",
  "destination_not_empty",
  "source_running",
  "schema_older",
  "schema_newer",
  "schema_incompatible",
  "unreadable",
]);
export type MatterT3ImportAvailability = typeof MatterT3ImportAvailability.Type;

export const MatterT3ImportStatus = Schema.Struct({
  status: MatterT3ImportAvailability,
  projectCount: Schema.Number,
  chatCount: Schema.Number,
  sourceMigrationHead: Schema.NullOr(Schema.Number),
  targetMigrationHead: Schema.Number,
});
export type MatterT3ImportStatus = typeof MatterT3ImportStatus.Type;

export const MatterT3ImportResult = Schema.Struct({
  projectCount: Schema.Number,
  chatCount: Schema.Number,
  settingsCopied: Schema.Boolean,
});
export type MatterT3ImportResult = typeof MatterT3ImportResult.Type;

export const MatterT3ImportErrorCode = Schema.Literals([
  "not_found",
  "same_install",
  "empty",
  "destination_not_empty",
  "source_running",
  "schema_older",
  "schema_newer",
  "schema_incompatible",
  "busy",
  "unreadable",
  "failed",
]);
export type MatterT3ImportErrorCode = typeof MatterT3ImportErrorCode.Type;

/** Joined here because the build renames the app's written-out name to Matter everywhere. */
export const T3_CODE_NAME = ["T3", "Code"].join(" ");
