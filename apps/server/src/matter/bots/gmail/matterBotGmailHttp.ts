import { MatterBotCardService } from "../cards/MatterBotCardService.ts";
import {
  AuthAccessWriteScope,
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  AuthProvidersManageScope,
  AuthSettingsWriteScope,
  MatterBotGmailAccess,
  MatterBotGmailAccount,
  MatterBotGmailConnect,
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
} from "../../../bots/matterHttp.ts";
import * as Gmail from "./MatterBotGmailService.ts";

const status = {
  disabled: 404,
  forbidden: 403,
  not_found: 404,
  invalid_request: 400,
  sign_in: 412,
  unavailable: 503,
  storage: 500,
  delivery_unknown: 502,
} as const;
const decodeAccount = Schema.decodeUnknownEffect(MatterBotGmailAccount);
const decodeConnect = Schema.decodeUnknownEffect(MatterBotGmailConnect);
const decodeAccess = Schema.decodeUnknownEffect(MatterBotGmailAccess);
const base = "/api/mattr/bot-gmail";

export const layer = Layer.unwrap(
  Effect.gen(function* () {
    const mail = yield* Gmail.MatterBotGmailService;
    const cards = yield* MatterBotCardService;
    const route = <R>(
      method: "GET" | "POST",
      path: string,
      handler: Effect.Effect<HttpServerResponse.HttpServerResponse, Gmail.MatterBotGmailError, R>,
    ) =>
      HttpRouter.add(
        method,
        `${base}${path}`,
        Effect.gen(function* () {
          if (method === "GET") {
            yield* authenticate(AuthOrchestrationReadScope, AuthSettingsWriteScope);
          } else {
            yield* authenticate(
              AuthOrchestrationReadScope,
              AuthSettingsWriteScope,
              AuthOrchestrationOperateScope,
              AuthProvidersManageScope,
              ...(path === "/access" ? [AuthAccessWriteScope] : []),
            );
          }
          if (!(yield* mail.enabled)) return json({ error: "disabled" }, 404);
          return yield* handler.pipe(
            Effect.catchTags({
              MatterBotGmailError: (e) =>
                Effect.succeed(json({ error: e.reason }, status[e.reason])),
            }),
          );
        }).pipe(catchAuthErrors),
      );
    return Layer.mergeAll(
      route("GET", "", mail.state.pipe(Effect.map(json))),
      route("POST", "/discover", mail.discover.pipe(Effect.map(json))),
      route(
        "POST",
        "/connect",
        Effect.gen(function* () {
          const input = yield* readJson(decodeConnect);
          return input ? json(yield* mail.connect(input.email, input.source)) : INVALID_REQUEST;
        }),
      ),
      route(
        "POST",
        "/disconnect",
        Effect.gen(function* () {
          const input = yield* readJson(decodeAccount);
          return input ? json(yield* mail.disconnect(input.email)) : INVALID_REQUEST;
        }),
      ),
      route(
        "POST",
        "/access",
        Effect.gen(function* () {
          const input = yield* readJson(decodeAccess);
          if (!input) return INVALID_REQUEST;
          const state = yield* mail.access(input);
          if (input.mode !== "off")
            yield* cards
              .settleConnect(input.botId, "gmail", "Gmail")
              .pipe(
                Effect.catch(() =>
                  Effect.logWarning("Could not close a Gmail connect card", { botId: input.botId }),
                ),
              );
          return json(state);
        }),
      ),
    );
  }),
);
