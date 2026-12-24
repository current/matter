import { matterBotChatTheme } from "@t3tools/client-runtime/matter/bot-avatar";
import { useColorScheme } from "react-native";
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

const neutralTheme = matterBotChatTheme(null);
/** A sent bubble with no colour to take: the bot has none of its own, or a room has several bots. */
export const NEUTRAL_SENT_BUBBLE = { light: "#1c1c1c", dark: "rgba(245, 245, 245, 0.18)" };

export function useBotChatAccent(surface: "bubble" | "button" = "bubble") {
  const bot = useBotChat();
  const scheme = useColorScheme() === "dark" ? "dark" : "light";
  if (!bot?.direct) return null;
  const theme = matterBotChatTheme(bot.avatar);
  return theme === neutralTheme && surface === "bubble"
    ? { bubble: NEUTRAL_SENT_BUBBLE[scheme], ink: "#ffffff" }
    : theme[scheme];
}

/** Whether a bot has no colour of its own, so its chat speaks in black and grey. */
export function isNeutralBot(avatar: MatterBotAvatar): boolean {
  return matterBotChatTheme(avatar) === neutralTheme;
}

/** `surface` is `fill` as it lands on the chat's ground, to measure contrast against. */
export const BOT_BUBBLE = {
  light: { ink: "#1c1c1c", fill: "rgba(28, 28, 28, 0.06)", surface: "#E7E7E7" },
  dark: { ink: "#f5f5f5", fill: "#262628", surface: "#262628" },
};

/** The avatar beside a bot's messages, and the gutter its bubbles and cards start past. */
export const BOT_AVATAR_SIZE = 28;
export const BOT_AVATAR_GAP = 8;
export const BOT_GUTTER = BOT_AVATAR_SIZE + BOT_AVATAR_GAP;
/** A message bubble's text inset, which the avatar and name beside a bot's bubble line up with. */
export const BUBBLE_INSET_X = 14;
export const BUBBLE_INSET_Y = 9;
/** A bot chat's bubbles keep Messages' insets, with 22pt text in a 38pt bubble. */
export const BOT_BUBBLE_INSET_X = 14;
export const BOT_BUBBLE_INSET_Y = 8;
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
