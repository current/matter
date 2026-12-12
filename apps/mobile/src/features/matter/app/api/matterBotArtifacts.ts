import {
  type EnvironmentId,
  type ThreadId,
  MatterBotArtifact,
  MatterBotArtifactDetail,
  type MatterBotArtifactCreateRequest,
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
const share = Schema.Struct({
  version: MatterBotArtifact.fields.version,
  expiresAt: Schema.String.check(Schema.makeFilter((value) => Number.isFinite(Date.parse(value)))),
});
const isShareStatus = Schema.is(Schema.Struct({ share: Schema.NullOr(share) }));
const isCreatedShare = Schema.is(Schema.Struct({ ...share.fields, path: Schema.String }));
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
    return { share: active && { version: active.version, expiresAt: active.expiresAt } };
  },
  async createShare(
    owner: ArtifactOwner,
    id: string,
    expectedVersion: number,
    origin: string | null,
  ) {
    if (!origin || artifactShareOrigin(botComputerOrigin(owner.environmentId)) !== origin) {
      throw new Error("Artifact host changed");
    }
    const reply = await matterBotsRequest<unknown>(owner.environmentId, {
      method: "POST",
      path: sharePath(owner, id),
      body: { expectedVersion },
    });
    if (!isCreatedShare(reply) || reply.version !== expectedVersion)
      throw new ArtifactsUnavailable();
    const url = artifactShareUrl(origin, reply.path);
    if (!url) throw new ArtifactsUnavailable();
    return { url, version: reply.version, expiresAt: reply.expiresAt };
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
