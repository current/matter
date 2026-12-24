import type { BotModeBot } from "../botmode/botModeTypes";
import type { RowState } from "../chats/ChatRowLine";
import type { MatterState } from "../ui/MStateMark";

/** The state a bot's activity stands for; null at rest, off or away. */
export function botState(
  bot: Pick<BotModeBot, "activity" | "online" | "quietSince">,
): MatterState | null {
  if (!bot.online) return null;
  switch (bot.activity) {
    case "needs-you":
      return "needs";
    case "working":
      return bot.quietSince === null ? "running" : "quiet";
    case "waiting":
      return "background";
    case "failed":
      return "failed";
    case "idle":
    case "offline":
      return null;
  }
}

/**
 * A bot's line two by the Mac's Crew rule: its latest line (or the sign-in it waits on), and the
 * state's word at the end while it isn't at rest.
 */
export function botRowLine(
  bot: BotModeBot,
  resting: string,
): { readonly text: string; readonly state: RowState | null } {
  if (bot.activity === "idle") return { text: resting, state: null };
  return {
    // The detail repeats the state's word unless it names a sign-in.
    text: bot.detail === bot.status ? resting : bot.detail,
    state: { word: bot.status, state: botState(bot) ?? "background" },
  };
}
