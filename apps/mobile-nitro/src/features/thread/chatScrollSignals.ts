import type { ScopedThreadRef } from "@t3tools/contracts/environment";

export type ChatScrollPaneScope = "main" | "inspector";

export type ChatScrollSignal =
  | { readonly kind: "send"; readonly messageId: string }
  | { readonly kind: "queue"; readonly messageId: string }
  | { readonly kind: "failed"; readonly messageId: string }
  | { readonly kind: "retry" | "finish" };

const threadKey = (ref: ScopedThreadRef) => `${ref.environmentId}:${ref.threadId}`;

export function chatScrollPaneKey(ref: ScopedThreadRef, scope: ChatScrollPaneScope): string {
  return `${scope}:${ref.environmentId}:${ref.threadId}`;
}

const pendingOpens = new Set<string>();
/** Marks a thread opened from another screen (NewChat, SideChat) so it opens at rest with no animation. */
export function recordChatScrollOpen(ref: ScopedThreadRef): void {
  pendingOpens.add(threadKey(ref));
}

/** Consumes a pending "open from another screen" flag once the thread pane mounts. */
export function consumeChatScrollOpen(ref: ScopedThreadRef): boolean {
  const key = threadKey(ref);
  return pendingOpens.delete(key);
}
