import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { createContext, use } from "react";

/**
 * The chat a transcript row belongs to. Cards registered in `cards/index.ts` take only an item id,
 * so they read their thread from here.
 */
export const ChatThreadContext = createContext<ScopedThreadRef | null>(null);

export function useChatThread(): ScopedThreadRef {
  const ref = use(ChatThreadContext);
  if (ref === null) throw new Error("useChatThread outside a chat transcript");
  return ref;
}
