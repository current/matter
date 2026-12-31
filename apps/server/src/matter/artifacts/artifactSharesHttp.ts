import {
  AuthAccessWriteScope,
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
} from "@t3tools/contracts/auth";
import {
  MATTER_ARTIFACT_SHARES_PATH,
  type MatterArtifactSharedItem,
  type MatterArtifactSharedList,
} from "@t3tools/contracts/matterChatArtifacts";
import { isHostedPageId } from "@t3tools/shared/matterShareHost";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as HttpRouter from "effect/http/HttpRouter";
import * as SqlClient from "effect/sql/SqlClient";
import { failEnvironmentScopeRequired } from "../../auth/http.ts";
import {
  authenticate,
  catchAuthErrors,
  INVALID_REQUEST,
  json,
  readQuery,
} from "../../bots/matterHttp.ts";
import { MatterBotError, SHARE_FAILURE_STATUS } from "../bots/MatterBotStore.ts";
import * as Bots from "../bots/MatterBotService.ts";
import * as BotShares from "../bots/artifacts/MatterBotArtifactShares.ts";
import * as Publisher from "./ArtifactSharePublisher.ts";
import { decodeHostedKey } from "./HostedPages.ts";
import { storage } from "./MatterChatArtifacts.ts";
import * as Shares from "./MatterChatArtifactShares.ts";
import { makeShareHosting, makeShareOrigin } from "./shareUrls.ts";

const orGone = <A, R>(status: Effect.Effect<A, MatterBotError, R>) =>
  Effect.catchIf(
    status,
    ({ reason }) => reason === "not_found" || reason === "disabled",
    () => Effect.succeed(null),
  );

type Row = {
  id: string;
  ownerId: string;
  owner: string | null;
  title: string;
  slug: string | null;
  key: string | null;
};

/** The one list of what is shared from here, and the way to stop it. */
const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const publisher = yield* Publisher.optional;
  const shares = yield* Shares.MatterChatArtifactShares;
  const botShares = yield* BotShares.MatterBotArtifactShares;
  const bots = yield* Bots.MatterBotService;
  const ownDomain = yield* makeShareOrigin;
  const shareHosting = yield* makeShareHosting;

  const local = Effect.fn("ArtifactShares.local")(function* () {
    const domain = yield* ownDomain;
    const at = DateTime.formatIso(yield* DateTime.now);
    const chatRows = yield* sql<Row>`
      SELECT a.id,a.thread_id AS ownerId,t.title AS owner,v.title,s.slug,s.publish_key AS key
      FROM matter_chat_artifact_shares s JOIN matter_chat_artifacts a ON a.id=s.artifact_id
      JOIN matter_chat_artifact_versions v ON v.artifact_id=a.id AND v.version=a.version
      LEFT JOIN orchestration_v2_projection_threads t ON t.thread_id=a.thread_id
      WHERE a.trashed_at IS NULL AND t.deleted_at IS NULL AND (s.expires_at IS NULL OR s.expires_at>${at})
      ORDER BY v.updated_at DESC`.pipe(Effect.mapError(storage));
    const botRows = yield* sql<Row>`
      SELECT a.id,a.bot_id AS ownerId,NULL AS owner,v.title,NULL AS slug,s.publish_key AS key
      FROM matter_bot_artifact_shares s JOIN matter_bot_artifacts a ON a.id=s.artifact_id
      JOIN matter_bot_artifact_versions v ON v.artifact_id=a.id AND v.version=a.version
      WHERE s.expires_at>${at} ORDER BY v.updated_at DESC`.pipe(Effect.mapError(storage));
    const items: Array<MatterArtifactSharedItem & { pageId: string | null }> = [];
    const add = (
      kind: "chat" | "bot",
      row: Row,
      live: { expiresAt: string | null; slug?: string | null; url: string | null } | null,
      name: string,
    ) => {
      if (!live) return;
      items.push({
        key: `${kind}:${row.id}`,
        title: row.title,
        source: { kind, id: row.ownerId, name, artifactId: row.id },
        host: live.url ? "matter" : domain ? "domain" : "computer",
        url: live.url ?? (domain && live.slug ? `${domain}/${live.slug}` : null),
        expiresAt: live.expiresAt,
        pageId: live.url ? (decodeHostedKey(row.key)?.id ?? null) : null,
      });
    };
    for (const row of chatRows) {
      const live = yield* shares.status(row.ownerId, row.id).pipe(orGone);
      add("chat", row, live && { ...live, url: live.hostedUrl }, row.owner ?? "");
    }
    for (const row of botRows) {
      const live = yield* botShares.status(row.ownerId, row.id).pipe(orGone);
      if (live)
        add("bot", row, { ...live, url: live.url ?? null }, (yield* bots.get(row.ownerId)).name);
    }
    return items;
  });

  const list = Effect.fn("ArtifactShares.list")(function* (seesAccount: boolean) {
    const here = yield* local();
    const pages = seesAccount ? publisher.hosted?.list() : null;
    const account = yield* (pages ?? Effect.succeed(null)).pipe(
      Effect.map((pages) => ({ pages: pages ?? [], incomplete: false })),
      Effect.orElseSucceed(() => ({ pages: [], incomplete: true })),
    );
    const linked = new Set(here.map(({ pageId }) => pageId));
    const hosting = yield* shareHosting;
    return {
      shares: [
        ...here.map(({ pageId: _, ...item }) => item),
        ...account.pages
          .filter(({ id }) => !linked.has(id))
          .map(({ id, title, url, expiresAt }) => ({
            key: `page:${id}`,
            title,
            source: null,
            host: "matter" as const,
            url,
            expiresAt,
          })),
      ],
      ...(hosting ? { hosting } : {}),
      incomplete: account.incomplete,
    } satisfies MatterArtifactSharedList;
  });

  const stopLocal = ({ source }: MatterArtifactSharedItem) =>
    source?.kind === "chat"
      ? shares.revoke(source.id, source.artifactId)
      : source
        ? botShares.revoke(source.id, source.artifactId)
        : Effect.void;
  const pageId = (key: string) => {
    const [kind, id = ""] = key.split(":");
    return kind === "page" && isHostedPageId(id) ? id : null;
  };
  const stop = Effect.fn("ArtifactShares.stop")(function* (key: string) {
    const id = pageId(key);
    if (id && publisher.hosted) return yield* publisher.hosted.endById(id);
    const item = (yield* local()).find((item) => item.key === key);
    if (!item) return yield* new MatterBotError({ reason: "not_found" });
    yield* stopLocal(item);
  });
  const stopAll = Effect.fn("ArtifactShares.stopAll")(function* (seesAccount: boolean) {
    const { hosted } = publisher;
    const isWhole = seesAccount && hosted && (yield* hosted.isSignedIn);
    const steps = [...(yield* local()).map(stopLocal), ...(isWhole ? [hosted.endAll()] : [])];
    const [, failures] = yield* Effect.partition(steps, (step) => step);
    if (failures[0]) return yield* failures[0];
  });
  return { list, stop, stopAll, pageId };
});

