import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import {
  MatterChatArtifact,
  MatterChatArtifactDetail,
  MatterChatArtifactShare,
  MatterChatArtifactShareStatus,
  type MatterChatArtifactCreateRequest,
  type MatterChatArtifactUpdateRequest,
  type MatterChatArtifactShareRequest,
} from "@t3tools/contracts/matterChatArtifacts";
import * as Schema from "effect/Schema";
import {
  artifactPdfName,
  PDF_MIME,
  readArtifactPdfResponse,
} from "@t3tools/shared/matterArtifactFile";
import {
  artifactShareOrigin,
  parseArtifactSlug,
  resolveCanonicalArtifactShareUrl,
} from "./artifactSharing";
import { ArtifactsUnavailable } from "./matterBotArtifacts";
import { botComputerOrigin, matterBotsDownload, matterBotsRequest } from "./matterBots";

const isList = Schema.is(Schema.Struct({ artifacts: Schema.Array(MatterChatArtifact) }));
const isDetail = Schema.is(Schema.Struct({ artifact: MatterChatArtifactDetail }));
const isStatus = Schema.is(MatterChatArtifactShareStatus);
const isShare = Schema.is(MatterChatArtifactShare);
const isOk = Schema.is(Schema.Struct({ ok: Schema.Literal(true) }));

function link(share: MatterChatArtifactShare, origin: string | null, customDomain: string | null) {
  const slug = share.slug ?? undefined;
  if (slug !== undefined && parseArtifactSlug(slug) !== slug) throw new ArtifactsUnavailable();
  const { version, followLatest, expiresAt } = share;
  if (share.hosted) return { url: share.url, slug, version, followLatest, expiresAt, hosted: true };
  const tokenPath = "/a/t/" + share.token;
  const canonical = artifactShareOrigin(share.url);
  const base =
    canonical && share.url === canonical + tokenPath
      ? canonical
      : (customDomain && artifactShareOrigin(customDomain)) || origin;
  const url = slug
    ? resolveCanonicalArtifactShareUrl({ url: share.url, origin, customDomain, slug })
    : /^[A-Za-z0-9_-]{43}$/.test(share.token) && base
      ? base + tokenPath
      : null;
  return {
    url,
    slug,
    version,
    followLatest,
    expiresAt,
    hosted: false,
  };
}

