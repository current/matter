import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  AuthProvidersManageScope,
  MatterBotSlackChannelChange,
  MatterBotSlackDefaultBotRequest,
  MatterBotSlackTokensRequest,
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
import * as Slack from "./MatterBotSlackService.ts";

const body = <A, I>(schema: Schema.Codec<A, I>) => readJson(Schema.decodeUnknownEffect(schema));
const STATUS: Record<Slack.MatterBotSlackError["reason"], number> = {
  disabled: 404,
  unconfigured: 412,
  unauthorized: 401,
  not_found: 404,
  invalid_request: 400,
  conflict: 409,
  upstream: 502,
  storage: 500,
};
const DETAIL: Partial<Record<Slack.MatterBotSlackError["reason"], string>> = {
  unconfigured: "Add the Slack bot token in Settings → Add-ons → Bot Slack.",
};

/** Bot Slack routes: the workspace link under /api/mattr/bot-slack, per bot under native-bots/:id/slack. */
export const layer = Layer.unwrap(
  Effect.gen(function* () {
    const slack = yield* Slack.MatterBotSlackService;
    // Writes are POST: the browser API's CORS allows GET, POST, PATCH and DELETE, not PUT.
    const route = <R>(
      method: "GET" | "POST",
      path: `/${string}`,
      handler: (
        params: Readonly<Record<string, string | undefined>>,
      ) => Effect.Effect<HttpServerResponse.HttpServerResponse, Slack.MatterBotSlackError, R>,
    ) =>
      HttpRouter.add(
        method,
        path,
        Effect.gen(function* () {
          if (path.endsWith("/tokens")) {
            yield* authenticate(AuthOrchestrationOperateScope, AuthProvidersManageScope);
          } else {
            yield* authenticate(
              method === "GET" ? AuthOrchestrationReadScope : AuthOrchestrationOperateScope,
            );
          }
          if (!(yield* slack.enabled)) return json({ error: "disabled" }, 404);
          return yield* handler(yield* HttpRouter.params).pipe(
            Effect.catchTags({
              MatterBotSlackError: (e) =>
                Effect.succeed(
                  json({ error: e.reason, detail: e.detail ?? DETAIL[e.reason] }, STATUS[e.reason]),
                ),
            }),
          );
        }).pipe(catchAuthErrors),
      );
    const account = "/api/mattr/bot-slack";
    const bot = "/api/mattr/native-bots/:id/slack";
    return Layer.mergeAll(
      route("GET", account, () => slack.status().pipe(Effect.map(json))),
      route("POST", `${account}/tokens`, () =>
        Effect.gen(function* () {
          const input = yield* body(MatterBotSlackTokensRequest);
          return input ? json(yield* slack.setTokens(input)) : INVALID_REQUEST;
        }),
      ),
      route("POST", `${account}/reconnect`, () => slack.reconnect().pipe(Effect.map(json))),
      route("POST", `${account}/default-bot`, () =>
        Effect.gen(function* () {
          const input = yield* body(MatterBotSlackDefaultBotRequest);
          return input ? json(yield* slack.setDefaultBot(input.botId)) : INVALID_REQUEST;
        }),
      ),
      route("GET", `${account}/channels`, () =>
        slack.channels().pipe(Effect.map((channels) => json({ channels }))),
      ),
      route("GET", bot, ({ id }) =>
        slack.botChannels(id ?? "").pipe(Effect.map((channels) => json({ channels }))),
      ),
      route("POST", bot, ({ id }) =>
        Effect.gen(function* () {
          const input = yield* body(MatterBotSlackChannelChange);
          return input
            ? json(yield* slack.setBotChannel(id ?? "", input.channel, input.listen))
            : INVALID_REQUEST;
        }),
      ),
    );
  }),
);
