import type { ChannelInbound } from "../channels/channelCore.ts";

/** Telegram's Update/Message objects as far as Bot Telegram reads them. */
export interface TelegramMessage {
  readonly message_id?: number;
  readonly reply_to_message?: { readonly from?: { readonly id?: number } };
  readonly message_thread_id?: number;
  readonly from?: {
    readonly id?: number;
    readonly is_bot?: boolean;
    readonly username?: string;
    readonly first_name?: string;
    readonly last_name?: string;
  };
  readonly chat?: {
    readonly id?: number;
    readonly type?: string;
    readonly title?: string;
    readonly username?: string;
  };
  readonly text?: string;
}
export interface TelegramUpdate {
  readonly update_id?: number;
  readonly message?: TelegramMessage;
}

const displayName = (from: NonNullable<TelegramMessage["from"]>) =>
  [from.first_name, from.last_name].filter(Boolean).join(" ").trim() ||
  (from.username ? `@${from.username}` : String(from.id ?? "unknown"));

/** Normalizes one update; null for service messages, non-text posts, edits and malformed input. */
export function telegramInbound(
  update: TelegramUpdate,
  account?: { id: string; username: string | null } | null,
): Omit<ChannelInbound, "eventId"> | null {
  const message = update.message;
  const from = message?.from;
  const chat = message?.chat;
  if (
    typeof update.update_id !== "number" ||
    typeof message?.message_id !== "number" ||
    typeof from?.id !== "number" ||
    typeof chat?.id !== "number" ||
    typeof message.text !== "string"
  )
    return null;
  const where =
    chat.type === "private"
      ? "a direct message"
      : chat.title
        ? chat.title
        : chat.type === "channel"
          ? "a channel"
          : "a group";
  return {
    messageId: String(message.message_id),
    senderId: String(from.id),
    senderUsername: from.username ?? null,
    senderTag: from.username ? `@${from.username}` : null,
    senderName: displayName(from),
    senderIsBot: from.is_bot === true,
    group: chat.type !== "private",
    addressed:
      chat.type === "private" ||
      (account != null &&
        (String(message.reply_to_message?.from?.id) === account.id ||
          (message.text.match(/@\w+/g) ?? []).some(
            (mention) => mention.slice(1).toLowerCase() === account.username?.toLowerCase(),
          ))),
    conversationId: String(chat.id),
    conversationLabel: where,
    text: message.text,
    replyToMessageId: String(message.message_id),
    messageThreadId:
      typeof message.message_thread_id === "number" ? String(message.message_thread_id) : null,
  };
}

/** Update ids arrive in order per bot; the highest one plus one confirms everything before it. */
export const nextTelegramOffset = (updates: readonly TelegramUpdate[], current: number) =>
  updates.reduce(
    (offset, update) =>
      typeof update.update_id === "number" ? Math.max(offset, update.update_id + 1) : offset,
    current,
  );
