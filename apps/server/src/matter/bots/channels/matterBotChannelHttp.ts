import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  AuthProvidersManageScope,
  MatterBotChannelSettingsRequest,
  MatterBotChannelTokenRequest,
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
import type { MatterBotChannelCore, MatterBotChannelError } from "./channelCore.ts";

const body = <A, I>(schema: Schema.Codec<A, I>) => readJson(Schema.decodeUnknownEffect(schema));
const STATUS: Record<MatterBotChannelError["reason"], number> = {
  disabled: 404,
  unconfigured: 412,
  unauthorized: 401,
  not_found: 404,
  invalid_request: 400,
  conflict: 409,
  upstream: 502,
  storage: 500,
};
const DETAIL: Partial<Record<MatterBotChannelError["reason"], string>> = {
  unconfigured: "Connect the channel bot token first.",
};

/** Settings routes shared by Telegram and Discord; writes are POST for the browser CORS contract. */
export const makeChannelSettingsRoutes = (input: {
  channel: "telegram" | "discord";
  service: MatterBotChannelCore;
}) => {
  const { channel, service } = input;
  const route = <R>(
    method: "GET" | "POST",
    path: `/${string}`,
    handler: (
      params: Readonly<Record<string, string | undefined>>,
    ) => Effect.Effect<HttpServerResponse.HttpServerResponse, MatterBotChannelError, R>,
  ) =>
    HttpRouter.add(
      method,
      path,
      Effect.gen(function* () {
        if (path.endsWith("/token")) {
          yield* authenticate(AuthOrchestrationOperateScope, AuthProvidersManageScope);
        } else {
          yield* authenticate(
            method === "GET" ? AuthOrchestrationReadScope : AuthOrchestrationOperateScope,
          );
        }
        if (!(yield* service.enabled)) return json({ error: "disabled" }, 404);
        return yield* handler(yield* HttpRouter.params).pipe(
          Effect.catchTags({
            MatterBotChannelError: (e) =>
              Effect.succeed(
                json({ error: e.reason, detail: e.detail ?? DETAIL[e.reason] }, STATUS[e.reason]),
              ),
          }),
        );
      }).pipe(catchAuthErrors),
    );
  const bot = `/api/mattr/native-bots/:id/${channel}` as `/${string}`;
  return Layer.mergeAll(
    route("GET", bot, ({ id }) => service.status(id ?? "").pipe(Effect.map(json))),
    route("POST", `${bot}/token` as `/${string}`, ({ id }) =>
      Effect.gen(function* () {
        const input = yield* body(MatterBotChannelTokenRequest);
        return input ? json(yield* service.setToken(id ?? "", input.token)) : INVALID_REQUEST;
      }),
    ),
    route("POST", `${bot}/disconnect` as `/${string}`, ({ id }) =>
      service.disconnect(id ?? "").pipe(Effect.map(json)),
    ),
    route("POST", `${bot}/reconnect` as `/${string}`, ({ id }) =>
      service.reconnect(id ?? "").pipe(Effect.map(json)),
    ),
    route("POST", bot, ({ id }) =>
      Effect.gen(function* () {
        const input = yield* body(MatterBotChannelSettingsRequest);
        return input
          ? json(
              yield* service.saveSettings(id ?? "", {
                allowlist: input.allowlist,
                webhookUrl: input.webhookUrl ?? null,
              }),
            )
          : INVALID_REQUEST;
      }),
    ),
  );
};
