import {
  type EnvironmentId,
  type ThreadId,
  MatterBot,
  MatterBotArtifact,
  MatterBotArtifactDetail,
  MatterBotArtifactShareResult,
  MatterBotArtifactShareStatus,
  MatterBotTrashedArtifact,
  type MatterBotArtifactAccessRequest,
  type MatterBotArtifactCreateRequest,
  type MatterBotArtifactShareRequest,
  type MatterBotArtifactUpdateRequest,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";

import {
  artifactPdfName,
  PDF_MIME,
  readArtifactPdfResponse,
} from "@t3tools/shared/matterArtifactFile";
import { artifactShareOrigin, artifactShareUrl } from "./artifactSharing";
import { botComputerOrigin, matterBotsDownload, matterBotsRequest } from "./matterBots";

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

class ArtifactsUnavailable extends Schema.TaggedError<ArtifactsUnavailable>()(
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
  async read(owner: ArtifactOwner, id: string, version?: number) {
    const reply = await matterBotsRequest<unknown>(owner.environmentId, {
      method: "GET",
      path: item(owner, id) + (version === undefined ? "" : `?version=${version}`),
    });
    return detail(reply, owner, id, version);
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
      share: active && {
        version: active.version,
        expiresAt: active.expiresAt,
        followLatest: active.followLatest === true,
      },
    };
  },
  async createShare(
    owner: ArtifactOwner,
    id: string,
    expectedVersion: number,
    origin: string | null,
    followLatest = false,
  ) {
    if (!origin || artifactShareOrigin(botComputerOrigin(owner.environmentId)) !== origin) {
      throw new Error("Artifact host changed");
    }
    const body: MatterBotArtifactShareRequest = followLatest
      ? { expectedVersion, followLatest }
      : { expectedVersion };
    const reply = await matterBotsRequest<unknown>(owner.environmentId, {
      method: "POST",
      path: sharePath(owner, id),
      body,
    });
    if (
      !isCreatedShare(reply) ||
      !Number.isFinite(Date.parse(reply.expiresAt)) ||
      reply.version !== expectedVersion ||
      (reply.followLatest ?? false) !== followLatest
    ) {
      throw new ArtifactsUnavailable();
    }
    const url = artifactShareUrl(origin, reply.path);
    if (!url) throw new ArtifactsUnavailable();
    return { url, version: reply.version, expiresAt: reply.expiresAt, followLatest };
  },
  async revokeShare(owner: ArtifactOwner, id: string) {
    const reply = await matterBotsRequest<unknown>(owner.environmentId, {
      method: "DELETE",
      path: sharePath(owner, id),
    });
    if (!isOk(reply)) throw new ArtifactsUnavailable();
  },
  async create(owner: ArtifactOwner, body: MatterBotArtifactCreateRequest, botReadOnly = false) {
    const reply = await matterBotsRequest<unknown>(owner.environmentId, {
      method: "POST",
      path: botReadOnly ? `${library(owner)}/protected` : library(owner),
      body,
    });
    const created = detail(reply, owner);
    if (
      botReadOnly &&
      (created.botReadOnly !== true ||
        created.botAccessVersion !== 0 ||
        created.version !== 1 ||
        created.kind !== body.kind ||
        created.title !== body.title ||
        created.content !== body.content)
    ) {
      throw new ArtifactsUnavailable();
    }
    return created;
  },
  async update(owner: ArtifactOwner, id: string, body: MatterBotArtifactUpdateRequest) {
    const reply = await matterBotsRequest<unknown>(owner.environmentId, {
      method: "PUT",
      path: item(owner, id),
      body,
    });
    return detail(reply, owner, id);
  },
};
