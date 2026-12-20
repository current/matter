import { MatterArtifactSlug } from "./matterArtifactLinks.ts";
import * as Schema from "effect/Schema";
import { IsoDateTime, NonNegativeInt, PositiveInt, TrimmedNonEmptyString } from "./baseSchemas.ts";

export const MATTER_BOT_MAX_ARTIFACTS = 128;
export const MATTER_BOT_MAX_ARTIFACT_VERSIONS = 1024;

const title = TrimmedNonEmptyString.check(Schema.isMaxLength(160));
const kind = Schema.Literals(["doc", "html", "react"]);
export const MATTER_ARTIFACT_MAX_BYTES = 256 * 1024;
const encoder = new TextEncoder();
export function exceedsMatterArtifactLimit(value: string) {
  return (
    value.length > MATTER_ARTIFACT_MAX_BYTES ||
    (value.length * 3 > MATTER_ARTIFACT_MAX_BYTES &&
      encoder.encode(value).byteLength > MATTER_ARTIFACT_MAX_BYTES)
  );
}

const content = Schema.String.check(
  Schema.isMaxLength(MATTER_ARTIFACT_MAX_BYTES),
  Schema.makeFilter((value) => !exceedsMatterArtifactLimit(value)),
);

export const MatterBotArtifactTurn = Schema.Struct({
  runId: Schema.String,
  version: PositiveInt,
  title,
  excerpt: Schema.String,
});
export type MatterBotArtifactTurn = typeof MatterBotArtifactTurn.Type;

const metadata = {
  id: Schema.String.check(Schema.isUUID()),
  botId: Schema.String,
  title,
  kind,
  version: PositiveInt,
  createdAt: Schema.String,
  updatedAt: Schema.String,
  botReadOnly: Schema.optionalKey(Schema.Boolean),
  botAccessVersion: Schema.optionalKey(NonNegativeInt),
};

export const MatterBotArtifact = Schema.Struct({
  ...metadata,
  turns: Schema.optionalKey(Schema.Array(MatterBotArtifactTurn)),
});
export type MatterBotArtifact = typeof MatterBotArtifact.Type;

export const MatterBotTrashedArtifact = Schema.Struct({
  ...metadata,
  trashId: Schema.String.check(Schema.isUUID()),
  trashedAt: IsoDateTime,
});
export type MatterBotTrashedArtifact = typeof MatterBotTrashedArtifact.Type;

export const MatterBotArtifactTrashRequest = Schema.Struct({ expectedVersion: PositiveInt });
export const MatterBotArtifactRestoreRequest = Schema.Struct({
  trashId: MatterBotTrashedArtifact.fields.trashId,
});

export const MatterBotArtifactDetail = Schema.Struct({
  ...MatterBotArtifact.fields,
  content,
  canExportPdf: Schema.optionalKey(Schema.Boolean),
});
export type MatterBotArtifactDetail = typeof MatterBotArtifactDetail.Type;

export const MatterBotArtifactCreateRequest = Schema.Struct({ title, kind, content });
export type MatterBotArtifactCreateRequest = typeof MatterBotArtifactCreateRequest.Type;
export const MatterBotArtifactUpdateRequest = Schema.Struct({
  title,
  content,
  expectedVersion: PositiveInt,
});
export type MatterBotArtifactUpdateRequest = typeof MatterBotArtifactUpdateRequest.Type;

export const MatterBotArtifactOperatorUpdateRequest = Schema.Struct({
  ...MatterBotArtifactUpdateRequest.fields,
  expectedAccessVersion: Schema.optionalKey(NonNegativeInt),
});
export type MatterBotArtifactOperatorUpdateRequest =
  typeof MatterBotArtifactOperatorUpdateRequest.Type;

export const MatterBotArtifactAccessRequest = Schema.Struct({
  expectedVersion: PositiveInt,
  expectedAccessVersion: NonNegativeInt,
  botReadOnly: Schema.Boolean,
});
export type MatterBotArtifactAccessRequest = typeof MatterBotArtifactAccessRequest.Type;

export const MatterBotArtifactShareRequest = Schema.Struct({
  slug: Schema.optionalKey(MatterArtifactSlug),
  expectedVersion: PositiveInt,
  followLatest: Schema.optionalKey(Schema.Boolean),
});
export type MatterBotArtifactShareRequest = typeof MatterBotArtifactShareRequest.Type;

export const MatterBotArtifactShare = Schema.Struct({
  slug: Schema.optionalKey(Schema.String),
  url: Schema.optionalKey(Schema.String),
  fallbackUrl: Schema.optionalKey(Schema.String),
  version: PositiveInt,
  expiresAt: Schema.String,
  followLatest: Schema.optionalKey(Schema.Boolean),
});
export type MatterBotArtifactShare = typeof MatterBotArtifactShare.Type;

export const MatterBotArtifactShareStatus = Schema.Struct({
  share: Schema.NullOr(MatterBotArtifactShare),
  canFollowLatest: Schema.optionalKey(Schema.Literal(true)),
});
export type MatterBotArtifactShareStatus = typeof MatterBotArtifactShareStatus.Type;

export const MatterBotArtifactShareResult = Schema.Struct({
  ...MatterBotArtifactShare.fields,
  path: Schema.String,
});
export type MatterBotArtifactShareResult = typeof MatterBotArtifactShareResult.Type;
