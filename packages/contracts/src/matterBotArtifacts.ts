import {
  MatterArtifactHosting,
  MatterArtifactLinkHost,
  MatterArtifactSlug,
} from "./matterArtifactLinks.ts";
import * as Schema from "effect/Schema";
import { IsoDateTime, NonNegativeInt, PositiveInt, TrimmedNonEmptyString } from "./baseSchemas.ts";

export const MATTER_BOT_MAX_ARTIFACTS = 128;
export const MATTER_BOT_MAX_ARTIFACT_VERSIONS = 1024;

const title = TrimmedNonEmptyString.check(Schema.isMaxLength(160));
const kind = Schema.Literals(["doc", "html", "react", "ui"]);
/** What someone wrote: words, markup and data. Every reader parses this much at once. */
const MATTER_ARTIFACT_MAX_TEXT_BYTES = 256 * 1024;
/** The same with the pictures, sound and video held inside the page. */
export const MATTER_ARTIFACT_MAX_BYTES = 3 * 1024 * 1024;
const MIN_FILE_LENGTH = 1024;
const encoder = new TextEncoder();

/** Where a page's inline files are. Scans forward only, as one regex over megabytes can overflow. */
export function matterArtifactFiles(value: string) {
  const files: { readonly start: number; readonly end: number; readonly type: string }[] = [];
  const opening = /data:((?:image|audio|video)\/[\w.+-]{1,64});base64,/g;
  const closing = /[^A-Za-z0-9+/]/g;
  for (let match = opening.exec(value); match; match = opening.exec(value)) {
    closing.lastIndex = opening.lastIndex;
    let end = closing.exec(value)?.index ?? value.length;
    if (end - opening.lastIndex < MIN_FILE_LENGTH) continue;
    for (let pad = 0; pad < 2 && value[end] === "="; pad++) end++;
    files.push({ start: match.index, end, type: match[1]! });
    opening.lastIndex = end;
  }
  return files;
}

export function exceedsMatterArtifactLimit(value: string) {
  if (value.length > MATTER_ARTIFACT_MAX_BYTES) return true;
  if (value.length * 3 <= MATTER_ARTIFACT_MAX_TEXT_BYTES) return false;
  const files = matterArtifactFiles(value).reduce(
    (total, { start, end }) => total + end - start,
    0,
  );
  const bytes = encoder.encode(value).byteLength;
  return bytes > MATTER_ARTIFACT_MAX_BYTES || bytes - files > MATTER_ARTIFACT_MAX_TEXT_BYTES;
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

const agentPage = {
  content: Schema.optionalKey(content),
  path: Schema.optionalKey(
    Schema.String.check(Schema.isMaxLength(4096)).annotate({
      description: "Absolute path to a full .html document, in place of content. html only.",
    }),
  ),
};
/** What agents are told about pages, the same for chats and bots. */
export const MATTER_ARTIFACT_PAGE_RULES =
  "html and react run offline: no scripts of your own, nothing remote. In html, give src an absolute path to a local picture, sound (mp3, m4a, wav, ogg) or video and it is saved inside the page; path makes the page from a file. Up to 256 KB of text, 3 MB with files. What people pick and type stays on their device, so give fields a name. Put data-answer on one element to let them copy its text or add it to their chat draft.";
export const MATTER_ARTIFACT_REVISION_RULES =
  "Keep matter-file: names as read to keep those files, and keep field names so people keep what they filled in.";

/** What an agent's tools take: the page itself, or a file on the host to make it from. */
export const MatterBotArtifactToolCreate = Schema.Struct({ title, kind, ...agentPage });
export const MatterBotArtifactToolUpdate = Schema.Struct({
  artifactId: MatterBotArtifact.fields.id,
  title,
  ...agentPage,
  expectedVersion: PositiveInt,
});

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
  /**
   * Where the link should open. Only "matter" stores a copy on Matter's servers, so a client sends it
   * only after telling the person so. Absent, it opens as before: the host's own domain, else the host.
   */
  host: Schema.optionalKey(MatterArtifactLinkHost),
});
export type MatterBotArtifactShareRequest = typeof MatterBotArtifactShareRequest.Type;

export const MatterBotArtifactShare = Schema.Struct({
  slug: Schema.optionalKey(Schema.String),
  url: Schema.optionalKey(Schema.String),
  fallbackUrl: Schema.optionalKey(Schema.String),
  version: PositiveInt,
  expiresAt: Schema.String,
  followLatest: Schema.optionalKey(Schema.Boolean),
  /** A copy is up on Matter's page host. Its address can be copied any time. */
  hosted: Schema.optionalKey(Schema.Boolean),
});
export type MatterBotArtifactShare = typeof MatterBotArtifactShare.Type;

export const MatterBotArtifactShareStatus = Schema.Struct({
  share: Schema.NullOr(MatterBotArtifactShare),
  canFollowLatest: Schema.optionalKey(Schema.Literal(true)),
  hosting: Schema.optionalKey(MatterArtifactHosting),
});
export type MatterBotArtifactShareStatus = typeof MatterBotArtifactShareStatus.Type;

export const MatterBotArtifactShareResult = Schema.Struct({
  ...MatterBotArtifactShare.fields,
  path: Schema.String,
});
export type MatterBotArtifactShareResult = typeof MatterBotArtifactShareResult.Type;
