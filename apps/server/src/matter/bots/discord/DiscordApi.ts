// oxlint-disable effecttsgo/try-catch-in-effect-gen, effecttsgo/global-json-in-effect -- Discord answers are decoded at the HTTP boundary and malformed JSON becomes a typed upstream error.
import * as Config from "effect/Config";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import { MatterBotChannelError } from "../channels/channelCore.ts";

/** Points Discord REST at a local fake for tests and dev checks; unset is Discord itself. */
export const API_URL_ENV = "MATTER_DISCORD_API_URL";
const apiUrl = Config.String(API_URL_ENV).pipe(Config.withDefault("https://discord.com/api/v10"));

export interface DiscordAccount {
  readonly id: string;
  readonly username: string | null;
  readonly name: string | null;
}
export interface DiscordApiShape {
  readonly getMe: (token: string) => Effect.Effect<DiscordAccount, MatterBotChannelError>;
  readonly gatewayBot: (token: string) => Effect.Effect<{ url: string }, MatterBotChannelError>;
  readonly createMessage: (
    token: string,
    channelId: string,
    body: Record<string, unknown>,
  ) => Effect.Effect<{ id: string; channel_id: string }, MatterBotChannelError>;
}
export class DiscordApi extends Context.Service<DiscordApi, DiscordApiShape>()(
  "t3/matter/bots/discord/DiscordApi",
) {}

const reasonFor = (status: number, detail: string): MatterBotChannelError["reason"] =>
  status === 401 || status === 403 || /token|unauthorized|missing access/i.test(detail)
    ? "unauthorized"
    : status === 404
      ? "not_found"
      : status === 400 || status === 422
        ? "invalid_request"
        : "upstream";

const make = Effect.gen(function* () {
  const http = yield* HttpClient.HttpClient;
  const base = yield* apiUrl;
  const call = Effect.fn("DiscordApi.call")(function* (
    token: string,
    method: "GET" | "POST",
    path: string,
    body?: Record<string, unknown>,
  ) {
    let request = HttpClientRequest.make(method)(`${base}${path}`).pipe(
      HttpClientRequest.setHeader("Authorization", `Bot ${token}`),
    );
    if (body !== undefined) request = request.pipe(HttpClientRequest.bodyJsonUnsafe(body));
    const response = yield* http.execute(request).pipe(
      Effect.provideService(FetchHttpClient.RequestInit, { redirect: "error" }),
      Effect.provideService(HttpClient.TracerPropagationEnabled, false),
      Effect.timeout("30 seconds"),
      Effect.mapError(
        // oxlint-disable-next-line t3code/require-error-cause -- wire error with no cause field; the detail is what the client shows
        () => new MatterBotChannelError({ reason: "upstream", detail: "Discord did not answer." }),
      ),
    );
    const text = yield* response.text.pipe(Effect.orElseSucceed(() => ""));
    if (response.status < 200 || response.status >= 300) {
      let detail = `http_${response.status}`;
      try {
        const parsed = JSON.parse(text) as { message?: unknown };
        if (typeof parsed.message === "string") detail = parsed.message.slice(0, 240);
      } catch {}
      return yield* new MatterBotChannelError({
        reason: reasonFor(response.status, detail),
        detail,
      });
    }
    try {
      return JSON.parse(text) as unknown;
    } catch {
      return yield* new MatterBotChannelError({
        reason: "upstream",
        detail: "Discord sent an unreadable answer.",
      });
    }
  });
  return DiscordApi.of({
    getMe: Effect.fn("DiscordApi.getMe")(function* (token) {
      const r = (yield* call(token, "GET", "/users/@me")) as {
        id?: string;
        username?: string;
        global_name?: string;
      };
      return {
        id: r.id ?? "",
        username: r.username ?? null,
        name: r.global_name ?? r.username ?? null,
      };
    }),
    gatewayBot: Effect.fn("DiscordApi.gatewayBot")(function* (token) {
      const r = (yield* call(token, "GET", "/gateway/bot")) as { url?: string };
      return { url: typeof r.url === "string" && r.url ? r.url : "wss://gateway.discord.gg" };
    }),
    createMessage: Effect.fn("DiscordApi.createMessage")(function* (token, channelId, body) {
      return (yield* call(
        token,
        "POST",
        `/channels/${encodeURIComponent(channelId)}/messages`,
        body,
      )) as { id: string; channel_id: string };
    }),
  });
});
export const layer = Layer.effect(DiscordApi, make).pipe(Layer.provide(FetchHttpClient.layer));
