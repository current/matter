import type {
  MatterBotArtifact,
  MatterBotArtifactCreateRequest,
  MatterBotArtifactDetail,
} from "@t3tools/contracts";
import { listensOnLoopback, normalizeHostname } from "@t3tools/shared/hostClassification";
import * as Schema from "effect/Schema";

import { MatterApiError, matterApiRequest, type MatterApiConfig } from "../../../addons/matterApi";

export const isArtifactApiError = Schema.is(MatterApiError);

export function artifactErrorCode(error: unknown) {
  return isArtifactApiError(error) ? error.code : undefined;
}

export type ArtifactDraft = Pick<MatterBotArtifactDetail, "title" | "content">;
type DetailResponse = { artifact: MatterBotArtifactDetail };

const shareMetadata = Schema.Struct({ version: Schema.Number, expiresAt: Schema.String });
const isShare = Schema.is(shareMetadata);
const isCreatedShare = Schema.is(Schema.Struct({ ...shareMetadata.fields, path: Schema.String }));

export function artifactShareOrigin(baseUrl: string) {
  const url = URL.parse(baseUrl);
  if (!url || (url.protocol !== "https:" && url.protocol !== "http:")) return null;
  const host = normalizeHostname(url.hostname);
  if (
    listensOnLoopback(host) ||
    host.endsWith(".localhost") ||
    /^::ffff:7f[\da-f]{2}:/.test(host)
  ) {
    return null;
  }
  return url.origin;
}

function path(botId: string, id?: string, version?: number) {
  const collection = `/api/mattr/native-bots/${encodeURIComponent(botId)}/artifacts`;
  return id === undefined
    ? collection
    : `${collection}/${encodeURIComponent(id)}${version === undefined ? "" : `?version=${version}`}`;
}

export const matterBotArtifactsApi = {
  async shareStatus(config: MatterApiConfig, botId: string, id: string, signal: AbortSignal) {
    const { share } = await matterApiRequest<{ share: unknown }>(
      config,
      `${path(botId, id)}/share`,
      { signal },
    );
    if (share === null) return null;
    if (!isShare(share) || !Number.isFinite(Date.parse(share.expiresAt))) {
      throw new Error("Invalid artifact share status");
    }
    return { version: share.version, expiresAt: share.expiresAt };
  },
  async createShare(config: MatterApiConfig, botId: string, current: MatterBotArtifact) {
    const origin = artifactShareOrigin(config.baseUrl);
    if (!origin) throw new Error("No remote artifact origin");
    const result = await matterApiRequest<unknown>(config, `${path(botId, current.id)}/share`, {
      method: "POST",
      body: { expectedVersion: current.version },
    });
    if (
      !isCreatedShare(result) ||
      result.version !== current.version ||
      !Number.isFinite(Date.parse(result.expiresAt)) ||
      !/^\/api\/mattr\/shared-artifact\?token=[A-Za-z0-9_-]+$/.test(result.path)
    ) {
      throw new Error("Invalid artifact share");
    }
    return {
      version: result.version,
      expiresAt: result.expiresAt,
      url: new URL(result.path, origin).href,
    };
  },
  async stopSharing(config: MatterApiConfig, botId: string, id: string) {
    const result = await matterApiRequest<{ ok: boolean }>(config, `${path(botId, id)}/share`, {
      method: "DELETE",
    });
    if (result.ok !== true) throw new Error("Invalid artifact revocation");
  },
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
