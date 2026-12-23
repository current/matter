import { botPinKey } from "@t3tools/client-runtime/matter/bot-pins";
import { useSyncExternalStore } from "react";

import type { NativeCrewBot } from "../matterBotHosts";

type BotRef = Pick<NativeCrewBot, "environmentId" | "remoteBotId">;

// The bot (by its pin key) whose quick chat is open; one at a time, app-wide.
let openKey: string | null = null;
const listeners = new Set<() => void>();
const setOpenKey = (key: string | null) => {
  openKey = key;
  for (const listener of listeners) listener();
};
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

/** Opens a small composer to message a bot's Main without leaving the page. */
export const openMatterBotQuickChat = (bot: BotRef) =>
  setOpenKey(botPinKey(bot.environmentId, bot.remoteBotId));
export const closeMatterBotQuickChat = () => setOpenKey(null);

/** The quick chat shows this bot's replies itself. */
export const isMatterBotQuickChatOpen = (bot: BotRef) =>
  openKey === botPinKey(bot.environmentId, bot.remoteBotId);

export const useMatterBotQuickChatKey = () => useSyncExternalStore(subscribe, () => openKey);
