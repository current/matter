import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  AuthProvidersManageScope,
  MatterBotEmailDraftInput,
  MatterBotEmailKeyRequest,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { HttpRouter, type HttpServerResponse } from "effect/http";
import {
  authenticate,
  catchAuthErrors,
  INVALID_REQUEST,
  json,
  readJson,
  readQuery,
} from "../../../bots/matterHttp.ts";
import * as Email from "./MatterBotEmailService.ts";

const body = <A, I>(schema: Schema.Codec<A, I>) => readJson(Schema.decodeUnknownEffect(schema));
const STATUS: Record<Email.MatterBotEmailError["reason"], number> = {
  disabled: 404,
  unconfigured: 412,
  unauthorized: 401,
  inbox_limit: 429,
  taken: 409,
  no_inbox: 404,
  not_found: 404,
  invalid_request: 400,
  upstream: 502,
  storage: 500,
};
const DETAIL: Partial<Record<Email.MatterBotEmailError["reason"], string>> = {
  unconfigured: "Add an AgentMail API key in Settings → Add-ons → Bot Email.",
  unauthorized: "AgentMail rejected the API key.",
  no_inbox: "This bot has no inbox yet.",
};

/** Bot Email routes: per bot under /api/mattr/native-bots/:id/email, the account under /api/mattr/bot-email. */
export const layer = Layer.unwrap(
  Effect.gen(function* () {
    const email = yield* Email.MatterBotEmailService;
    const route = <R>(
      method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
      path: `/${string}`,
      handler: (
        params: Readonly<Record<string, string | undefined>>,
      ) => Effect.Effect<HttpServerResponse.HttpServerResponse, Email.MatterBotEmailError, R>,
    ) =>
      HttpRouter.add(
        method,
        path,
        Effect.gen(function* () {
          if (path.endsWith("/key")) {
            yield* authenticate(AuthOrchestrationOperateScope, AuthProvidersManageScope);
          } else {
            yield* authenticate(
              method === "GET" ? AuthOrchestrationReadScope : AuthOrchestrationOperateScope,
            );
          }
          if (!(yield* email.enabled)) return json({ error: "disabled" }, 404);
          return yield* handler(yield* HttpRouter.params).pipe(
            Effect.catchTags({
              MatterBotEmailError: (e) =>
                Effect.succeed(
                  json({ error: e.reason, detail: e.detail ?? DETAIL[e.reason] }, STATUS[e.reason]),
                ),
            }),
          );
        }).pipe(catchAuthErrors),
      );
    const bot = "/api/mattr/native-bots/:id/email";
    const account = "/api/mattr/bot-email";
    return Layer.mergeAll(
      route("GET", account, () =>
        email.readKey.pipe(Effect.map((key) => json({ configured: key !== null }))),
      ),
      route("PUT", `${account}/key`, () =>
        Effect.gen(function* () {
          const input = yield* body(MatterBotEmailKeyRequest);
          return input ? json(yield* email.setKey(input.apiKey)) : INVALID_REQUEST;
        }),
      ),
      route("GET", `${account}/inboxes`, () =>
        email.accountInboxes().pipe(Effect.map((inboxes) => json({ inboxes }))),
      ),
      route("DELETE", `${account}/inboxes/:inboxId`, ({ inboxId }) =>
        email.deleteAccountInbox(inboxId ?? "").pipe(Effect.as(json({ ok: true }))),
      ),
      route("GET", bot, ({ id }) => email.status(id ?? "").pipe(Effect.map(json))),
      route("POST", `${bot}/inbox`, ({ id }) =>
        Effect.gen(function* () {
          const input = yield* body(Schema.Struct({ inboxId: Schema.optionalKey(Schema.String) }));
          return json({ inbox: yield* email.ensureInbox(id ?? "", input?.inboxId) }, 201);
        }),
      ),
      route("DELETE", `${bot}/inbox`, ({ id }) =>
        Effect.gen(function* () {
          const remove = (yield* readQuery).get("delete") === "true";
          yield* email.detachInbox(id ?? "", remove);
          return json({ ok: true });
        }),
      ),
      route("GET", `${bot}/messages`, ({ id }) =>
        Effect.gen(function* () {
          const query = yield* readQuery;
          const pageToken = query.get("pageToken");
          return json(
            yield* email.listMessages(id ?? "", {
              limit: Number(query.get("limit") ?? 30) || 30,
              ...(pageToken ? { pageToken } : {}),
            }),
          );
        }),
      ),
      route("GET", `${bot}/messages/:messageId`, ({ id, messageId }) =>
        email
          .readMessage(id ?? "", decodeURIComponent(messageId ?? ""))
          .pipe(Effect.map((message) => json({ message }))),
      ),
      route("GET", `${bot}/drafts`, ({ id }) =>
        email.listDrafts(id ?? "").pipe(Effect.map((drafts) => json({ drafts }))),
      ),
      route("GET", `${bot}/drafts/:draftId`, ({ id, draftId }) =>
        email.getDraft(id ?? "", draftId ?? "").pipe(Effect.map((draft) => json({ draft }))),
      ),
      route("POST", `${bot}/drafts`, ({ id }) =>
        Effect.gen(function* () {
          const input = yield* body(MatterBotEmailDraftInput);
          return input
            ? json({ draft: yield* email.createDraft(id ?? "", input) }, 201)
            : INVALID_REQUEST;
        }),
      ),
      route("PATCH", `${bot}/drafts/:draftId`, ({ id, draftId }) =>
        Effect.gen(function* () {
          const input = yield* body(MatterBotEmailDraftInput);
          return input
            ? json({ draft: yield* email.updateDraft(id ?? "", draftId ?? "", input) })
            : INVALID_REQUEST;
        }),
      ),
      route("DELETE", `${bot}/drafts/:draftId`, ({ id, draftId }) =>
        email.deleteDraft(id ?? "", draftId ?? "").pipe(Effect.as(json({ ok: true }))),
      ),
      // The user's click is the approval: this sends the draft exactly as saved.
      route("POST", `${bot}/drafts/:draftId/send`, ({ id, draftId }) =>
        email.sendDraft(id ?? "", draftId ?? "").pipe(Effect.map(json)),
      ),
    );
  }),
);
