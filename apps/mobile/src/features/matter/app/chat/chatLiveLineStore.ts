import { useSyncExternalStore } from "react";

import type { ChatLiveWorkToggle } from "./ChatTranscriptContext";

/** What only the transcript knows of the live turn, for the line over the composer. */
export interface ChatLiveFacts {
  /** When the message now on its way was sent: the line shows before its run reports. */
  readonly sendingSince: string | null;
  /** With work details hidden, the live turn's steps, which a tap on the line unfolds. */
  readonly steps: ChatLiveWorkToggle | null;
}

const NONE: ChatLiveFacts = { sendingSince: null, steps: null };
const facts = new Map<string, ChatLiveFacts>();
const toggles = new Map<string, () => void>();
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/**
 * `pane` tells a chat's two mounted copies apart while the Duo folds. The transcript sets this on
 * every render of a running turn, so only a change it can show reaches the line.
 */
export function setChatLiveFacts(pane: string, next: ChatLiveFacts | null) {
  if (next === null) {
    toggles.delete(pane);
    if (!facts.delete(pane)) return;
  } else {
    if (next.steps) toggles.set(pane, next.steps.onToggle);
    const before = facts.get(pane) ?? NONE;
    if (before.sendingSince === next.sendingSince && before.steps?.open === next.steps?.open)
      return;
    facts.set(pane, {
      sendingSince: next.sendingSince,
      steps: next.steps && { open: next.steps.open, onToggle: () => toggles.get(pane)?.() },
    });
  }
  for (const listener of listeners) listener();
}

export function useChatLiveFacts(pane: string): ChatLiveFacts {
  return useSyncExternalStore(subscribe, () => facts.get(pane) ?? NONE);
}
