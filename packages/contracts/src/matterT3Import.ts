import * as Schema from "effect/Schema";

export const MATTER_T3_IMPORT_PATH = "/api/mattr/t3-import";

export const MatterT3ImportAvailability = Schema.Literals([
  "ready",
  "not_found",
  "same_install",
  "empty",
  "destination_has_chats",
  "destination_not_empty",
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
  reason: Schema.NullOr(Schema.String),
});
export type MatterT3ImportStatus = typeof MatterT3ImportStatus.Type;

export const MatterT3ImportResult = Schema.Struct({
  projectCount: Schema.Number,
  chatCount: Schema.Number,
  copiedThreadCount: Schema.Number,
  reloadRequired: Schema.Boolean,
});
export type MatterT3ImportResult = typeof MatterT3ImportResult.Type;

export const MatterT3ImportErrorCode = Schema.Literals([
  "not_found",
  "same_install",
  "empty",
  "destination_has_chats",
  "destination_not_empty",
  "schema_older",
  "schema_newer",
  "schema_incompatible",
  "busy",
  "unreadable",
  "failed",
]);
export type MatterT3ImportErrorCode = typeof MatterT3ImportErrorCode.Type;
