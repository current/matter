import {
  MatterBotArtifact,
  MatterBotArtifactDetail,
  MatterBotArtifactShareResult,
  MatterBotArtifactShareStatus,
  MatterBotTrashedArtifact,
  type MatterBotArtifactCreateRequest,
  type MatterBotArtifactAccessRequest,
  type MatterBotArtifactOperatorUpdateRequest,
  type MatterBotArtifactShare,
  type MatterBotArtifactShareRequest,
} from "@t3tools/contracts/matterBotArtifacts";
import { listensOnLoopback, normalizeHostname } from "@t3tools/shared/hostClassification";
import {
  prepareArtifactReview,
  saveArtifactReview,
  type ArtifactReview,
} from "@t3tools/shared/matterArtifactComparison";
import * as Schema from "effect/Schema";

import { resolveCanonicalArtifactShareUrl } from "@t3tools/shared/matterArtifactLinks";
import { artifactLink } from "../../artifacts/artifactLinks";
import { MatterApiError, matterApiRequest, type MatterApiConfig } from "../../../addons/matterApi";

export const isArtifactApiError = Schema.is(MatterApiError);

export function artifactErrorCode(error: unknown) {
  return isArtifactApiError(error) ? error.code : undefined;
}

export type ArtifactDraft = Pick<MatterBotArtifactDetail, "title" | "content">;
type DetailResponse = { artifact: MatterBotArtifactDetail; canTrash?: true };

const isTrashList = Schema.is(Schema.Array(MatterBotTrashedArtifact));
const isArtifact = Schema.is(MatterBotArtifact);
export const isArtifactDetail = Schema.is(MatterBotArtifactDetail);
const isShareStatus = Schema.is(MatterBotArtifactShareStatus);
const isCreatedShare = Schema.is(MatterBotArtifactShareResult);

function shareDetails({
  version,
  expiresAt,
  followLatest,
  slug,
  url,
  fallbackUrl,
  hosted,
}: MatterBotArtifactShare) {
  return {
    version,
    expiresAt,
    slug,
    ...(url ? { url } : {}),
    ...(hosted ? { hosted } : {}),
    ...(fallbackUrl ? { fallbackUrl } : {}),
    followLatest: followLatest === true,
  };
}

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

async function library(config: MatterApiConfig, botId: string, signal: AbortSignal) {
  const result = await matterApiRequest<{
    artifacts: MatterBotArtifact[];
    canTrash?: true;
    canProtect?: true;
  }>(config, path(botId), { signal });
  // Some older hosts answer unknown routes with a bot record.
  return Array.isArray(result.artifacts)
    ? {
        artifacts: result.artifacts,
        canTrash: result.canTrash === true,
        canProtect: result.canProtect === true,
      }
    : null;
}

function detail(
  config: MatterApiConfig,
  botId: string,
  id: string,
  signal: AbortSignal,
  version?: number,
) {
  return matterApiRequest<DetailResponse>(config, path(botId, id, version), { signal });
}

type RecoveryTarget = Pick<
  MatterBotArtifact,
  "id" | "botId" | "version" | "botReadOnly" | "botAccessVersion"
> & {
  kind: MatterBotArtifact["kind"] | undefined;
  createdAt: string | undefined;
};

function requestSignal(signal: AbortSignal) {
  return AbortSignal.any([signal, AbortSignal.timeout(30_000)]);
}

export async function readArtifactRecovery(
  config: MatterApiConfig,
  target: RecoveryTarget,
  draft: ArtifactDraft | null,
  signal: AbortSignal,
) {
  const { id, botId, botAccessVersion } = target;
  const latest = await matterBotArtifactsApi.read(config, botId, id, requestSignal(signal));
  if (
    !isArtifactDetail(latest) ||
    !Number.isFinite(Date.parse(latest.updatedAt)) ||
    !Number.isFinite(Date.parse(latest.createdAt)) ||
    (target.createdAt !== undefined && latest.createdAt !== target.createdAt) ||
    (botAccessVersion !== undefined &&
      (latest.botAccessVersion === undefined ||
        latest.botAccessVersion < botAccessVersion ||
        (latest.botAccessVersion === botAccessVersion &&
          latest.botReadOnly !== target.botReadOnly)))
  )
    return "invalid";
  const base = { id, botId, kind: target.kind ?? latest.kind, version: target.version };
  // Discard can load a verified older host and must also work when the draft itself is invalid.
  const review = prepareArtifactReview(base, latest, draft ?? latest);
  if (review === "invalid") return review;
  return draft ? review : { loaded: latest };
}

