import * as Config from "effect/Config";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import { MatterBotChannelError } from "../channels/channelCore.ts";

/** Points the Bot API at a local fake for tests and dev checks; unset is Telegram itself. */
export const API_URL_ENV = "MATTER_TELEGRAM_API_URL";
const apiUrl = Config.String(API_URL_ENV).pipe(Config.withDefault("https://api.telegram.org"));

export interface TelegramAccount {
  readonly id: string;
  readonly username: string | null;
  readonly name: string | null;
}
export interface TelegramUpdatePage {
  readonly updates: readonly unknown[];
}
export interface TelegramWebhookInfo {
  readonly url?: string;
  readonly last_error_message?: string;
  readonly last_error_date?: number;
  readonly pending_update_count?: number;
}
export interface TelegramApiShape {
  readonly getMe: (token: string) => Effect.Effect<TelegramAccount, MatterBotChannelError>;
  readonly getUpdates: (
    token: string,
    offset: number,
    timeoutSeconds: number,
  ) => Effect.Effect<readonly unknown[], MatterBotChannelError>;
  readonly setWebhook: (
    token: string,
    url: string,
    secretToken: string,
  ) => Effect.Effect<void, MatterBotChannelError>;
  readonly deleteWebhook: (token: string) => Effect.Effect<void, MatterBotChannelError>;
  readonly getWebhookInfo: (
    token: string,
  ) => Effect.Effect<TelegramWebhookInfo, MatterBotChannelError>;
  readonly sendMessage: (
    token: string,
    body: Record<string, unknown>,
  ) => Effect.Effect<{ messageId: string }, MatterBotChannelError>;
}
export class TelegramApi extends Context.Service<TelegramApi, TelegramApiShape>()(
  "t3/matter/bots/telegram/TelegramApi",
) {}

const reasonFor = (status: number, description: string): MatterBotChannelError["reason"] =>
  status === 409
    ? "conflict"
    : status === 401 || status === 404 || /unauthorized|forbidden|token/i.test(description)
      ? "unauthorized"
      : status === 400 || status === 422
        ? "invalid_request"
        : status === 404
          ? "not_found"
          : "upstream";

const make = Effect.gen(function* () {
  const http = yield* HttpClient.HttpClient;
  const base = yield* apiUrl;
  const call = Effect.fn("TelegramApi.call")(function* (
    token: string,
    method: string,
    body: Record<string, unknown>,
    timeoutSeconds = 30,
  ) {
    // Telegram puts the token in the path. Errors here are fixed strings or Telegram's own
    // description; the request URL and its token are never copied into an error.
    const request = HttpClientRequest.post(`${base}/bot${token}/${method}`).pipe(
      HttpClientRequest.bodyJsonUnsafe(body),
    );
    const response = yield* http.execute(request).pipe(
      Effect.provideService(FetchHttpClient.RequestInit, { redirect: "error" }),
      Effect.provideService(HttpClient.TracerPropagationEnabled, false),
      Effect.timeout(`${timeoutSeconds + 10} seconds`),
      Effect.mapError(
        // oxlint-disable-next-line t3code/require-error-cause -- wire error with no cause field; the detail is what the client shows
        () => new MatterBotChannelError({ reason: "upstream", detail: "Telegram did not answer." }),
      ),
    );
    const parsed = yield* response.json.pipe(
      Effect.mapError(
        () =>
          // oxlint-disable-next-line t3code/require-error-cause -- wire error with no cause field; the detail is what the client shows
          new MatterBotChannelError({
            reason: "upstream",
            detail: `Telegram answered ${response.status} without JSON.`,
          }),
      ),
    );
    const result = (parsed ?? {}) as {
      ok?: unknown;
      result?: unknown;
      error_code?: unknown;
      description?: unknown;
    };
    if (result.ok !== true) {
      const status = typeof result.error_code === "number" ? result.error_code : response.status;
      const description =
        typeof result.description === "string"
          ? result.description.slice(0, 240)
          : `http_${status}`;
      return yield* new MatterBotChannelError({
        reason: reasonFor(status, description),
        detail: description,
      });
    }
    return result.result;
  });
  return TelegramApi.of({
    getMe: Effect.fn("TelegramApi.getMe")(function* (token: string) {
      const r = (yield* call(token, "getMe", {})) as {
        id?: number;
        username?: string;
        first_name?: string;
      };
      return {
        id: String(r.id ?? ""),
        username: r.username ?? null,
        name: r.first_name ?? null,
      };
    }),
    getUpdates: Effect.fn("TelegramApi.getUpdates")(function* (token, offset, timeoutSeconds) {
      return (yield* call(
        token,
        "getUpdates",
        {
          offset,
          timeout: timeoutSeconds,
          limit: 100,
          allowed_updates: ["message"],
        },
        timeoutSeconds,
      )) as readonly unknown[];
    }),
    setWebhook: Effect.fn("TelegramApi.setWebhook")(function* (token, url, secretToken) {
      yield* call(token, "setWebhook", {
        url,
        secret_token: secretToken,
        allowed_updates: ["message"],
      });
    }),
    deleteWebhook: Effect.fn("TelegramApi.deleteWebhook")(function* (token) {
      yield* call(token, "deleteWebhook", {});
    }),
    getWebhookInfo: Effect.fn("TelegramApi.getWebhookInfo")(function* (token) {
      return (yield* call(token, "getWebhookInfo", {})) as TelegramWebhookInfo;
    }),
    sendMessage: Effect.fn("TelegramApi.sendMessage")(function* (token, body) {
      const r = (yield* call(token, "sendMessage", body)) as { message_id?: number };
      return { messageId: String(r.message_id ?? "") };
    }),
  });
});
export const layer = Layer.effect(TelegramApi, make).pipe(Layer.provide(FetchHttpClient.layer));
