import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type {
  MatterBotArtifactDetail,
  MatterBotArtifact,
  MatterBotTrashedArtifact,
} from "@t3tools/contracts/matterBotArtifacts";
import type {
  MatterChatArtifact,
  MatterChatArtifactDetail,
} from "@t3tools/contracts/matterChatArtifacts";
import {
  prepareArtifactReview,
  type ArtifactReview,
} from "@t3tools/shared/matterArtifactComparison";
import { chatArtifacts } from "./chatArtifacts";
import {
  ArtifactsUnavailable,
  botArtifacts,
  saveReviewedArtifact,
  type ArtifactOwner as BotOwner,
} from "./matterBotArtifacts";

export type ArtifactOwner = BotOwner | (ScopedThreadRef & { readonly botId?: never });
export type ArtifactDetail =
  | MatterBotArtifactDetail
  | (MatterChatArtifactDetail & {
      readonly botReadOnly?: never;
      readonly botAccessVersion?: never;
    });
type ChatReview = Omit<ArtifactReview, "latest"> & { latest: MatterChatArtifactDetail };
export type EditorReview = ArtifactReview | ChatReview;

export function artifactClient(owner: ArtifactOwner) {
  if (owner.botId === undefined) return chatArtifacts(owner);
  return {
    read: botArtifacts.read.bind(null, owner),
    update: botArtifacts.update.bind(null, owner),
    createShare: botArtifacts.createShare.bind(null, owner),
    refreshShare: botArtifacts.refreshShare.bind(null, owner),
    revokeShare: botArtifacts.revokeShare.bind(null, owner),
    shareConflict: botArtifacts.shareConflict.bind(null, owner),
  };
}

export async function latestArtifact(
  owner: ArtifactOwner,
  known: ArtifactDetail,
  allowed: () => boolean,
) {
  if (owner.botId !== undefined && "botId" in known)
    return botArtifacts.latest(owner, known, allowed);
  if (owner.botId !== undefined || !("threadId" in known) || known.threadId !== owner.threadId)
    throw new ArtifactsUnavailable();
  const latest = await chatArtifacts(owner).read(known.id, undefined, allowed);
  if (
    latest.createdAt !== known.createdAt ||
    latest.kind !== known.kind ||
    latest.version < known.version ||
    (latest.version === known.version &&
      (latest.title !== known.title || latest.content !== known.content))
  )
    throw new ArtifactsUnavailable();
  return latest;
}

export function reviewArtifact(
  known: ArtifactDetail,
  latest: ArtifactDetail,
  input: Pick<ArtifactDetail, "title" | "content">,
): EditorReview | "invalid" | "unsupported" {
  if ("botId" in known) return prepareArtifactReview(known, latest, input);
  if (!("threadId" in latest) || latest.threadId !== known.threadId || latest.id !== known.id)
    return "invalid";
  const draft = { title: input.title.trim(), kind: latest.kind, content: input.content };
  return {
    latest,
    draft,
    identical: latest.title === draft.title && latest.content === draft.content,
  };
}

export async function saveReview(
  owner: ArtifactOwner,
  review: EditorReview,
  allowed: () => boolean,
) {
  if (owner.botId !== undefined && isBotReview(review))
    return saveReviewedArtifact(owner, review, allowed);
  const { latest, draft } = review;
  if (owner.botId !== undefined || !("threadId" in latest) || latest.threadId !== owner.threadId)
    throw new ArtifactsUnavailable();
  if (!allowed()) return null;
  if (review.identical) return latest;
  return chatArtifacts(owner).update(
    latest.id,
    { title: draft.title, content: draft.content, expectedVersion: latest.version },
    allowed,
  );
}

function isBotReview(review: EditorReview): review is ArtifactReview {
  return "botId" in review.latest;
}

export async function trashArtifact(
  owner: ArtifactOwner,
  file: MatterBotArtifact | MatterChatArtifact,
) {
  if (owner.botId === undefined && "threadId" in file) return chatArtifacts(owner).trash(file);
  if (owner.botId !== undefined && "botId" in file) return botArtifacts.trash(owner, file);
  throw new ArtifactsUnavailable();
}

export async function changeTrashedArtifact(
  owner: ArtifactOwner,
  file: MatterBotTrashedArtifact | MatterChatArtifact,
  action: "restore" | "deletePermanently",
) {
  if (owner.botId === undefined && "threadId" in file) return chatArtifacts(owner)[action](file);
  if (owner.botId !== undefined && "botId" in file) return botArtifacts[action](owner, file);
  throw new ArtifactsUnavailable();
}