const failed = ({ reason }: MatterBotError) =>
  Effect.succeed(json({ error: reason }, statuses[reason] ?? 500));
const statuses: Partial<Record<MatterBotError["reason"], number>> = {
  not_found: 404,
  ...SHARE_FAILURE_STATUS,
};

const authenticateShares = authenticate(AuthOrchestrationReadScope, AuthOrchestrationOperateScope);
/** Pages from the account's other computers are not this computer's, so they take more than using it. */
const managesAccess = ({ scopes }: Effect.Success<typeof authenticateShares>) =>
  scopes.includes(AuthAccessWriteScope);

export const layer = Layer.unwrap(
  Effect.gen(function* () {
    const service = yield* make;
    return Layer.mergeAll(
      HttpRouter.add(
        "GET",
        MATTER_ARTIFACT_SHARES_PATH,
        Effect.gen(function* () {
          return json(yield* service.list(managesAccess(yield* authenticateShares)));
        }).pipe(Effect.catchTags({ MatterBotError: failed }), catchAuthErrors),
      ),
      HttpRouter.add(
        "DELETE",
        MATTER_ARTIFACT_SHARES_PATH,
        Effect.gen(function* () {
          const session = yield* authenticateShares;
          const query = yield* readQuery;
          const key = query.get("key");
          if (query.size !== 1 || (!key && query.get("all") !== "true")) return INVALID_REQUEST;
          if (key && service.pageId(key) && !managesAccess(session))
            return yield* failEnvironmentScopeRequired(AuthAccessWriteScope);
          yield* key ? service.stop(key) : service.stopAll(managesAccess(session));
          return json({ ok: true });
        }).pipe(Effect.catchTags({ MatterBotError: failed }), catchAuthErrors),
      ),
    );
  }),
).pipe(Layer.provide([Shares.layer, BotShares.layer]));
