import * as Config from "effect/Config";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";

/** Points the Web API at a local fake for tests and dev checks; unset is Slack itself. */
export const API_URL_ENV = "MATTER_SLACK_API_URL";
const apiUrl = Config.String(API_URL_ENV).pipe(Config.withDefault("https://slack.com/api"));

export class MatterBotSlackError extends Schema.TaggedError<MatterBotSlackError>()(
  "MatterBotSlackError",
  {
    reason: Schema.Literals([
      "disabled",
      "unconfigured",
      "unauthorized",
      "not_found",
      "invalid_request",
      "conflict",
      "upstream",
      "storage",
    ]),
    /** Safe to show: Slack's error code or a short note, never a token. */
    detail: Schema.optional(Schema.String),
  },
) {}

export interface SlackIdentity {
  readonly team: string;
  readonly teamId: string;
  readonly userId: string;
  readonly user: string;
  /** The Slack app the bot token belongs to, to check the app-level token is from the same one. */
  readonly appId: string | null;
}
export interface SlackConversation {
  readonly id: string;
  readonly name?: string;
  readonly is_im?: boolean;
  /** For a DM, the person on the other side. */
  readonly user?: string;
  readonly is_mpim?: boolean;
  readonly is_private?: boolean;
  readonly is_member?: boolean;
  readonly is_archived?: boolean;
}
export interface SlackPost {
  readonly channel: string;
  readonly markdown: string;
  readonly threadTs?: string;
  /** Needs chat:write.customize: each bot posts under its own name. */
  readonly username?: string;
}

/** The Slack Web API calls Bot Slack makes, keyed per call so a new token takes effect at once. */
export interface SlackApiShape {
  readonly authTest: (botToken: string) => Effect.Effect<SlackIdentity, MatterBotSlackError>;
  /** A fresh Socket Mode URL; each one is good for a single connection. */
  readonly openConnection: (appToken: string) => Effect.Effect<string, MatterBotSlackError>;
  readonly postMessage: (
    botToken: string,
    post: SlackPost,
  ) => Effect.Effect<{ ts: string; channel: string }, MatterBotSlackError>;
  readonly userName: (
    botToken: string,
    userId: string,
  ) => Effect.Effect<string, MatterBotSlackError>;
  readonly conversation: (
    botToken: string,
    channel: string,
  ) => Effect.Effect<SlackConversation, MatterBotSlackError>;
  /** Public and private channels the app is a member of. */
  readonly memberChannels: (
    botToken: string,
  ) => Effect.Effect<readonly SlackConversation[], MatterBotSlackError>;
}

export class SlackApi extends Context.Service<SlackApi, SlackApiShape>()(
  "t3/matter/bots/slack/SlackApi",
) {}

const reasonFor = (error: string): MatterBotSlackError["reason"] =>
  /^(invalid_auth|not_authed|account_inactive|token_revoked|token_expired|missing_scope|not_allowed_token_type)$/.test(
    error,
  )
    ? "unauthorized"
    : /^(channel_not_found|user_not_found|not_in_channel|thread_not_found)$/.test(error)
      ? "not_found"
      : /^(invalid_|msg_too_long|no_text|too_many)/.test(error)
        ? "invalid_request"
        : "upstream";

/** Slack splits a long answer for us only up to 12,000 characters of markdown. */
export const MARKDOWN_LIMIT = 12_000;

