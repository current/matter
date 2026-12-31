import type { BotActivityState, BotMessage } from "@t3tools/contracts/matterBots";
import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import { randomUuidV4 } from "@t3tools/provider-core/server/randomUuid";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import type * as AddonConfigService from "../../../bots/AddonConfigService.ts";
import * as BotsPlatformService from "../../../bots/BotsPlatformService.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { GrokBotToolkit, type GrokBotMessageSummary } from "./tools.ts";

const PROVIDER_ID = "grok-bot";
const ADDON_ID = "grok-bot";
/** First line of every agent send, so Grok Bot and the user can tell it from the user's own words. */
export const MATTER_AGENT_LABEL = "From a Matter coding agent:\n\n";
const DEFAULT_READ_LIMIT = 10;
const DEFAULT_WAIT_SECONDS = 120;
const POLL_MS = 1_500;
/** Enough to find the sent message and everything after it while Grok Bot replies. */
const REPLY_WINDOW = 30;
const MAX_MESSAGE_CHARS = 4_000;

const failure = (code: OrchestratorMcpFailure["code"], message: string) =>
  new OrchestratorMcpFailure({ code, message });

const toFailure = (error: BotsPlatformService.BotsPlatformError) => {
  switch (error.code) {
    case "provider_disabled":
    case "provider_not_found":
      return failure("provider_unavailable", "The Grok Bot add-on is off.");
    case "provider_unavailable":
      return failure(
        "provider_unavailable",
        error.detail ??
          "Grok Bot isn't connected. The user can reconnect it in Settings → Bots and add-ons.",
      );
    case "not_found":
      return failure("invalid_request", "Grok Bot has no such Bot. Call grok_bot_list for ids.");
    default:
      return failure("orchestration_error", error.detail ?? "Grok Bot refused the request.");
  }
};

const clip = (text: string) =>
  text.length <= MAX_MESSAGE_CHARS ? text : `${text.slice(0, MAX_MESSAGE_CHARS)}…`;

const summarizeMessage = (message: BotMessage): typeof GrokBotMessageSummary.Type => {
  const fromAgent = message.role === "user" && message.markdown.startsWith(MATTER_AGENT_LABEL);
  return {
    id: message.remoteId,
    from: fromAgent
      ? "matter-agent"
      : message.role === "system"
        ? "system"
        : message.role === "agent"
          ? "bot"
          : message.attribution === "other-agent"
            ? "other-bot"
            : "user",
    text: clip(fromAgent ? message.markdown.slice(MATTER_AGENT_LABEL.length) : message.markdown),
    at: message.createdAt,
  };
};

const preview = (value: unknown) => (typeof value === "string" && value.length > 0 ? value : null);

export const layer = McpToolAccess.toLayer(GrokBotToolkit, {
  grok_bot_list: McpToolAccess.reads(() =>
    Effect.gen(function* () {
      const platform = yield* BotsPlatformService.BotsPlatformService;
      const bots = yield* platform.listBots(PROVIDER_ID).pipe(Effect.mapError(toFailure));
      return {
        bots: bots.map((bot) => ({
          botId: bot.remoteBotId,
          name: bot.name,
          description: preview(bot.metadata.description),
          state: bot.status,
          unread: bot.unreadCount,
          lastMessage: preview(bot.metadata.lastMessagePreview),
          lastActivityAt: preview(bot.metadata.lastActivityAt),
        })),
      };
    }),
  ),
  grok_bot_read: McpToolAccess.reads(({ botId, limit }) =>
    Effect.gen(function* () {
      const platform = yield* BotsPlatformService.BotsPlatformService;
      const [state, page] = yield* Effect.all([
        activityOf(platform, botId),
        platform.getMessages({
          providerId: PROVIDER_ID,
          conversationId: botId,
          olderCursor: null,
          limit: limit ?? DEFAULT_READ_LIMIT,
        }),
      ]).pipe(Effect.mapError(toFailure));
      return {
        state,
        messages: page.messages.slice(-(limit ?? DEFAULT_READ_LIMIT)).map(summarizeMessage),
      };
    }),
  ),
  grok_bot_send: McpToolAccess.writes(({ botId, text, waitSeconds }) =>
    Effect.gen(function* () {
      const platform = yield* BotsPlatformService.BotsPlatformService;
      const labelled = `${MATTER_AGENT_LABEL}${text}`;
      const clientNonce = `mcp:${yield* randomUuidV4}`;
      yield* platform
        .sendMessage({
          providerId: PROVIDER_ID,
          conversationId: botId,
          text: labelled,
          clientNonce,
        })
        .pipe(Effect.mapError(toFailure));
      const wait = waitSeconds ?? DEFAULT_WAIT_SECONDS;
      if (wait === 0) return { status: "sent" as const, reply: [] };
      const deadline = (yield* Clock.currentTimeMillis) + wait * 1_000;
      return yield* awaitReply(platform, { botId, labelled, clientNonce, deadline }).pipe(
        Effect.mapError(toFailure),
      );
    }),
  ),
});

const activityOf = (platform: BotsPlatformService.BotsPlatformService["Service"], botId: string) =>
  platform
    .listConversations({ providerId: PROVIDER_ID, botId })
    .pipe(
      Effect.map(
        (conversations): BotActivityState =>
          conversations.find((conversation) => conversation.conversationId === botId)
            ?.activityState ?? "unknown",
      ),
    );

/**
 * Polls until the Bot answers the sent message and stops working. A run can post several
 * messages (a progress line, then the answer), so it is done only once Grok Bot is idle and the
 * reply held still for one more poll.
 */
const awaitReply = Effect.fn("GrokBotMcp.awaitReply")(function* (
  platform: BotsPlatformService.BotsPlatformService["Service"],
  sent: {
    readonly botId: string;
    readonly labelled: string;
    readonly clientNonce: string;
    readonly deadline: number;
  },
) {
  let settledFingerprint: string | null = null;
  while (true) {
    const page = yield* platform.getMessages({
      providerId: PROVIDER_ID,
      conversationId: sent.botId,
      olderCursor: null,
      limit: REPLY_WINDOW,
    });
    const state = yield* activityOf(platform, sent.botId);
    const sentIndex = page.messages.findLastIndex(
      (message) =>
        message.role === "user" &&
        (message.clientNonce === sent.clientNonce || message.markdown === sent.labelled),
    );
    const reply =
      sentIndex === -1
        ? []
        : page.messages.slice(sentIndex + 1).filter((message) => message.role !== "user");
    const summary = reply.map(summarizeMessage);
    if (state === "error") return { status: "error" as const, reply: summary };
    if (reply.length > 0 && (state === "waiting_for_user" || state === "waiting_for_approval")) {
      return { status: "waiting_for_user" as const, reply: summary };
    }
    if (reply.length > 0 && state !== "working") {
      const fingerprint = reply
        .map((message) => `${message.remoteId}:${message.markdown}`)
        .join("\n");
      if (fingerprint === settledFingerprint) return { status: "replied" as const, reply: summary };
      settledFingerprint = fingerprint;
    } else {
      settledFingerprint = null;
    }
    if ((yield* Clock.currentTimeMillis) >= sent.deadline) {
      return { status: "working" as const, reply: summary };
    }
    yield* Effect.sleep(POLL_MS);
  }
});

/** Lists the tools only while the add-on is on, so they cost agents no context when off. */
export const toolListCheck =
  (addons: Pick<AddonConfigService.AddonConfigService["Service"], "isEnabled">) =>
  ({ method }: { readonly method: string }) =>
    method === "tools/list" ? addons.isEnabled(ADDON_ID) : Effect.succeed(true);
