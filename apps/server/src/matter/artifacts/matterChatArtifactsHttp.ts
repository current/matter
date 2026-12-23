import {
  AuthAccessWriteScope,
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  isGuestShareExpired,
  MatterChatArtifactCreateRequest,
  MatterChatArtifactUpdateRequest,
  MatterChatArtifactShareRequest,
  MatterArtifactSlug,
  ThreadId,
  type MatterChatArtifactShare,
} from "@t3tools/contracts";
import * as ByteSize from "effect/ByteSize";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import {
  HttpIncomingMessage,
  HttpRouter,
  HttpServerResponse,
  HttpServerRequest,
} from "effect/http";
import {
  authenticate,
  catchAuthErrors,
  INVALID_REQUEST,
  json,
  readJson,
  readQuery,
} from "../../bots/matterHttp.ts";
import { PreviewBrowser } from "../../preview/PreviewBrowser.ts";
import { ProjectionStoreV2 } from "../../orchestration-v2/ProjectionStore.ts";
import { readerResponse } from "../bots/artifacts/artifactReader.ts";
import { printArtifactPdf } from "../bots/artifacts/artifactPdfFile.ts";
import type { MatterBotError } from "../bots/MatterBotStore.ts";
import * as Artifacts from "./MatterChatArtifacts.ts";
import * as Shares from "./MatterChatArtifactShares.ts";
import { makeShareUrls, makeShareOrigin } from "./shareUrls.ts";

const base = "/api/mattr/threads/:threadId/artifacts";
const shareSummary = "/api/mattr/threads/:threadId/share-summary";
const item = `${base}/:artifactId` as const;
const share = `${item}/share` as const;
const isThreadId = Schema.is(ThreadId);
const decodeCreate = Schema.decodeUnknownEffect(MatterChatArtifactCreateRequest);
const decodeUpdate = Schema.decodeUnknownEffect(MatterChatArtifactUpdateRequest);
const decodeShare = Schema.decodeUnknownEffect(MatterChatArtifactShareRequest);
const decodeSlug = Schema.decodeUnknownOption(MatterArtifactSlug);
const unavailable = HttpServerResponse.text("This link is unavailable or has expired.", {
  status: 404,
  headers: {
    "cache-control": "no-store",
    "referrer-policy": "no-referrer",
    "x-content-type-options": "nosniff",
  },
});
const publicReader = Effect.gen(function* () {
  const shares = yield* Shares.MatterChatArtifactShares;
  const render = yield* readerResponse;
  return (key: string, bySlug: boolean) =>
    shares.resolve(key, bySlug).pipe(
      Effect.map(render),
      Effect.orElseSucceed(() => unavailable),
    );
});

const normalizeHost = (raw: string | undefined) => {
  if (!raw) return null;
  const match = /^([a-z0-9.-]+)(?::([1-9][0-9]{0,4}))?$/.exec(raw.trim().toLowerCase());
  if (!match) return null;
  const portNum = match[2] ? Number(match[2]) : 443;
  if (portNum > 65535) return null;
  return { hostname: match[1]!, port: portNum === 443 ? "" : String(portNum) };
};

const matchesShareOrigin = (
  domain: string,
  hostHeader: string | undefined,
  forwardedHostHeader: string | undefined,
  isLoopbackPeer: boolean,
): boolean => {
  if (!URL.canParse(domain)) return false;
  const expected = new URL(domain);
  if (expected.protocol !== "https:") return false;
  const raw = isLoopbackPeer && forwardedHostHeader ? forwardedHostHeader : hostHeader;
  const actual = normalizeHost(raw);
  return (
    actual !== null &&
    actual.hostname === expected.hostname.toLowerCase() &&
    actual.port === expected.port
  );
};

