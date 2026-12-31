import { makeShareHosting, makeShareUrls } from "../../artifacts/shareUrls.ts";
import {
  AuthAccessWriteScope,
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
} from "@t3tools/contracts/auth";
import {
  MatterBotArtifactAccessRequest,
  MatterBotArtifactCreateRequest,
  MatterBotArtifactRestoreRequest,
  MatterBotArtifactShareRequest,
  MatterBotArtifactTrashRequest,
  MatterBotArtifactOperatorUpdateRequest,
  type MatterBotArtifactDetail,
  type MatterBotArtifactShareResult,
  type MatterBotArtifactShareStatus,
} from "@t3tools/contracts/matterBotArtifacts";
import * as ByteSize from "effect/ByteSize";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as HttpIncomingMessage from "effect/http/HttpIncomingMessage";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import {
  authenticate,
  catchAuthErrors,
  INVALID_REQUEST,
  json,
  readJson,
  readQuery,
} from "../../../bots/matterHttp.ts";
import { PreviewBrowser } from "../../../preview/PreviewBrowser.ts";
import * as Bots from "../MatterBotService.ts";
import { type MatterBotError, SHARE_FAILURE_STATUS } from "../MatterBotStore.ts";
import * as Artifacts from "./MatterBotArtifacts.ts";
import * as Shares from "./MatterBotArtifactShares.ts";
import { readArtifactPdf } from "./artifactPdfFile.ts";
import { readerResponse } from "../../artifacts/readerPage.ts";

const base = "/api/mattr/native-bots/:id/artifacts";
const item = `${base}/:artifactId` as const;
const protectedCreate = `${base}/protected` as const;
const botAccess = `${item}/bot-access` as const;
const pdf = `${item}/pdf` as const;
const share = `${item}/share` as const;
const trashItems = `${base}/trash/items` as const;
const trash = `${item}/trash` as const;
const restore = `${item}/restore` as const;
const reader = "/api/mattr/shared-artifact";
const status: Partial<Record<MatterBotError["reason"], number>> = {
  disabled: 404,
  not_found: 404,
  forbidden: 403,
  invalid_request: 400,
  conflict: 409,
  limit: 429,
  ...SHARE_FAILURE_STATUS,
};
const contentOnly = {
  botReadOnly: Schema.optionalKey(Schema.Never),
  botAccessVersion: Schema.optionalKey(Schema.Never),
  expectedAccessVersion: Schema.optionalKey(Schema.Never),
};
const decodeCreate = Schema.decodeUnknownEffect(
  Schema.Struct({ ...MatterBotArtifactCreateRequest.fields, ...contentOnly }),
);
const decodeUpdate = Schema.decodeUnknownEffect(
  Schema.Struct({ ...contentOnly, ...MatterBotArtifactOperatorUpdateRequest.fields }),
);
const decodeAccess = Schema.decodeUnknownEffect(MatterBotArtifactAccessRequest, {
  onExcessProperty: "error",
});
const decodeShare = Schema.decodeUnknownEffect(MatterBotArtifactShareRequest);
const decodeTrash = Schema.decodeUnknownEffect(MatterBotArtifactTrashRequest);
const decodeRestore = Schema.decodeUnknownEffect(MatterBotArtifactRestoreRequest);
const isTrashId = Schema.is(MatterBotArtifactRestoreRequest.fields.trashId);
function parseVersion(params: URLSearchParams) {
  const values = params.getAll("version");
  if (!values.length) return undefined;
  const value = values[0]!;
  if (values.length !== 1 || !/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(Number(value))) {
    return null;
  }
  return Number(value);
}
const readVersion = Effect.map(readQuery, parseVersion);

