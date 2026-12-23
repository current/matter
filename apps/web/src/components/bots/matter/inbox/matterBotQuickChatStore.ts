import { botPinKey } from "@t3tools/client-runtime/matter/bot-pins";
import { useSyncExternalStore } from "react";

import type { NativeCrewBot } from "../matterBotHosts";

// The bot (by its pin key) whose quick chat is open; one at a time, app-wide.
let openKey: string | null = null;
const listeners = new Set<() => void>();

export const setMatterBotQuickChatOpenKey = (key: string | null) => {
  openKey = key;
  for (const listener of listeners) listener();
};

/** Opens a small composer to message a bot's Main without leaving the page. */
export function openMatterBotQuickChat(bot: Pick<NativeCrewBot, "environmentId" | "remoteBotId">) {
  setMatterBotQuickChatOpenKey(botPinKey(bot.environmentId, bot.remoteBotId));
}

/** The quick chat shows this bot's replies itself. */
export const isMatterBotQuickChatOpen = (
  bot: Pick<NativeCrewBot, "environmentId" | "remoteBotId">,
) => openKey === botPinKey(bot.environmentId, bot.remoteBotId);

export function useMatterBotQuickChatOpenKey() {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => openKey,
    () => null,
  );
}
