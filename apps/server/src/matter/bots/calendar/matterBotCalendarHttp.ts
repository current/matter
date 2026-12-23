import {
  AuthAccessWriteScope,
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  AuthProvidersManageScope,
  AuthSettingsWriteScope,
  MatterBotCalendarAccess,
  MatterBotCalendarConnect,
  MatterBotCalendarRef,
  MatterBotCalendarSubscribe,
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
import * as Calendar from "./MatterBotCalendarService.ts";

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
const decodeConnect = Schema.decodeUnknownEffect(MatterBotCalendarConnect);
const decodeSubscribe = Schema.decodeUnknownEffect(MatterBotCalendarSubscribe);
const decodeRef = Schema.decodeUnknownEffect(MatterBotCalendarRef);
const decodeAccess = Schema.decodeUnknownEffect(MatterBotCalendarAccess);
const base = "/api/mattr/bot-calendar";

/** Calendar accounts on this host and each bot's access: the same scopes as Gmail's. */
export const layer = Layer.unwrap(
  Effect.gen(function* () {
    const calendar = yield* Calendar.MatterBotCalendarService;
    const route = <R>(
      method: "GET" | "POST",
      path: string,
      handler: Effect.Effect<
        HttpServerResponse.HttpServerResponse,
        Calendar.MatterBotCalendarError,
        R
      >,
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
          if (!(yield* calendar.enabled)) return json({ error: "disabled" }, 404);
          return yield* handler.pipe(
            Effect.catchTags({
              MatterBotCalendarError: (e) =>
                Effect.succeed(json({ error: e.reason }, status[e.reason])),
            }),
          );
        }).pipe(catchAuthErrors),
      );
    return Layer.mergeAll(
      route("GET", "", calendar.state.pipe(Effect.map(json))),
      route("POST", "/discover", calendar.discover.pipe(Effect.map(json))),
      route(
        "POST",
        "/connect",
        Effect.gen(function* () {
          const input = yield* readJson(decodeConnect);
          return input ? json(yield* calendar.connect(input.email, input.source)) : INVALID_REQUEST;
        }),
      ),
      route(
        "POST",
        "/subscribe",
        Effect.gen(function* () {
          const input = yield* readJson(decodeSubscribe);
          return input ? json(yield* calendar.subscribe(input.url, input.label)) : INVALID_REQUEST;
        }),
      ),
      route(
        "POST",
        "/disconnect",
        Effect.gen(function* () {
          const input = yield* readJson(decodeRef);
          return input ? json(yield* calendar.disconnect(input.id)) : INVALID_REQUEST;
        }),
      ),
      route(
        "POST",
        "/access",
        Effect.gen(function* () {
          const input = yield* readJson(decodeAccess);
          return input ? json(yield* calendar.access(input)) : INVALID_REQUEST;
        }),
      ),
    );
  }),
);
