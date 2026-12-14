import { useSyncExternalStore } from "react";

import type { BotModePage } from "./botModeTypes";

interface BotModeState {
  /** The page in Home's place. */
  readonly page: BotModePage;
  /**
   * The bot the bar's disc shows and Ask starts a conversation with; null is the Agent, and
   * undefined (nothing chosen this session) the primary bot, else the Agent.
   */
  readonly botKey: string | null | undefined;
}

// For the session only: a launch opens on the crew with the primary bot.
let state: BotModeState = { page: "crew", botKey: undefined };
const listeners = new Set<() => void>();

function set(next: BotModeState) {
  state = next;
  for (const listener of listeners) listener();
}

export function setBotModePage(page: BotModePage) {
  if (state.page !== page) set({ ...state, page });
}

/** A bot by key, or null for the Glass Bar's Agent. */
export function setBotModeBot(botKey: string | null) {
  if (state.botKey !== botKey) set({ ...state, botKey });
}

export function useBotModeState(): BotModeState {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => state,
  );
}
