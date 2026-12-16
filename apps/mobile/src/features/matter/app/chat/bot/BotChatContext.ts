import type { MatterBotAvatar } from "@t3tools/contracts";
import { createContext, use, useMemo } from "react";

/** The bot a chat belongs to, which its transcript, status line and composer speak as. */
export interface BotChatPresentation {
  readonly direct: boolean;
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

/** The avatar beside a bot's messages, and the gutter its bubbles and cards start past. */
export const BOT_AVATAR_SIZE = 28;
export const BOT_AVATAR_GAP = 8;
export const BOT_GUTTER = BOT_AVATAR_SIZE + BOT_AVATAR_GAP;
/** A message bubble's text inset, which the avatar and name beside a bot's bubble line up with. */
export const BUBBLE_INSET_X = 14;
export const BUBBLE_INSET_Y = 9;
/** A bot chat's bubbles keep Messages' tighter insets, so a one-line bubble is about 36pt tall. */
export const BOT_BUBBLE_INSET_X = 12;
export const BOT_BUBBLE_INSET_Y = 7;
/**
 * A sender's name starts on its bubble's straight edge, not on its text edge as Messages sets it:
 * Chris read the text-edge inset as a name that wasn't aligned over its bubble.
 */
export const SENDER_NAME_INSET = 0;
/**
 * Where a bot's activity lines and steps start: their glyph on its bubbles' text edge, so the
 * words and the work read down one column (the glyph sits 1pt inside its lane).
 */
/** Text scaled past this is at an accessibility size (AX1 is 28pt over Large's 17pt). */
export const ACCESSIBILITY_FONT_SCALE = 1.5;

export const BOT_WORK_INDENT = BOT_GUTTER + BOT_BUBBLE_INSET_X - 1;

/** The presentation by value: the roster hands a new bot object on every refresh. */
export function useBotChatPresentation(
  bot: { readonly id: string; readonly name: string; readonly avatar: MatterBotAvatar } | null,
  direct: boolean,
): BotChatPresentation | null {
  const id = bot?.id ?? null;
  const name = bot?.name ?? "";
  const avatarKey = bot === null ? "" : JSON.stringify(bot.avatar);
  return useMemo(
    () =>
      id === null ? null : { direct, id, name, avatar: JSON.parse(avatarKey) as MatterBotAvatar },
    [direct, id, name, avatarKey],
  );
}