export function saveReviewedArtifact(
  config: MatterApiConfig,
  review: ArtifactReview,
  signal: AbortSignal,
  current: () => boolean,
) {
  const { botId, id } = review.latest;
  return saveArtifactReview(review, {
    current: () => !signal.aborted && current(),
    update: (latest, input) =>
      matterBotArtifactsApi.update(
        config,
        botId,
        latest,
        input,
        latest.botAccessVersion,
        requestSignal(signal),
      ),
    read: (version) =>
      matterBotArtifactsApi.read(config, botId, id, requestSignal(signal), version),
    isConflict: (error) => isArtifactApiError(error) && error.status === 409,
  });
}

export async function copyReviewedDraft(
  config: MatterApiConfig,
  source: MatterBotArtifactDetail,
  draft: MatterBotArtifactCreateRequest,
  protect: boolean,
  signal: AbortSignal,
) {
  const copy = await matterBotArtifactsApi.create(
    config,
    source.botId,
    { ...draft, ...(protect ? { botReadOnly: true } : {}) },
    signal,
  );
  if (
    !isArtifactDetail(copy) ||
    copy.id === source.id ||
    copy.botId !== source.botId ||
    copy.version !== 1 ||
    copy.kind !== draft.kind ||
    copy.title !== draft.title ||
    copy.content !== draft.content
  )
    throw new Error("Invalid artifact copy");
  return copy;
}

