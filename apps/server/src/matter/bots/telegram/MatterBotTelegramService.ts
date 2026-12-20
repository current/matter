import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";
import {
  chunkMarkdown,
  MatterBotChannelError,
  makeChannelCore,
  makeChannelReplyFollower,
  type ChannelConnectionHandlers,
  type ChannelConnectionPlan,
  type ChannelPostTarget,
} from "../channels/channelCore.ts";
import * as Api from "./TelegramApi.ts";
import {
  nextTelegramOffset,
  telegramInbound,
  type TelegramUpdate,
} from "./matterBotTelegramRouting.ts";

export { MatterBotChannelError as MatterBotTelegramError };

const TEXT_LIMIT = 4096;
const numeric = (id: string) => (/^-?\d{1,15}$/.test(id) ? Number(id) : id);
const webhookEndpoint = (webhookUrl: string, botId: string) => {
  const parsedBase = new URL(webhookUrl);
  const base = `${parsedBase.origin}${parsedBase.pathname}`.replace(/\/+$/, "");
  return `${base}/api/mattr/bot-telegram/webhook/${encodeURIComponent(botId)}`;
};

const transport = (api: Api.TelegramApi["Service"]) => ({
  validateToken: (token: string) => api.getMe(token),
  sendText: Effect.fn("MatterBotTelegram.sendText")(function* (
    token: string,
    target: ChannelPostTarget,
    text: string,
  ) {
    let first: { id: string; conversationId: string } | null = null;
    for (const [index, part] of chunkMarkdown(text, TEXT_LIMIT).entries()) {
      const sent = yield* api.sendMessage(token, {
        chat_id: numeric(target.conversationId),
        text: part,
        disable_web_page_preview: true,
        ...(index === 0 && target.replyToMessageId
          ? { reply_parameters: { message_id: Number(target.replyToMessageId) } }
          : {}),
        ...(target.messageThreadId ? { message_thread_id: Number(target.messageThreadId) } : {}),
      });
      first ??= { id: sent.messageId, conversationId: target.conversationId };
    }
    if (!first)
      return yield* api
        .sendMessage(token, {
          chat_id: numeric(target.conversationId),
          text: "(empty)",
        })
        .pipe(
          Effect.map((sent) => ({ id: sent.messageId, conversationId: target.conversationId })),
        );
    return first;
  }),
  start: Effect.fn("MatterBotTelegram.start")(function* (
    plan: ChannelConnectionPlan,
    handlers: ChannelConnectionHandlers,
  ) {
    const me = yield* api.getMe(plan.token);
    if (plan.webhookUrl) {
      const endpoint = webhookEndpoint(plan.webhookUrl, plan.botId);
      yield* api.setWebhook(plan.token, endpoint, plan.hookSecret);
      const webhookDetail = (info: Api.TelegramWebhookInfo) => {
        const pending = info.pending_update_count ?? 0;
        return pending > 0 && info.last_error_message
          ? `Telegram could not deliver ${pending} webhook ${pending === 1 ? "update" : "updates"}: ${info.last_error_message.slice(0, 160)}`
          : null;
      };
      const firstChecked = yield* Effect.result(api.getWebhookInfo(plan.token));
      if (
        firstChecked._tag === "Success" &&
        typeof firstChecked.success.url === "string" &&
        firstChecked.success.url !== endpoint
      )
        return yield* new MatterBotChannelError({
          reason: "conflict",
          detail:
            "Telegram is delivering this bot token to a different webhook. Reconnect to claim it again.",
        });
      let detail = firstChecked._tag === "Success" ? webhookDetail(firstChecked.success) : null;
      yield* handlers.connected(plan.botId, me, detail);
      let checkFailures = firstChecked._tag === "Failure" ? 1 : 0;
      // Keep a light check alive in webhook mode; ingress itself arrives on the HTTP route. A
      // failed check is not a failed webhook connection, so it retries here rather than cycling.
      while (true) {
        yield* Effect.sleep("30 seconds");
        const checked = yield* Effect.result(api.getWebhookInfo(plan.token));
        if (checked._tag === "Failure") {
          checkFailures += 1;
          if (checkFailures < 3) continue;
          if (detail !== null) continue;
          detail =
            "Telegram webhook delivery can't be checked right now; the last known state is unchanged.";
          yield* handlers.connected(plan.botId, me, detail);
          continue;
        }
        checkFailures = 0;
        if (typeof checked.success.url === "string" && checked.success.url !== endpoint)
          return yield* new MatterBotChannelError({
            reason: "conflict",
            detail:
              "Telegram is delivering this bot token to a different webhook. Reconnect to claim it again.",
          });
        const nextDetail = webhookDetail(checked.success);
        if (nextDetail === detail) continue;
        detail = nextDetail;
        yield* handlers.connected(plan.botId, me, detail);
      }
    }
    // Polling and webhooks are mutually exclusive, so a polling connection always clears one.
    yield* api.deleteWebhook(plan.token).pipe(Effect.ignore);
    yield* handlers.connected(plan.botId, me);
    let offset = 0;
    while (true) {
      const updates = (yield* api.getUpdates(plan.token, offset, 20)) as readonly TelegramUpdate[];
      for (const update of updates) {
        const normalized = telegramInbound(update, me);
        if (normalized && typeof update.update_id === "number")
          // A recording failure escapes before the next offset acknowledges the update. The
          // supervised reconnect then receives it again, and durable ingress dedups it.
          yield* handlers.inbound(plan.botId, {
            ...normalized,
            eventId: `update:${update.update_id}`,
          });
      }
      offset = nextTelegramOffset(updates, offset);
    }
  }),
  disconnect: Effect.fn("MatterBotTelegram.disconnect")(function* (plan: ChannelConnectionPlan) {
    if (!plan.webhookUrl) return;
    // Only remove a webhook this host still owns. After another host claims the token, local
    // disconnect must not undo that host's active delivery.
    const info = yield* api.getWebhookInfo(plan.token);
    if (info.url === webhookEndpoint(plan.webhookUrl, plan.botId))
      yield* api.deleteWebhook(plan.token);
  }),
});

