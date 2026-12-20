import type { ChannelInbound } from "../channels/channelCore.ts";

/** Discord's MESSAGE_CREATE fields as far as Bot Discord reads them. */
export interface DiscordMessagePayload {
  readonly id?: string;
  readonly channel_id?: string;
  readonly guild_id?: string;
  readonly content?: string;
  readonly author?: {
    readonly id?: string;
    readonly username?: string;
    readonly global_name?: string;
    readonly discriminator?: string;
    readonly bot?: boolean;
  };
  readonly mentions?: ReadonlyArray<{ readonly id?: string }>;
  readonly referenced_message?: { readonly author?: { readonly id?: string } };
}

const stripMention = (text: string, botUserId: string) =>
  text.replace(new RegExp(`<@!?${botUserId}>`, "g"), "").trim();

/**
 * Normalizes a message the bot may act on. In guilds that means a mention or a reply to the bot;
 * direct messages always count. This keeps the private bot from answering ordinary channel chatter.
 */
export function discordInbound(
  payload: DiscordMessagePayload,
  botUserId: string,
): Omit<ChannelInbound, "eventId"> | null {
  const author = payload.author;
  if (
    typeof payload.id !== "string" ||
    typeof payload.channel_id !== "string" ||
    typeof author?.id !== "string" ||
    typeof payload.content !== "string"
  )
    return null;
  if (author.bot === true || author.id === botUserId) return null;
  const direct = payload.guild_id === undefined;
  const mentionsBot = payload.mentions?.some((user) => user.id === botUserId) === true;
  const repliesToBot = payload.referenced_message?.author?.id === botUserId;
  if (!direct && !mentionsBot && !repliesToBot) return null;
  const discriminator =
    author.discriminator && author.discriminator !== "0" ? `#${author.discriminator}` : "";
  const username = author.username ?? null;
  return {
    messageId: payload.id,
    senderId: author.id,
    senderUsername: username,
    senderTag: username ? `${username}${discriminator}` : null,
    senderName: author.global_name || username || author.id,
    senderIsBot: false,
    group: !direct,
    addressed: true,
    conversationId: payload.channel_id,
    conversationLabel: direct
      ? "a direct message"
      : payload.guild_id
        ? `Discord channel ${payload.channel_id}`
        : "a Discord conversation",
    text: direct ? payload.content : stripMention(payload.content, botUserId),
    replyToMessageId: payload.id,
    messageThreadId: null,
  };
}

export interface DiscordGatewayFrame {
  readonly op?: number;
  readonly t?: string | null;
  readonly s?: number | null;
  readonly d?: unknown;
}
export const parseDiscordGatewayFrame = (frame: string): DiscordGatewayFrame | null => {
  try {
    const parsed = JSON.parse(frame) as DiscordGatewayFrame;
    return typeof parsed.op === "number" ? parsed : null;
  } catch {
    return null;
  }
};
