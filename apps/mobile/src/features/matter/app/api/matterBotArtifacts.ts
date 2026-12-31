import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  MatterBotArtifact,
  MatterBotArtifactDetail,
  MatterBotArtifactShareResult,
  MatterBotArtifactShareStatus,
  MatterBotTrashedArtifact,
  type MatterBotArtifactAccessRequest,
  type MatterBotArtifactCreateRequest,
  type MatterBotArtifactShareRequest,
  type MatterBotArtifactOperatorUpdateRequest,
} from "@t3tools/contracts/matterBotArtifacts";
import { MatterBot } from "@t3tools/contracts/matterNativeBots";
import * as Schema from "effect/Schema";

import {
  artifactPdfName,
  PDF_MIME,
  readArtifactPdfResponse,
} from "@t3tools/shared/matterArtifactFile";
import {
  type ArtifactReview,
  prepareArtifactReview,
  saveArtifactReview,
} from "@t3tools/shared/matterArtifactComparison";
import { artifactShareOrigin, resolveCanonicalArtifactShareUrl } from "./artifactSharing";
import {
  botComputerOrigin,
  isMatterBotsRequestError,
  matterBotsDownload,
  matterBotsRequest,
} from "./matterBots";

export type ArtifactOwner = {
  readonly environmentId: EnvironmentId;
  readonly botId: string;
  readonly threadId?: ThreadId;
};

const library = (owner: ArtifactOwner) =>
  `/api/mattr/native-bots/${encodeURIComponent(owner.botId)}/artifacts`;
const item = (owner: ArtifactOwner, id: string) => `${library(owner)}/${encodeURIComponent(id)}`;
const isList = Schema.is(Schema.Struct({ artifacts: Schema.Array(MatterBotArtifact) }));
const isTrash = Schema.is(Schema.Struct({ items: Schema.Array(MatterBotTrashedArtifact) }));
const isRestored = Schema.is(Schema.Struct({ artifact: MatterBotArtifact }));
const isDetail = Schema.is(Schema.Struct({ artifact: MatterBotArtifactDetail }));

const sharePath = (owner: ArtifactOwner, id: string) => `${item(owner, id)}/share`;
const isShareStatus = Schema.is(MatterBotArtifactShareStatus);
const isCreatedShare = Schema.is(MatterBotArtifactShareResult);
const isOk = Schema.is(Schema.Struct({ ok: Schema.Literal(true) }));

export class ArtifactsUnavailable extends Schema.TaggedError<ArtifactsUnavailable>()(
  "ArtifactsUnavailable",
  {},
) {}

export const isArtifactsUnavailable = Schema.is(ArtifactsUnavailable);

function detail(reply: unknown, owner: ArtifactOwner, id?: string, version?: number) {
  if (
    !isDetail(reply) ||
    reply.artifact.botId !== owner.botId ||
    (id !== undefined && reply.artifact.id !== id) ||
    (version !== undefined && reply.artifact.version !== version)
  ) {
    throw new Error("Invalid artifact response");
  }
  return reply.artifact;
}

async function readLibrary(owner: ArtifactOwner) {
  const reply = await matterBotsRequest<unknown>(owner.environmentId, {
    method: "GET",
    path: library(owner),
  });
  // An older host may return the bot record or web shell for an unknown GET.
  if (!isList(reply)) throw new ArtifactsUnavailable();
  if (reply.artifacts.some((artifact) => artifact.botId !== owner.botId)) {
    throw new Error("Invalid artifact list");
  }
  return { artifacts: reply.artifacts, canTrash: "canTrash" in reply && reply.canTrash === true };
}