export const matterBotArtifactsApi = {
  library,
  detail,
  async shareStatus(config: MatterApiConfig, botId: string, id: string, signal: AbortSignal) {
    const result = await matterApiRequest<unknown>(config, `${path(botId, id)}/share`, { signal });
    if (
      !isShareStatus(result) ||
      (result.share && !Number.isFinite(Date.parse(result.share.expiresAt)))
    ) {
      throw new Error("Invalid artifact share status");
    }
    return {
      share: result.share && shareDetails(result.share),
      canFollowLatest: result.canFollowLatest === true,
      hosting: result.hosting,
    };
  },
  async createShare(
    config: MatterApiConfig,
    botId: string,
    current: MatterBotArtifact,
    followLatest: boolean,
    slug?: string,
    domain: string | null = null,
    hostedOrigin: string | null = null,
  ) {
    const origin = hostedOrigin ?? domain ?? artifactShareOrigin(config.baseUrl);
    if (!origin) throw new Error("No remote artifact origin");
    const result = await matterApiRequest<unknown>(config, `${path(botId, current.id)}/share`, {
      method: "POST",
      body: {
        expectedVersion: current.version,
        ...(slug ? { slug } : {}),
        ...(followLatest ? { followLatest: true } : {}),
        ...(hostedOrigin ? { host: "matter" as const } : {}),
      } satisfies MatterBotArtifactShareRequest,
    });
    if (
      !isCreatedShare(result) ||
      result.version !== current.version ||
      (result.followLatest ?? false) !== followLatest ||
      !Number.isFinite(Date.parse(result.expiresAt)) ||
      result.slug !== slug ||
      (result.hosted === true) !== (hostedOrigin !== null) ||
      (hostedOrigin
        ? !result.url || URL.parse(result.url)?.origin !== hostedOrigin
        : slug
          ? result.path !== "/a/" + slug
          : !/^\/api\/mattr\/shared-artifact\?token=[A-Za-z0-9_-]+$/.test(result.path))
    ) {
      throw new Error("Invalid artifact share");
    }
    if (hostedOrigin && result.url) return { share: shareDetails(result), url: result.url };
    const canonical =
      resolveCanonicalArtifactShareUrl({
        url: result.url,
        path: result.path,
        slug,
        origin: artifactShareOrigin(config.baseUrl),
        customDomain: domain,
      }) ?? (slug ? artifactLink(origin, domain, slug) : new URL(result.path, origin).href);
    return {
      share: shareDetails(result),
      url: canonical,
    };
  },
  refreshShare(config: MatterApiConfig, botId: string, current: MatterBotArtifact) {
    return matterApiRequest(config, `${path(botId, current.id)}/share`, {
      method: "PATCH",
      body: { expectedVersion: current.version },
    });
  },
  async stopSharing(config: MatterApiConfig, botId: string, id: string) {
    const result = await matterApiRequest<{ ok: boolean }>(config, `${path(botId, id)}/share`, {
      method: "DELETE",
    });
    if (result.ok !== true) throw new Error("Invalid artifact revocation");
  },
  async list(config: MatterApiConfig, botId: string, signal: AbortSignal) {
    return (await library(config, botId, signal))?.artifacts ?? null;
  },
  async read(
    config: MatterApiConfig,
    botId: string,
    id: string,
    signal: AbortSignal,
    version?: number,
  ) {
    return (await detail(config, botId, id, signal, version)).artifact;
  },
  async listTrash(config: MatterApiConfig, botId: string, signal: AbortSignal) {
    const { items } = await matterApiRequest<{ items: unknown }>(
      config,
      `${path(botId)}/trash/items`,
      { signal },
    );
    if (
      !isTrashList(items) ||
      items.some((item) => item.botId !== botId || !Number.isFinite(Date.parse(item.trashedAt)))
    ) {
      throw new Error("Invalid artifact trash list");
    }
    return items;
  },
  async trash(config: MatterApiConfig, botId: string, current: MatterBotArtifact) {
    const result = await matterApiRequest<{ ok: boolean }>(
      config,
      `${path(botId, current.id)}/trash`,
      {
        method: "POST",
        body: { expectedVersion: current.version },
      },
    );
    if (result.ok !== true) throw new Error("Invalid artifact trash response");
  },
  async restore(config: MatterApiConfig, botId: string, item: MatterBotTrashedArtifact) {
    const { artifact } = await matterApiRequest<{ artifact: unknown }>(
      config,
      `${path(botId, item.id)}/restore`,
      {
        method: "POST",
        body: { trashId: item.trashId },
      },
    );
    if (!isArtifact(artifact) || artifact.botId !== botId || artifact.id !== item.id) {
      throw new Error("Invalid restored artifact");
    }
    return artifact;
  },
  async deletePermanently(config: MatterApiConfig, botId: string, item: MatterBotTrashedArtifact) {
    const result = await matterApiRequest<{ ok: boolean }>(
      config,
      `${path(botId, item.id)}/trash?trashId=${encodeURIComponent(item.trashId)}`,
      { method: "DELETE" },
    );
    if (result.ok !== true) throw new Error("Invalid artifact deletion response");
  },
  async create(
    config: MatterApiConfig,
    botId: string,
    draft: MatterBotArtifactCreateRequest & { readonly botReadOnly?: boolean },
    signal?: AbortSignal,
  ) {
    const { botReadOnly, kind, title, content } = draft;
    // A host that predates protection could silently drop a new field on ordinary creation.
    const target = botReadOnly ? `${path(botId)}/protected` : path(botId);
    const { artifact } = await matterApiRequest<DetailResponse>(config, target, {
      method: "POST",
      body: { kind, title, content },
      ...(signal ? { signal: requestSignal(signal) } : {}),
    });
    if (
      botReadOnly &&
      (!isArtifactDetail(artifact) ||
        artifact.botId !== botId ||
        artifact.botReadOnly !== true ||
        artifact.botAccessVersion !== 0 ||
        artifact.version !== 1 ||
        artifact.kind !== kind ||
        artifact.title !== title.trim() ||
        artifact.content !== content)
    ) {
      throw new Error("This host could not confirm artifact protection");
    }
    return artifact;
  },
  async changeBotAccess(
    config: MatterApiConfig,
    botId: string,
    current: MatterBotArtifactDetail,
    botReadOnly: boolean,
  ) {
    if (
      current.botId !== botId ||
      current.botAccessVersion === undefined ||
      current.botReadOnly === undefined ||
      current.botReadOnly === botReadOnly
    )
      throw new Error("Artifact access is unavailable");
    const { artifact } = await matterApiRequest<DetailResponse>(
      config,
      `${path(botId, current.id)}/bot-access`,
      {
        method: "PUT",
        body: {
          expectedVersion: current.version,
          expectedAccessVersion: current.botAccessVersion,
          botReadOnly,
        } satisfies MatterBotArtifactAccessRequest,
      },
    );
    if (
      !isArtifactDetail(artifact) ||
      artifact.id !== current.id ||
      artifact.botId !== botId ||
      artifact.kind !== current.kind ||
      artifact.version !== current.version ||
      artifact.title !== current.title ||
      artifact.content !== current.content ||
      artifact.botReadOnly !== botReadOnly ||
      artifact.botAccessVersion !== current.botAccessVersion + 1
    ) {
      throw new Error("This host could not confirm artifact access");
    }
    return artifact;
  },
  async update(
    config: MatterApiConfig,
    botId: string,
    current: MatterBotArtifact,
    draft: ArtifactDraft,
    expectedAccessVersion?: number,
    signal?: AbortSignal,
  ) {
    const { artifact } = await matterApiRequest<DetailResponse>(config, path(botId, current.id), {
      method: "PUT",
      ...(signal ? { signal } : {}),
      body: {
        title: draft.title,
        content: draft.content,
        expectedVersion: current.version,
        ...(expectedAccessVersion !== undefined ? { expectedAccessVersion } : {}),
      } satisfies MatterBotArtifactOperatorUpdateRequest,
    });
    return artifact;
  },
  remove(config: MatterApiConfig, botId: string, current: MatterBotArtifact) {
    return matterApiRequest<{ ok: true }>(config, path(botId, current.id, current.version), {
      method: "DELETE",
    });
  },
};
