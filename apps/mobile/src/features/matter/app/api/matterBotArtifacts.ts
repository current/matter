import {
  type EnvironmentId,
  MatterBotArtifact,
  MatterBotArtifactDetail,
  type MatterBotArtifactCreateRequest,
  type MatterBotArtifactUpdateRequest,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";

import { matterBotsRequest } from "./matterBots";

export type ArtifactOwner = { readonly environmentId: EnvironmentId; readonly botId: string };

const library = (owner: ArtifactOwner) =>
  `/api/mattr/native-bots/${encodeURIComponent(owner.botId)}/artifacts`;
const item = (owner: ArtifactOwner, id: string) => `${library(owner)}/${encodeURIComponent(id)}`;
const isList = Schema.is(Schema.Struct({ artifacts: Schema.Array(MatterBotArtifact) }));
const isDetail = Schema.is(Schema.Struct({ artifact: MatterBotArtifactDetail }));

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
