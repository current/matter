import {
  type EnvironmentId,
  type ThreadId,
  MatterBotArtifact,
  MatterBotArtifactDetail,
  MatterBotArtifactShareResult,
  MatterBotArtifactShareStatus,
  type MatterBotArtifactCreateRequest,
  type MatterBotArtifactShareRequest,
  type MatterBotArtifactUpdateRequest,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";

import { artifactShareOrigin, artifactShareUrl } from "./artifactSharing";
import { botComputerOrigin, matterBotsRequest } from "./matterBots";

export type ArtifactOwner = {
  readonly environmentId: EnvironmentId;
  readonly botId: string;
  readonly threadId?: ThreadId;
};

const library = (owner: ArtifactOwner) =>
  `/api/mattr/native-bots/${encodeURIComponent(owner.botId)}/artifacts`;
const item = (owner: ArtifactOwner, id: string) => `${library(owner)}/${encodeURIComponent(id)}`;
const isList = Schema.is(Schema.Struct({ artifacts: Schema.Array(MatterBotArtifact) }));
const isDetail = Schema.is(Schema.Struct({ artifact: MatterBotArtifactDetail }));

const sharePath = (owner: ArtifactOwner, id: string) => `${item(owner, id)}/share`;
const isShareStatus = Schema.is(MatterBotArtifactShareStatus);
const isCreatedShare = Schema.is(MatterBotArtifactShareResult);
const isRevoked = Schema.is(Schema.Struct({ ok: Schema.Literal(true) }));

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

export const botArtifacts = {
  async list(owner: ArtifactOwner) {
    const reply = await matterBotsRequest<unknown>(owner.environmentId, {
      method: "GET",
      path: library(owner),
    });
    // An older host may return the bot record or web shell for an unknown GET.
    if (!isList(reply)) throw new ArtifactsUnavailable();
    if (reply.artifacts.some((artifact) => artifact.botId !== owner.botId)) {
      throw new Error("Invalid artifact list");
    }
    return reply.artifacts;
  },
  async read(owner: ArtifactOwner, id: string, version?: number) {
    const reply = await matterBotsRequest<unknown>(owner.environmentId, {
      method: "GET",
      path: item(owner, id) + (version === undefined ? "" : `?version=${version}`),
    });
    return detail(reply, owner, id, version);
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
    if (!isRevoked(reply)) throw new ArtifactsUnavailable();
  },
  async create(owner: ArtifactOwner, body: MatterBotArtifactCreateRequest) {
    const reply = await matterBotsRequest<unknown>(owner.environmentId, {
      method: "POST",
      path: library(owner),
      body,
    });
    return detail(reply, owner);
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