export const rootReader = Effect.gen(function* () {
  const shareOrigin = yield* makeShareOrigin;
  const serve = yield* publicReader;
  return Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const path = request.url.split("?", 2)[0]!.split("#", 2)[0]!;
    if (!path.startsWith("/") || path.length > 65 || path.indexOf("/", 1) !== -1) return null;
    const slug = decodeSlug(path.slice(1));
    if (Option.isNone(slug)) return null;
    const domain = yield* shareOrigin;
    if (!domain) return null;
    const peer = Option.getOrUndefined(request.remoteAddress);
    const local = peer === "127.0.0.1" || peer === "::1" || peer === "::ffff:127.0.0.1";
    if (
      !matchesShareOrigin(domain, request.headers.host, request.headers["x-forwarded-host"], local)
    )
      return null;
    return yield* serve(slug.value, true);
  });
});

const version = Effect.map(readQuery, (q) => {
  const values = q.getAll("version");
  if (!values.length) return undefined;
  const n = Number(values[0]);
  return values.length === 1 && Number.isSafeInteger(n) && n > 0 && String(n) === values[0]
    ? n
    : null;
});
const statuses: Partial<Record<MatterBotError["reason"], number>> = {
  not_found: 404,
  conflict: 409,
  limit: 429,
  invalid_request: 400,
};
export const layer = Layer.unwrap(
  Effect.gen(function* () {
    const artifacts = yield* Artifacts.MatterChatArtifacts;
    const shares = yield* Shares.MatterChatArtifactShares;
    const shareUrls = yield* makeShareUrls;
    const links = Effect.fnUntraced(function* (
      s: Omit<MatterChatArtifactShare, "url" | "fallbackUrl">,
    ) {
      const path = s.slug ? `/a/${s.slug}` : `/a/t/${s.token}`;
      return { ...s, ...(yield* shareUrls(path, s.slug)) };
    });
    const browser = yield* PreviewBrowser;
    const projections = yield* Effect.serviceOption(ProjectionStoreV2);
    const serve = yield* publicReader;
    const route = <R>(
      method: "GET" | "POST" | "PATCH" | "DELETE",
      path: `/${string}`,
      handle: (
        thread: string,
        id: string,
      ) => Effect.Effect<HttpServerResponse.HttpServerResponse, MatterBotError, R>,
    ) =>
      HttpRouter.add(
        method,
        path,
        Effect.gen(function* () {
          if (path === share && method !== "DELETE")
            yield* authenticate(
              AuthOrchestrationOperateScope,
              AuthOrchestrationReadScope,
              AuthAccessWriteScope,
            );
          else yield* authenticate(AuthOrchestrationOperateScope, AuthOrchestrationReadScope);
          const { threadId, artifactId } = yield* HttpRouter.params;
          if (!isThreadId(threadId)) return INVALID_REQUEST;
          return yield* handle(threadId, artifactId ?? "");
        }).pipe(
          Effect.provideService(HttpIncomingMessage.MaxBodySize, ByteSize.bytes(2097152)),
          Effect.catchTags({
            MatterBotError: ({ reason }) =>
              Effect.succeed(json({ error: reason }, statuses[reason] ?? 500)),
          }),
          catchAuthErrors,
        ),
      );
    return Layer.mergeAll(
      HttpRouter.add(
        "GET",
        "/a/t/:token",
        Effect.gen(function* () {
          const { token } = yield* HttpRouter.params;
          return token && /^[A-Za-z0-9_-]{43}$/.test(token)
            ? yield* serve(token, false)
            : unavailable;
        }),
        { redactedParams: ["token"] },
      ),
      HttpRouter.add(
        "GET",
        "/a/:slug",
        Effect.gen(function* () {
          const slug = decodeSlug((yield* HttpRouter.params).slug);
          return Option.isSome(slug) ? yield* serve(slug.value, true) : unavailable;
        }),
      ),
      route("GET", shareSummary, (t) =>
        Effect.gen(function* () {
          const artifactLinks = yield* shares.countActiveForThread(t);
          const nowMs = DateTime.toEpochMillis(yield* DateTime.now);
          const guestLink = Option.isSome(projections)
            ? yield* projections.value.getThreadRecords(ThreadId.make(t), []).pipe(
                Effect.map(
                  ({ thread }) =>
                    thread.deletedAt === null &&
                    thread.guestShare != null &&
                    !isGuestShareExpired(thread.guestShare, nowMs),
                ),
                Effect.orElseSucceed(() => false),
              )
            : false;
          return json({ artifactLinks, guestLink });
        }),
      ),
      route("GET", base, (t) =>
        Effect.gen(function* () {
          return json({
            artifacts: yield* artifacts.list(t, (yield* readQuery).get("trash") === "true"),
          });
        }),
      ),
      route("POST", base, (t) =>
        Effect.gen(function* () {
          const input = yield* readJson(decodeCreate);
          return input
            ? json({ artifact: yield* artifacts.create(t, input) }, 201)
            : INVALID_REQUEST;
        }),
      ),
      route("GET", item, (t, id) =>
        Effect.gen(function* () {
          const v = yield* version;
          if (v === null) return INVALID_REQUEST;
          const artifact = yield* artifacts.read(t, id, v);
          return json({
            artifact:
              artifact.kind === "doc" && Option.isSome(yield* browser.installed)
                ? { ...artifact, canExportPdf: true }
                : artifact,
          });
        }),
      ),
      route("PATCH", item, (t, id) =>
        Effect.gen(function* () {
          const input = yield* readJson(decodeUpdate);
          return input
            ? json({ artifact: yield* artifacts.update(t, id, input) })
            : INVALID_REQUEST;
        }),
      ),
      route("DELETE", item, (t, id) =>
        Effect.gen(function* () {
          const v = yield* version;
          if (v === null) return INVALID_REQUEST;
          if ((yield* readQuery).get("purge") === "true") yield* artifacts.purge(t, id, v);
          else yield* artifacts.trash(t, id, v);
          return json({ ok: true });
        }),
      ),
      route("POST", `${item}/restore`, (t, id) =>
        artifacts.restore(t, id).pipe(Effect.map((artifact) => json({ artifact }))),
      ),
      route("GET", `${item}/versions`, (t, id) =>
        artifacts.listVersions(t, id).pipe(Effect.map((versions) => json({ versions }))),
      ),
      route("GET", `${item}/pdf`, (t, id) =>
        Effect.gen(function* () {
          const v = yield* version;
          if (v === null) return INVALID_REQUEST;
          const doc = yield* artifacts.read(t, id, v);
          const file = yield* printArtifactPdf(doc).pipe(
            Effect.provideService(PreviewBrowser, browser),
          );
          if (!file) return json({ error: "pdf_unavailable" }, 503);
          yield* artifacts.read(t, id, doc.version);
          return HttpServerResponse.uint8Array(file.bytes, {
            contentType: file.mimeType,
            headers: {
              "cache-control": "private, no-store",
              "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(file.name)}`,
              "content-security-policy": "sandbox",
              "x-content-type-options": "nosniff",
            },
          });
        }),
      ),
      route("GET", share, (t, id) =>
        Effect.gen(function* () {
          const s = yield* shares.status(t, id);
          return json({ share: s ? yield* links(s) : null });
        }),
      ),
      route("POST", share, (t, id) =>
        Effect.gen(function* () {
          const input = yield* readJson(decodeShare);
          if (!input) return INVALID_REQUEST;
          return json(yield* links(yield* shares.create(t, id, input)));
        }),
      ),
      route("PATCH", share, (t, id) =>
        Effect.gen(function* () {
          const input = yield* readJson(decodeShare);
          if (!input) return INVALID_REQUEST;
          yield* shares.refresh(t, id, input.expectedVersion);
          return json({ ok: true });
        }),
      ),
      route("DELETE", share, (t, id) => shares.revoke(t, id).pipe(Effect.as(json({ ok: true })))),
    );
  }),
).pipe(Layer.provide([Artifacts.layer, Shares.layer]));