const isBotId = Schema.is(MatterBot.fields.id);
const isArtifactId = Schema.is(MatterBotArtifact.fields.id);
export const botArtifacts = {
  readLibrary,
  // Older hosts return the same conflict for a stale file and an occupied slug.
  async shareConflict(owner: ArtifactOwner, id: string, version: number) {
    const { artifacts } = await readLibrary(owner);
    const latest = artifacts.find((file) => file.id === id);
    if (!latest) throw new ArtifactsUnavailable();
    return latest.version === version ? "slug" : "version";
  },
  async list(owner: ArtifactOwner) {
    return (await readLibrary(owner)).artifacts;
  },
  async listTrash(owner: ArtifactOwner) {
    const reply = await matterBotsRequest<unknown>(owner.environmentId, {
      method: "GET",
      path: `${library(owner)}/trash/items`,
    });
    if (
      !isTrash(reply) ||
      reply.items.some(
        (file) => file.botId !== owner.botId || !Number.isFinite(Date.parse(file.trashedAt)),
      )
    )
      throw new ArtifactsUnavailable();
    return reply.items;
  },
  async trash(owner: ArtifactOwner, file: MatterBotArtifact) {
    const reply = await matterBotsRequest<unknown>(owner.environmentId, {
      method: "POST",
      path: `${item(owner, file.id)}/trash`,
      body: { expectedVersion: file.version },
    });
    if (!isOk(reply)) throw new ArtifactsUnavailable();
  },
  async restore(owner: ArtifactOwner, file: MatterBotTrashedArtifact) {
    const reply = await matterBotsRequest<unknown>(owner.environmentId, {
      method: "POST",
      path: `${item(owner, file.id)}/restore`,
      body: { trashId: file.trashId },
    });
    if (
      !isRestored(reply) ||
      reply.artifact.botId !== owner.botId ||
      reply.artifact.id !== file.id ||
      reply.artifact.version !== file.version
    ) {
      throw new ArtifactsUnavailable();
    }
    return reply.artifact;
  },
  async deletePermanently(owner: ArtifactOwner, file: MatterBotTrashedArtifact) {
    const reply = await matterBotsRequest<unknown>(owner.environmentId, {
      method: "DELETE",
      path: `${item(owner, file.id)}/trash?trashId=${encodeURIComponent(file.trashId)}`,
    });
    if (!isOk(reply)) throw new ArtifactsUnavailable();
  },
  async read(owner: ArtifactOwner, id: string, version?: number, allowed?: () => boolean) {
    const reply = await matterBotsRequest<unknown>(owner.environmentId, {
      method: "GET",
      path: item(owner, id) + (version === undefined ? "" : `?version=${version}`),
      ...(allowed && { allowed }),
    });
    return detail(reply, owner, id, version);
  },
  async latest(owner: ArtifactOwner, known: MatterBotArtifactDetail, allowed: () => boolean) {
    const file = await botArtifacts.read(owner, known.id, undefined, allowed);
    if (
      prepareArtifactReview(known, file, file) === "invalid" ||
      file.createdAt !== known.createdAt ||
      (file.version === known.version &&
        (file.content !== known.content || file.title !== known.title)) ||
      (file.botAccessVersion ?? -1) < (known.botAccessVersion ?? -1) ||
      (file.botAccessVersion === known.botAccessVersion && file.botReadOnly !== known.botReadOnly)
    )
      throw new ArtifactsUnavailable();
    return file;
  },
  async setBotAccess(owner: ArtifactOwner, file: MatterBotArtifactDetail, botReadOnly: boolean) {
    if (
      !isBotId(owner.botId) ||
      file.botId !== owner.botId ||
      !isArtifactId(file.id) ||
      file.botReadOnly === undefined ||
      file.botReadOnly === botReadOnly ||
      file.botAccessVersion === undefined
    ) {
      throw new ArtifactsUnavailable();
    }
    const body: MatterBotArtifactAccessRequest = {
      expectedVersion: file.version,
      expectedAccessVersion: file.botAccessVersion,
      botReadOnly,
    };
    const reply = await matterBotsRequest<unknown>(owner.environmentId, {
      method: "PUT",
      path: `${item(owner, file.id)}/bot-access`,
      body,
    });
    const updated = detail(reply, owner, file.id, file.version);
    if (
      updated.kind !== file.kind ||
      updated.title !== file.title ||
      updated.content !== file.content ||
      updated.botReadOnly !== botReadOnly ||
      updated.botAccessVersion !== file.botAccessVersion + 1
    ) {
      throw new ArtifactsUnavailable();
    }
    return updated;
  },
  async pdf(owner: ArtifactOwner, file: MatterBotArtifactDetail, signal: AbortSignal) {
    if (
      signal.aborted ||
      !isBotId(owner.botId) ||
      file.botId !== owner.botId ||
      !isArtifactId(file.id) ||
      file.kind !== "doc" ||
      file.canExportPdf !== true ||
      !Number.isSafeInteger(file.version) ||
      file.version < 1
    ) {
      throw new ArtifactsUnavailable();
    }
    const bytes = await matterBotsDownload(owner.environmentId, {
      path: `${item(owner, file.id)}/pdf?version=${file.version}`,
      accept: PDF_MIME,
      timeoutMs: 60_000,
      signal,
      read: readArtifactPdfResponse,
    });
    return { bytes, attachment: { name: artifactPdfName(file), mimeType: PDF_MIME } };
  },
  async shareStatus(owner: ArtifactOwner, id: string) {
    const reply = await matterBotsRequest<unknown>(owner.environmentId, {
      method: "GET",
      path: sharePath(owner, id),
    });
    if (!isShareStatus(reply)) throw new ArtifactsUnavailable();
    const active = reply.share;
    if (active && !Number.isFinite(Date.parse(active.expiresAt))) throw new ArtifactsUnavailable();
    return {
      canFollowLatest: reply.canFollowLatest === true,
      ...(reply.hosting ? { hosting: reply.hosting } : {}),
      share: active && {
        version: active.version,
        expiresAt: active.expiresAt,
        followLatest: active.followLatest === true,
        ...(active.hosted ? { hosted: true } : {}),
        ...(active.slug ? { slug: active.slug } : {}),
        ...(active.url ? { url: active.url } : {}),
        ...(active.fallbackUrl ? { fallbackUrl: active.fallbackUrl } : {}),
      },
    };
  },
  async createShare(
    owner: ArtifactOwner,
    id: string,
    expectedVersion: number,
    origin: string | null,
    followLatest = false,
    options?: {
      readonly slug?: string | undefined;
      readonly customDomain?: string | null;
      readonly hosted?: boolean;
    },
  ) {
    const hosted = options?.hosted === true;
    const customDomain = options?.customDomain ?? null;
    const effectiveOrigin = customDomain ?? origin;
    if (!hosted && !effectiveOrigin) {
      throw new Error("Artifact host changed");
    }
    if (
      !hosted &&
      !customDomain &&
      artifactShareOrigin(botComputerOrigin(owner.environmentId)) !== origin
    ) {
      throw new Error("Artifact host changed");
    }
    const slug = options?.slug;
    const body: MatterBotArtifactShareRequest = {
      expectedVersion,
      ...(followLatest ? { followLatest } : {}),
      ...(slug ? { slug } : {}),
      ...(hosted ? { host: "matter" as const } : {}),
    };
    const reply = await matterBotsRequest<unknown>(owner.environmentId, {
      method: "POST",
      path: sharePath(owner, id),
      body,
    });
    if (
      !isCreatedShare(reply) ||
      !Number.isFinite(Date.parse(reply.expiresAt)) ||
      reply.version !== expectedVersion ||
      (reply.followLatest ?? false) !== followLatest ||
      reply.slug !== slug ||
      (reply.hosted === true) !== hosted
    ) {
      throw new ArtifactsUnavailable();
    }
    const url = hosted
      ? reply.url
      : resolveCanonicalArtifactShareUrl({
          url: reply.url,
          path: reply.path,
          slug: reply.slug,
          origin,
          customDomain,
        });
    if (!url) throw new ArtifactsUnavailable();
    return {
      url,
      ...(reply.fallbackUrl ? { fallbackUrl: reply.fallbackUrl } : {}),
      ...(reply.slug ? { slug: reply.slug } : {}),
      version: reply.version,
      expiresAt: reply.expiresAt,
      followLatest,
    };
  },
  async refreshShare(owner: ArtifactOwner, id: string, expectedVersion: number) {
    const reply = await matterBotsRequest<unknown>(owner.environmentId, {
      method: "PATCH",
      path: sharePath(owner, id),
      body: { expectedVersion },
    });
    if (!isOk(reply)) throw new ArtifactsUnavailable();
  },
  async revokeShare(owner: ArtifactOwner, id: string) {
    const reply = await matterBotsRequest<unknown>(owner.environmentId, {
      method: "DELETE",
      path: sharePath(owner, id),
    });
    if (!isOk(reply)) throw new ArtifactsUnavailable();
  },
  async create(
    owner: ArtifactOwner,
    body: MatterBotArtifactCreateRequest,
    botReadOnly = false,
    allowed?: () => boolean,
  ) {
    const reply = await matterBotsRequest<unknown>(owner.environmentId, {
      method: "POST",
      path: botReadOnly ? `${library(owner)}/protected` : library(owner),
      ...(allowed && { allowed }),
      body,
    });
    const created = detail(reply, owner);
    if (
      (created.botReadOnly ?? false) !== botReadOnly ||
      (created.botAccessVersion ?? 0) !== 0 ||
      (created.botReadOnly === undefined) !== (created.botAccessVersion === undefined) ||
      created.version !== 1 ||
      created.kind !== body.kind ||
      created.title !== body.title ||
      created.content !== body.content
    ) {
      throw new ArtifactsUnavailable();
    }
    return created;
  },
  async update(
    owner: ArtifactOwner,
    id: string,
    body: MatterBotArtifactOperatorUpdateRequest,
    allowed?: () => boolean,
  ) {
    const reply = await matterBotsRequest<unknown>(owner.environmentId, {
      method: "PUT",
      path: item(owner, id),
      ...(allowed && { allowed }),
      body,
    });
    return detail(reply, owner, id);
  },
};

export function saveReviewedArtifact(
  owner: ArtifactOwner,
  review: ArtifactReview,
  current: () => boolean,
) {
  return saveArtifactReview(review, {
    current,
    update: (latest, draft) =>
      botArtifacts.update(
        owner,
        latest.id,
        {
          title: draft.title,
          content: draft.content,
          expectedVersion: latest.version,
          expectedAccessVersion: latest.botAccessVersion,
        },
        current,
      ),
    read: (version) => botArtifacts.read(owner, review.latest.id, version, current),
    isConflict: (error) => isMatterBotsRequestError(error) && error.status === 409,
  });
}