export const layer = Layer.unwrap(
  Effect.gen(function* () {
    const bots = yield* Bots.MatterBotService;
    const artifacts = yield* Artifacts.MatterBotArtifacts;
    const shareUrls = yield* makeShareUrls;
    const shareHosting = yield* makeShareHosting;
    const shares = yield* Shares.MatterBotArtifactShares;
    const browser = yield* PreviewBrowser;
    const withExport = (artifact: MatterBotArtifactDetail) =>
      artifact.kind === "doc"
        ? Effect.map(browser.installed, (installed) =>
            Option.isSome(installed) ? { ...artifact, canExportPdf: true } : artifact,
          )
        : Effect.succeed(artifact);
    const route = <R>(
      method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
      path:
        | typeof base
        | typeof item
        | typeof protectedCreate
        | typeof botAccess
        | typeof pdf
        | typeof share
        | typeof trashItems
        | typeof trash
        | typeof restore,
      handle: (
        botId: string,
        artifactId: string,
      ) => Effect.Effect<HttpServerResponse.HttpServerResponse, MatterBotError, R>,
    ) =>
      HttpRouter.add(
        method,
        path,
        Effect.gen(function* () {
          if (path === share && (method === "POST" || method === "PATCH")) {
            yield* authenticate(
              AuthOrchestrationOperateScope,
              AuthAccessWriteScope,
              AuthOrchestrationReadScope,
            );
          } else if (
            path === trashItems ||
            path === trash ||
            path === restore ||
            path === protectedCreate ||
            path === botAccess
          ) {
            yield* authenticate(AuthOrchestrationReadScope, AuthOrchestrationOperateScope);
          } else {
            yield* authenticate(
              method === "GET" && path !== share
                ? AuthOrchestrationReadScope
                : AuthOrchestrationOperateScope,
            );
          }
          const { id, artifactId } = yield* HttpRouter.params;
          const bot = yield* bots.get(id!);
          // Pausing stops the agent. Operators still manage its files and stage transfers.
          return yield* handle(bot.id, artifactId ?? "");
        }).pipe(
          Effect.provideService(HttpIncomingMessage.MaxBodySize, ByteSize.bytes(6 * 1024 * 1024)),
          Effect.catchTags({
            MatterBotError: ({ reason }) =>
              Effect.succeed(json({ error: reason }, status[reason] ?? 500)),
          }),
          catchAuthErrors,
        ),
      );
    const create = (path: typeof base | typeof protectedCreate) =>
      route("POST", path, (botId) =>
        Effect.gen(function* () {
          const input = yield* readJson(decodeCreate);
          if (!input) return INVALID_REQUEST;
          const artifact = yield* path === protectedCreate
            ? artifacts.createProtected(botId, input)
            : artifacts.writeAsOperator(botId, input);
          return json(
            { artifact: yield* withExport({ ...artifact, content: input.content }) },
            201,
          );
        }),
      );
    return Layer.mergeAll(
      HttpRouter.add(
        "GET",
        reader,
        Effect.gen(function* () {
          // The server redacts the "token" query parameter from traces and omits queries from logs.
          const params = yield* readQuery;
          const token = params.get("token");
          if (params.size !== 1 || !token || !/^[A-Za-z0-9_-]{43}$/.test(token)) return unavailable;
          const revision = yield* shares.resolve(token);
          return yield* readerResponse(revision);
        }).pipe(Effect.catchTags({ MatterBotError: () => Effect.succeed(unavailable) })),
      ),
      route("GET", share, (botId, id) =>
        Effect.gen(function* () {
          const active = yield* shares.status(botId, id);
          const hosting = yield* shareHosting;
          const urls =
            active?.slug && !active.hosted
              ? yield* shareUrls(`/a/${active.slug}`, active.slug)
              : {};
          return json({
            share: active ? { ...active, ...urls } : null,
            canFollowLatest: true,
            ...(hosting ? { hosting } : {}),
          } satisfies MatterBotArtifactShareStatus);
        }),
      ),
      route("POST", share, (botId, id) =>
        Effect.gen(function* () {
          const input = yield* readJson(decodeShare);
          if (!input) return INVALID_REQUEST;
          const { token, ...result } = yield* shares.create(botId, id, input);
          if (result.url)
            return json({
              ...result,
              path: new URL(result.url).pathname,
            } satisfies MatterBotArtifactShareResult);
          const path = result.slug ? `/a/${result.slug}` : `${reader}?token=${token}`;
          return json({
            path,
            ...(yield* shareUrls(path, result.slug)),
            ...result,
          } satisfies MatterBotArtifactShareResult);
        }),
      ),
      route("PATCH", share, (botId, id) =>
        Effect.gen(function* () {
          const input = yield* readJson(decodeShare);
          if (!input) return INVALID_REQUEST;
          yield* shares.refresh(botId, id, input.expectedVersion);
          return json({ ok: true });
        }),
      ),
      route("DELETE", share, (botId, id) =>
        shares.revoke(botId, id).pipe(Effect.as(json({ ok: true }))),
      ),
      route("GET", base, (botId) =>
        artifacts
          .listWithTurns(botId)
          .pipe(Effect.map((artifacts) => json({ artifacts, canTrash: true, canProtect: true }))),
      ),
      create(base),
      create(protectedCreate),
      route("PUT", botAccess, (botId, artifactId) =>
        Effect.gen(function* () {
          const input = yield* readJson(decodeAccess);
          if (!input) return INVALID_REQUEST;
          const artifact = yield* artifacts.setBotAccess(botId, artifactId, input);
          return json({ artifact: yield* withExport(artifact) });
        }),
      ),
      route("GET", trashItems, (botId) =>
        artifacts.listTrash(botId).pipe(Effect.map((items) => json({ items }))),
      ),
      route("POST", trash, (botId, artifactId) =>
        Effect.gen(function* () {
          const input = yield* readJson(decodeTrash);
          if (!input) return INVALID_REQUEST;
          yield* artifacts.trash(botId, artifactId, input.expectedVersion);
          return json({ ok: true });
        }),
      ),
      route("POST", restore, (botId, artifactId) =>
        Effect.gen(function* () {
          const input = yield* readJson(decodeRestore);
          if (!input) return INVALID_REQUEST;
          return json({ artifact: yield* artifacts.restore(botId, artifactId, input.trashId) });
        }),
      ),
      route("DELETE", trash, (botId, artifactId) =>
        Effect.gen(function* () {
          const params = yield* readQuery;
          const trashId = params.get("trashId");
          if (params.size !== 1 || !isTrashId(trashId)) return INVALID_REQUEST;
          yield* artifacts.purge(botId, artifactId, trashId);
          return json({ ok: true });
        }),
      ),
      route("GET", pdf, (botId, artifactId) =>
        Effect.gen(function* () {
          const params = yield* readQuery;
          const version = parseVersion(params);
          if (!version || params.size !== 1) return INVALID_REQUEST;
          const file = yield* readArtifactPdf(botId, artifactId, version).pipe(
            Effect.provideService(Artifacts.MatterBotArtifacts, artifacts),
            Effect.provideService(PreviewBrowser, browser),
          );
          if (!file) return json({ error: "pdf_unavailable" }, 503);
          yield* bots.get(botId);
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
      route("GET", item, (botId, artifactId) =>
        Effect.gen(function* () {
          const version = yield* readVersion;
          if (version === null) return INVALID_REQUEST;
          return json({
            artifact: yield* artifacts
              .read(botId, artifactId, version)
              .pipe(Effect.flatMap(withExport)),
            canTrash: true,
          });
        }),
      ),
      route("PUT", item, (botId, artifactId) =>
        Effect.gen(function* () {
          const input = yield* readJson(decodeUpdate);
          if (!input) return INVALID_REQUEST;
          const artifact = yield* artifacts.writeAsOperator(botId, { ...input, artifactId });
          return json({ artifact: yield* withExport({ ...artifact, content: input.content }) });
        }),
      ),
      route("DELETE", item, (botId, artifactId) =>
        Effect.gen(function* () {
          const version = yield* readVersion;
          if (!version) return INVALID_REQUEST;
          yield* artifacts.remove(botId, artifactId, version);
          return json({ ok: true });
        }),
      ),
    );
  }),
).pipe(Layer.provide([Artifacts.layer, Shares.layer]));

const unavailable = HttpServerResponse.text("This link is unavailable or has expired.", {
  status: 404,
  headers: {
    "cache-control": "no-store",
    "referrer-policy": "no-referrer",
    "x-content-type-options": "nosniff",
  },
});