export const make = Effect.gen(function* () {
  const api = yield* Api.TelegramApi;
  const core = yield* makeChannelCore(
    {
      channel: "telegram",
      addonId: "matter-telegram",
      tokenFile: "matter-telegram-secrets.json",
      label: "Telegram",
      source: "telegram",
      grant: "telegram",
      postTool: "matter_bot_telegram_post",
      tablePrefix: "matter_bot_telegram",
      maxText: TEXT_LIMIT,
    },
    transport(api),
  );
  /** Telegram webhook ingress; the secret token header is checked before anything is recorded. */
  const receiveWebhook = Effect.fn("MatterBotTelegram.receiveWebhook")(function* (
    botId: string,
    secret: string | null,
    update: TelegramUpdate,
  ) {
    if (!secret || !(yield* core.validHookSecret(botId, secret))) return "ignored" as const;
    // Polling is the default; a webhook message is accepted only after a public URL is configured.
    // This is the single mode check for the request, so a save cannot turn an authenticated
    // handoff update into a false acknowledgement between a route check and recording.
    const status = yield* core.status(botId);
    if (!status.webhookUrl) return "unavailable" as const;
    const normalized = telegramInbound(update, status.account);
    if (!normalized || typeof update.update_id !== "number") return "ignored" as const;
    return (yield* core.receive(botId, {
      ...normalized,
      eventId: `update:${update.update_id}`,
    }))
      ? ("received" as const)
      : ("ignored" as const);
  });
  return { ...core, receiveWebhook };
});
export type MatterBotTelegram = Effect.Success<typeof make>;
export class MatterBotTelegramService extends Context.Service<
  MatterBotTelegramService,
  MatterBotTelegram
>()("t3/matter/bots/telegram/MatterBotTelegramService") {}

/** The service, its per-bot connection supervisor and its opt-in reply follower. */
export const layer = Layer.effect(
  MatterBotTelegramService,
  Effect.gen(function* () {
    const service = yield* make;
    // oxlint-disable-next-line t3code/no-unbounded-retry -- connection supervisor for the server's life; the layer's scope ends it
    yield* service.watch.pipe(Effect.retry(Schedule.spaced("30 seconds")), Effect.forkScoped);
    yield* (yield* makeChannelReplyFollower("matter_bot_telegram", service)).pipe(
      Effect.forkScoped,
    );
    return service;
  }),
).pipe(Layer.provide(Api.layer));
