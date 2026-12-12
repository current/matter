import type {
  MatterBotArtifact,
  MatterBotArtifactCreateRequest,
  MatterBotArtifactDetail,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";

import { MatterApiError, matterApiRequest, type MatterApiConfig } from "../../../addons/matterApi";

const isApiError = Schema.is(MatterApiError);

export function artifactErrorCode(error: unknown) {
  return isApiError(error) ? error.code : undefined;
}

export type ArtifactDraft = Pick<MatterBotArtifactDetail, "title" | "content">;
type DetailResponse = { artifact: MatterBotArtifactDetail };

function path(botId: string, id?: string, version?: number) {
  const collection = `/api/mattr/native-bots/${encodeURIComponent(botId)}/artifacts`;
  return id === undefined
    ? collection
    : `${collection}/${encodeURIComponent(id)}${version === undefined ? "" : `?version=${version}`}`;
}

export const matterBotArtifactsApi = {
  async list(config: MatterApiConfig, botId: string, signal: AbortSignal) {
    const result = await matterApiRequest<{ artifacts: MatterBotArtifact[] }>(config, path(botId), {
      signal,
    });
    // Some older hosts answer unknown routes with a bot record.
    return Array.isArray(result.artifacts) ? result.artifacts : null;
  },
  async read(
    config: MatterApiConfig,
    botId: string,
    id: string,
    signal: AbortSignal,
    version?: number,
  ) {
    const { artifact } = await matterApiRequest<DetailResponse>(config, path(botId, id, version), {
      signal,
    });
    return artifact;
  },
  async create(config: MatterApiConfig, botId: string, draft: MatterBotArtifactCreateRequest) {
    const { artifact } = await matterApiRequest<DetailResponse>(config, path(botId), {
      method: "POST",
      body: draft,
    });
    return artifact;
  },
  async update(
    config: MatterApiConfig,
    botId: string,
    current: MatterBotArtifact,
    draft: ArtifactDraft,
  ) {
    const { artifact } = await matterApiRequest<DetailResponse>(config, path(botId, current.id), {
      method: "PUT",
      body: { title: draft.title, content: draft.content, expectedVersion: current.version },
    });
    return artifact;
  },
  remove(config: MatterApiConfig, botId: string, current: MatterBotArtifact) {
    return matterApiRequest<{ ok: true }>(config, path(botId, current.id, current.version), {
      method: "DELETE",
    });
  },
};
