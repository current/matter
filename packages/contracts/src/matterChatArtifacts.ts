import * as Schema from "effect/Schema";
import { IsoDateTime, PositiveInt, RunId, ThreadId } from "./baseSchemas.ts";
import {
  MatterBotArtifact,
  MatterBotArtifactCreateRequest,
  MatterBotArtifactUpdateRequest,
  MatterBotArtifactShareRequest,
} from "./matterBotArtifacts.ts";

export const MatterChatArtifactCreateRequest = MatterBotArtifactCreateRequest;
export type MatterChatArtifactCreateRequest = typeof MatterChatArtifactCreateRequest.Type;
export const MatterChatArtifactUpdateRequest = MatterBotArtifactUpdateRequest;
export type MatterChatArtifactUpdateRequest = typeof MatterChatArtifactUpdateRequest.Type;

export const MatterChatArtifactVersion = Schema.Struct({
  version: PositiveInt,
  title: MatterBotArtifact.fields.title,
  updatedAt: IsoDateTime,
});
export type MatterChatArtifactVersion = typeof MatterChatArtifactVersion.Type;
/** A turn whose agent saved the artifact, and what its card in the chat shows. */
export const MatterChatArtifactTurn = Schema.Struct({
  runId: RunId,
  version: PositiveInt,
  title: MatterBotArtifact.fields.title,
  excerpt: Schema.String,
});
export type MatterChatArtifactTurn = typeof MatterChatArtifactTurn.Type;
export const MatterChatArtifact = Schema.Struct({
  ...MatterChatArtifactVersion.fields,
  id: MatterBotArtifact.fields.id,
  threadId: ThreadId,
  kind: MatterBotArtifact.fields.kind,
  createdAt: IsoDateTime,
  trashedAt: Schema.NullOr(IsoDateTime),
  /** In a chat's list only, newest first. Absent on older hosts, whose cards come from tool calls. */
  turns: Schema.optionalKey(Schema.Array(MatterChatArtifactTurn)),
});
export type MatterChatArtifact = typeof MatterChatArtifact.Type;
export const MatterChatArtifactDetail = Schema.Struct({
  ...MatterChatArtifact.fields,
  content: MatterChatArtifactCreateRequest.fields.content,
  canExportPdf: Schema.optionalKey(Schema.Boolean),
});
export type MatterChatArtifactDetail = typeof MatterChatArtifactDetail.Type;
export const MatterChatArtifactShareRequest = Schema.Struct({
  ...MatterBotArtifactShareRequest.fields,
  expiresInDays: Schema.optionalKey(
    Schema.NullOr(PositiveInt.check(Schema.isLessThanOrEqualTo(3650))),
  ),
});
export type MatterChatArtifactShareRequest = typeof MatterChatArtifactShareRequest.Type;
/**
 * The host keeps only a hash of `token`, so a link without a slug has its token and addresses only
 * in the reply that creates it; its status sends them empty.
 */
export const MatterChatArtifactShare = Schema.Struct({
  url: Schema.String,
  fallbackUrl: Schema.String,
  slug: Schema.NullOr(Schema.String),
  token: Schema.String,
  version: PositiveInt,
  expiresAt: Schema.NullOr(IsoDateTime),
  followLatest: Schema.Boolean,
});
export type MatterChatArtifactShare = typeof MatterChatArtifactShare.Type;

/** The chats on a host whose deletion would end a guest link or a shared artifact. */
export const MATTER_LINKED_CHATS_PATH = "/api/mattr/linked-chats";
export const MatterLinkedChats = Schema.Struct({ threadIds: Schema.Array(ThreadId) });
