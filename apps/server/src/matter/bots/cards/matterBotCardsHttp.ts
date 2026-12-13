import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  MatterBotCardActionRequest,
  MatterBotCardEvent,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { HttpRouter, type HttpServerResponse } from "effect/http";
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
import * as Cards from "./MatterBotCardService.ts";

const STATUS: Record<Cards.MatterBotCardError["reason"], number> = {
  not_found: 404,
  conflict: 409,
  refused: 422,
  storage: 500,
};
const encodeEvent = Schema.encodeEffect(Schema.fromJsonString(MatterBotCardEvent));
const readAction = readJson(
  Schema.decodeUnknownEffect(MatterBotCardActionRequest, { onExcessProperty: "error" }),
);

/**
 * Cards under /api/mattr/native-bots/:id/cards. Reading needs read access; acting on a card
 * (sending a draft, answering a question) needs operate access, like messaging the bot.
 */
export const layer = Layer.unwrap(
  Effect.gen(function* () {
    const bots = yield* Service.MatterBotService;
    const cards = yield* Cards.MatterBotCardService;
    const route = <R>(
      method: "GET" | "POST",
      path: string,
      handler: (
        params: Readonly<Record<string, string | undefined>>,
        viewer: string,
      ) => Effect.Effect<HttpServerResponse.HttpServerResponse, Cards.MatterBotCardError, R>,
    ) =>
      HttpRouter.add(
        method,
        `/api/mattr/native-bots/:id/cards${path}`,
        Effect.gen(function* () {
          if (!(yield* bots.enabled)) return json({ error: "disabled" }, 404);
          const session = yield* authenticate(
            method === "GET" ? AuthOrchestrationReadScope : AuthOrchestrationOperateScope,
          );
          return yield* handler(yield* HttpRouter.params, session.sessionId).pipe(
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
      route("POST", "/:cardId/actions", ({ id, cardId }, viewer) =>
        Effect.gen(function* () {
          const request = yield* readAction;
          if (!request) return INVALID_REQUEST;
          const { outcome, card } = yield* cards.act(id ?? "", cardId ?? "", request, viewer);
          return outcome === "conflict" ? json({ error: "conflict", card }, 409) : json({ card });
        }),
      ),
    );
  }),
);
