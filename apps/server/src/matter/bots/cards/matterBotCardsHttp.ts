import {
  AuthAccessWriteScope,
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
} from "@t3tools/contracts/auth";
import {
  MATTER_BOT_EMAIL_ATTACHMENT_MAX_TOTAL_BYTES,
  MatterBotCardActionRequest,
  MatterBotCardAttachmentUpload,
  MatterBotCardEvent,
} from "@t3tools/contracts/matterBotCards";
import * as ByteSize from "effect/ByteSize";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";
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
import { eventStreamResponse } from "../../../eventStreamResponse.ts";
import * as Service from "../MatterBotService.ts";
import { listRules, revokeRule } from "./cardRules.ts";
import * as Cards from "./MatterBotCardService.ts";

const STATUS: Record<Cards.MatterBotCardError["reason"], number> = {
  not_found: 404,
  conflict: 409,
  refused: 422,
  storage: 500,
};
const storageError = (cause: unknown) =>
  new Cards.MatterBotCardError({ reason: "storage", message: String(cause).slice(0, 500) });
const encodeEvent = Schema.encodeEffect(Schema.fromJsonString(MatterBotCardEvent));
const readUpload = readJson(
  Schema.decodeUnknownEffect(MatterBotCardAttachmentUpload, { onExcessProperty: "error" }),
);
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;
const readAction = readJson(
  Schema.decodeUnknownEffect(MatterBotCardActionRequest, { onExcessProperty: "error" }),
);

/**
 * Cards under /api/mattr/native-bots/:id/cards. Reading needs read access; acting on a card
 * (sending a draft, answering a question) needs operate access, like messaging the bot. A Send
 * that saves a rule, and revoking one under /rules, also need access-management rights.
 */
export const layer = Layer.unwrap(
  Effect.gen(function* () {
    const bots = yield* Service.MatterBotService;
    const cards = yield* Cards.MatterBotCardService;
    const sql = yield* SqlClient.SqlClient;
    const route = <R>(
      method: "GET" | "POST",
      path: string,
      handler: (
        params: Readonly<Record<string, string | undefined>>,
        viewer: string,
        scopes: ReadonlyArray<string>,
      ) => Effect.Effect<HttpServerResponse.HttpServerResponse, Cards.MatterBotCardError, R>,
      base = "cards",
    ) =>
      HttpRouter.add(
        method,
        `/api/mattr/native-bots/:id/${base}${path}`,
        Effect.gen(function* () {
          const session = yield* authenticate(
            method === "GET" ? AuthOrchestrationReadScope : AuthOrchestrationOperateScope,
          );
          if (!(yield* bots.enabled)) return json({ error: "disabled" }, 404);
          return yield* handler(yield* HttpRouter.params, session.sessionId, session.scopes).pipe(
            Effect.catchTags({
              MatterBotCardError: (e) =>
                Effect.succeed(json({ error: e.reason, detail: e.message }, STATUS[e.reason])),
            }),
          );
        }).pipe(catchAuthErrors),
      );
    return Layer.mergeAll(
      route("GET", "", ({ id }) =>
        Effect.gen(function* () {
          const query = yield* readQuery;
          const threadId = query.get("threadId") ?? undefined;
          const ids = query.getAll("id");
          return json({
            cards: yield* cards.list(id ?? "", {
              ...(threadId ? { threadId } : {}),
              ...(ids.length ? { ids } : {}),
            }),
          });
        }),
      ),
      route("GET", "/events", ({ id }) =>
        Effect.succeed(
          eventStreamResponse(
            cards
              .events(id ?? "")
              .pipe(Stream.map((card) => ({ type: "card.updated" as const, card }))),
            encodeEvent,
          ),
        ),
      ),
      route("GET", "/:cardId", ({ id, cardId }) =>
        cards.get(id ?? "", cardId ?? "").pipe(Effect.map((card) => json({ card }))),
      ),
      route("POST", "/:cardId/attachments", ({ id, cardId }) =>
        Effect.gen(function* () {
          const upload = yield* readUpload;
          if (
            !upload ||
            upload.contentBase64.length % 4 !== 0 ||
            !BASE64.test(upload.contentBase64)
          )
            return INVALID_REQUEST;
          const attachment = yield* cards.addAttachment(id ?? "", cardId ?? "", {
            name: upload.name,
            contentType: upload.contentType,
            bytes: new Uint8Array(Buffer.from(upload.contentBase64, "base64")),
          });
          return json({ attachment }, 201);
        }).pipe(
          Effect.provideService(
            HttpIncomingMessage.MaxBodySize,
            ByteSize.bytes(Math.ceil(MATTER_BOT_EMAIL_ATTACHMENT_MAX_TOTAL_BYTES / 3) * 4 + 4096),
          ),
        ),
      ),
      route("GET", "/:cardId/attachments/:attachmentId", ({ id, cardId, attachmentId }) =>
        cards.readAttachment(id ?? "", cardId ?? "", attachmentId ?? "").pipe(
          Effect.map(({ file, bytes }) =>
            HttpServerResponse.uint8Array(bytes, {
              contentType: "application/octet-stream",
              headers: {
                "cache-control": "private, no-store",
                "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(file.name)}`,
                "content-security-policy": "sandbox",
                "x-content-type-options": "nosniff",
              },
            }),
          ),
        ),
      ),
      route("POST", "/:cardId/actions", ({ id, cardId }, viewer, scopes) =>
        Effect.gen(function* () {
          const request = yield* readAction;
          if (!request) return INVALID_REQUEST;
          // A standing permission outlives the click, so it takes the rights that grant access.
          const target =
            request.action === "confirm" ? yield* cards.get(id ?? "", cardId ?? "") : undefined;
          if (
            (request.alwaysAllow ||
              request.autoReply ||
              (target?.kind === "confirm" && target.payload.secretAction)) &&
            !scopes.includes(AuthAccessWriteScope)
          )
            return json(
              { error: "forbidden", detail: "Only an access manager can save a rule." },
              403,
            );
          const { outcome, card } = yield* cards.act(id ?? "", cardId ?? "", request, viewer);
          return outcome === "conflict" ? json({ error: "conflict", card }, 409) : json({ card });
        }),
      ),
      route(
        "GET",
        "",
        ({ id }) =>
          listRules(id ?? "").pipe(
            Effect.provideService(SqlClient.SqlClient, sql),
            Effect.mapError(storageError),
            Effect.map((rules) => json({ rules })),
          ),
        "rules",
      ),
      route(
        "POST",
        "/:ruleId/revoke",
        ({ id, ruleId }, viewer, scopes) =>
          scopes.includes(AuthAccessWriteScope)
            ? revokeRule(id ?? "", ruleId ?? "", viewer).pipe(
                Effect.provideService(SqlClient.SqlClient, sql),
                Effect.mapError(storageError),
                Effect.map((rule) =>
                  rule
                    ? json({ rule })
                    : json({ error: "not_found", detail: "No such rule." }, 404),
                ),
              )
            : Effect.succeed(
                json(
                  { error: "forbidden", detail: "Only an access manager can revoke a rule." },
                  403,
                ),
              ),
        "rules",
      ),
    );
  }),
);
