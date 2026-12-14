import type { MatterBotAvatar } from "@t3tools/contracts";
import { createContext, use, useMemo } from "react";

/** The bot a chat belongs to, which its transcript, status line and composer speak as. */
export interface BotChatPresentation {
  readonly id: string;
  readonly name: string;
  readonly avatar: MatterBotAvatar;
}

/** Set around a bot's own conversation (Main, a topic, a room discussion); null in any other chat. */
export const BotChatContext = createContext<BotChatPresentation | null>(null);

/** When the bot's newest run of messages last spoke, if the reader hasn't replied since. */
export const BotGroupTailContext = createContext<number | null>(null);

export function useBotChat(): BotChatPresentation | null {
  return use(BotChatContext);
}

/** The avatar beside a bot's messages, and the gutter its activity lines and steps share. */
export const BOT_AVATAR_SIZE = 28;
export const BOT_AVATAR_GAP = 8;
export const BOT_GUTTER = BOT_AVATAR_SIZE + BOT_AVATAR_GAP;
/** A message bubble's text inset, which the avatar and name beside a bot's bubble line up with. */
export const BUBBLE_INSET_X = 14;
export const BUBBLE_INSET_Y = 9;

/** The presentation by value: the roster hands a new bot object on every refresh. */
export function useBotChatPresentation(
  bot: { readonly id: string; readonly name: string; readonly avatar: MatterBotAvatar } | null,
): BotChatPresentation | null {
  const id = bot?.id ?? null;
  const name = bot?.name ?? "";
  const avatarKey = bot === null ? "" : JSON.stringify(bot.avatar);
  return useMemo(
    () => (id === null ? null : { id, name, avatar: JSON.parse(avatarKey) as MatterBotAvatar }),
    [id, name, avatarKey],
  );
}