export function chatArtifacts({ environmentId, threadId }: ScopedThreadRef) {
  const base = "/api/mattr/threads/" + encodeURIComponent(threadId) + "/artifacts";
  const item = (id: string) => base + "/" + encodeURIComponent(id);
  const request = (input: Parameters<typeof matterBotsRequest>[1]) =>
    matterBotsRequest<unknown>(environmentId, input);
  const detail = (reply: unknown, id?: string, version?: number) => {
    if (
      !isDetail(reply) ||
      reply.artifact.threadId !== threadId ||
      reply.artifact.trashedAt !== null ||
      (id !== undefined && reply.artifact.id !== id) ||
      (version !== undefined && reply.artifact.version !== version)
    )
      throw new ArtifactsUnavailable();
    return reply.artifact;
  };
  const list = async (trash = false) => {
    const reply = await request({ method: "GET", path: base + (trash ? "?trash=true" : "") });
    if (
      !isList(reply) ||
      reply.artifacts.some(
        (file) => file.threadId !== threadId || (file.trashedAt !== null) !== trash,
      )
    )
      throw new ArtifactsUnavailable();
    return reply.artifacts;
  };
  const read = async (id: string, version?: number, allowed?: () => boolean) =>
    detail(
      await request({
        method: "GET",
        path: item(id) + (version === undefined ? "" : "?version=" + version),
        ...(allowed && { allowed }),
      }),
      id,
      version,
    );
  const remove = async (file: MatterChatArtifact, purge = false) => {
    if (file.threadId !== threadId || (file.trashedAt !== null) !== purge)
      throw new ArtifactsUnavailable();
    const reply = await request({
      method: "DELETE",
      path: item(file.id) + "?version=" + file.version + (purge ? "&purge=true" : ""),
    });
    if (!isOk(reply)) throw new ArtifactsUnavailable();
  };
  return {
    list,
    read,
    async create(body: MatterChatArtifactCreateRequest, allowed: () => boolean) {
      return detail(await request({ method: "POST", path: base, body, allowed }), undefined, 1);
    },
    async update(id: string, body: MatterChatArtifactUpdateRequest, allowed?: () => boolean) {
      const file = detail(
        await request({ method: "PATCH", path: item(id), body, ...(allowed && { allowed }) }),
        id,
        body.expectedVersion + 1,
      );
      if (file.title !== body.title || file.content !== body.content)
        throw new ArtifactsUnavailable();
      return file;
    },
    trash: (file: MatterChatArtifact) => remove(file),
    deletePermanently: (file: MatterChatArtifact) => remove(file, true),
    async restore(file: MatterChatArtifact) {
      if (file.threadId !== threadId || !file.trashedAt) throw new ArtifactsUnavailable();
      return detail(
        await request({ method: "POST", path: item(file.id) + "/restore" }),
        file.id,
        file.version,
      );
    },
    async pdf(file: MatterChatArtifactDetail, signal: AbortSignal) {
      if (signal.aborted || file.threadId !== threadId || file.kind !== "doc" || !file.canExportPdf)
        throw new ArtifactsUnavailable();
      const bytes = await matterBotsDownload(environmentId, {
        path: item(file.id) + "/pdf?version=" + file.version,
        accept: PDF_MIME,
        timeoutMs: 60000,
        signal,
        read: readArtifactPdfResponse,
      });
      return { bytes, attachment: { name: artifactPdfName(file), mimeType: PDF_MIME } };
    },
    async shareStatus(origin: string | null, customDomain: string | null, id: string) {
      const reply = await request({ method: "GET", path: item(id) + "/share" });
      if (!isStatus(reply)) throw new ArtifactsUnavailable();
      return {
        canFollowLatest: true,
        ...(reply.hosting ? { hosting: reply.hosting } : {}),
        share: reply.share && link(reply.share, origin, customDomain),
      };
    },
    async createShare(
      id: string,
      expectedVersion: number,
      origin: string | null,
      followLatest: boolean,
      options: { slug: string | undefined; customDomain: string | null; hosted?: boolean },
    ) {
      const { slug, customDomain, hosted = false } = options;
      if (
        !hosted &&
        !customDomain &&
        (!origin || artifactShareOrigin(botComputerOrigin(environmentId)) !== origin)
      )
        throw new ArtifactsUnavailable();
      const body: MatterChatArtifactShareRequest = {
        expectedVersion,
        followLatest,
        ...(slug ? { slug } : {}),
        ...(hosted ? { host: "matter" as const } : {}),
      };
      const reply = await request({ method: "POST", path: item(id) + "/share", body });
      if (
        !isShare(reply) ||
        reply.version !== expectedVersion ||
        reply.followLatest !== followLatest ||
        reply.slug !== (slug ?? null) ||
        (reply.hosted === true) !== hosted ||
        !reply.expiresAt
      )
        throw new ArtifactsUnavailable();
      const created = link(reply, origin, customDomain);
      if (!created.url) throw new ArtifactsUnavailable();
      return { ...created, url: created.url, expiresAt: reply.expiresAt };
    },
    async shareConflict(id: string, version: number) {
      const latest = (await list()).find((file) => file.id === id);
      if (!latest) throw new ArtifactsUnavailable();
      return latest.version === version ? "slug" : "version";
    },
    async refreshShare(id: string, expectedVersion: number) {
      const reply = await request({
        method: "PATCH",
        path: item(id) + "/share",
        body: { expectedVersion },
      });
      if (!isOk(reply)) throw new ArtifactsUnavailable();
    },
    async revokeShare(id: string) {
      if (!isOk(await request({ method: "DELETE", path: item(id) + "/share" })))
        throw new ArtifactsUnavailable();
    },
  };
}

const cardExcerpts = new Map<string, string>();
const cardLists = new Map<string, Promise<unknown>>();
const cardKey = (id: string, version: number) => id + ":" + version;

export const knownArtifactExcerpt = (id: string, version: number) =>
  cardExcerpts.get(cardKey(id, version));

/** The words a chat's cards show, read once for all the cards that ask together. */
export async function loadArtifactExcerpt(thread: ScopedThreadRef, id: string, version: number) {
  const key = JSON.stringify([thread.environmentId, thread.threadId]);
  const pending =
    cardLists.get(key) ??
    chatArtifacts(thread)
      .list()
      .then((files) => {
        if (cardExcerpts.size > 1000) cardExcerpts.clear();
        for (const { id: file, turns } of files)
          for (const turn of turns ?? [])
            cardExcerpts.set(cardKey(file, turn.version), turn.excerpt);
      })
      .finally(() => cardLists.delete(key));
  cardLists.set(key, pending);
  await pending;
  return knownArtifactExcerpt(id, version) ?? "";
}