const make = Effect.gen(function* () {
  const http = yield* HttpClient.HttpClient;
  const base = yield* apiUrl;
  const call = Effect.fn("SlackApi.call")(function* (
    token: string,
    method: string,
    body: Record<string, string | number | boolean> = {},
  ) {
    // Form encoding: Slack's read methods don't all take JSON bodies.
    const request = HttpClientRequest.post(`${base}/${method}`).pipe(
      HttpClientRequest.bearerToken(Redacted.make(token)),
      HttpClientRequest.bodyUrlParams(
        Object.fromEntries(Object.entries(body).map(([k, v]) => [k, String(v)])),
      ),
    );
    const response = yield* http.execute(request).pipe(
      Effect.provideService(FetchHttpClient.RequestInit, { redirect: "error" }),
      Effect.provideService(HttpClient.TracerPropagationEnabled, false),
      Effect.timeout("30 seconds"),
      Effect.mapError(
        // oxlint-disable-next-line t3code/require-error-cause -- wire error with no cause field; the detail is what the client shows
        () => new MatterBotSlackError({ reason: "upstream", detail: "Slack did not answer." }),
      ),
    );
    const parsed = yield* response.json.pipe(
      Effect.mapError(
        () =>
          // oxlint-disable-next-line t3code/require-error-cause -- wire error with no cause field; the detail is what the client shows
          new MatterBotSlackError({
            reason: "upstream",
            detail: `Slack answered ${response.status} without JSON.`,
          }),
      ),
    );
    const result = (parsed ?? {}) as { ok?: unknown; error?: unknown } & Record<string, unknown>;
    if (result.ok !== true) {
      const error = typeof result.error === "string" ? result.error : `http_${response.status}`;
      return yield* new MatterBotSlackError({ reason: reasonFor(error), detail: error });
    }
    return result;
  });
  return SlackApi.of({
    authTest: Effect.fn("SlackApi.authTest")(function* (botToken: string) {
      const r = yield* call(botToken, "auth.test");
      const bot = typeof r.bot_id === "string" ? r.bot_id : null;
      const info = bot
        ? yield* call(botToken, "bots.info", { bot }).pipe(
            // A missing scope needs a reinstall, so it surfaces; anything else is retried later.
            Effect.asSome,
            Effect.catchTags({
              MatterBotSlackError: (e) =>
                e.reason === "unauthorized" ? Effect.fail(e) : Effect.succeedNone,
            }),
          )
        : Option.none();
      const appId = Option.match(info, {
        onNone: () => null,
        onSome: (i) => (i.bot as { app_id?: unknown } | undefined)?.app_id,
      });
      return {
        team: String(r.team ?? ""),
        teamId: String(r.team_id ?? ""),
        userId: String(r.user_id ?? ""),
        user: String(r.user ?? ""),
        appId: typeof appId === "string" ? appId : null,
      };
    }),
    openConnection: Effect.fn("SlackApi.openConnection")(function* (appToken: string) {
      const r = yield* call(appToken, "apps.connections.open");
      if (typeof r.url !== "string")
        return yield* new MatterBotSlackError({ reason: "upstream", detail: "no_url" });
      return r.url;
    }),
    postMessage: Effect.fn("SlackApi.postMessage")(function* (botToken: string, post: SlackPost) {
      const r = yield* call(botToken, "chat.postMessage", {
        channel: post.channel,
        markdown_text: post.markdown,
        ...(post.threadTs ? { thread_ts: post.threadTs } : {}),
        ...(post.username ? { username: post.username } : {}),
        unfurl_links: false,
      });
      return { ts: String(r.ts ?? ""), channel: String(r.channel ?? post.channel) };
    }),
    userName: Effect.fn("SlackApi.userName")(function* (botToken: string, userId: string) {
      const r = yield* call(botToken, "users.info", { user: userId });
      const user = (r.user ?? {}) as {
        name?: string;
        real_name?: string;
        profile?: { display_name?: string; real_name?: string };
      };
      return (
        user.profile?.display_name ||
        user.profile?.real_name ||
        user.real_name ||
        user.name ||
        userId
      );
    }),
    conversation: Effect.fn("SlackApi.conversation")(function* (botToken: string, channel: string) {
      return (yield* call(botToken, "conversations.info", { channel }))
        .channel as SlackConversation;
    }),
    memberChannels: Effect.fn("SlackApi.memberChannels")(function* (botToken: string) {
      const channels: SlackConversation[] = [];
      let cursor = "";
      for (let page = 0; page < 10; page++) {
        const r = yield* call(botToken, "conversations.list", {
          types: "public_channel,private_channel",
          exclude_archived: true,
          limit: 200,
          ...(cursor ? { cursor } : {}),
        });
        for (const c of (r.channels ?? []) as SlackConversation[])
          if (c.is_member || c.is_private) channels.push(c);
        cursor = String(
          (r.response_metadata as { next_cursor?: string } | undefined)?.next_cursor ?? "",
        );
        if (!cursor) break;
      }
      return channels;
    }),
  });
});
export const layer = Layer.effect(SlackApi, make).pipe(Layer.provide(FetchHttpClient.layer));
