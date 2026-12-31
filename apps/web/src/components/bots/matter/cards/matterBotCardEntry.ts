import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { parseMatterBotCardReceiptId } from "@t3tools/contracts/matterBotCards";
import type { OrchestrationV2TurnItem } from "@t3tools/contracts/orchestrationV2";
import { matterCardFromToolItem } from "@t3tools/shared/matterBotCardOutput";

/** The card a finished card tool placed; the timeline draws it on its own row, as the card. */
export function matterBotCardOfItem(item: OrchestrationV2TurnItem) {
  return item.type === "dynamic_tool" && item.status === "completed"
    ? matterCardFromToolItem(item)
    : undefined;
}

export const isMatterBotCardToolItem = (item: OrchestrationV2TurnItem) =>
  matterBotCardOfItem(item) !== undefined;

/** The message telling a bot what the user did on its card, drawn as a receipt line. */
export const isMatterBotCardReceipt = (messageId: string) =>
  parseMatterBotCardReceiptId(messageId) !== null;

const BOT_THREAD_PREFIX = "matter-bot-";

/** The bot whose chat this is: every chat of a bot is rooted at its main thread. */
export function matterBotIdOfChat(
  thread: ScopedThreadRef | null,
  rootThreadId: string | null | undefined,
): string | null {
  const root = rootThreadId ?? thread?.threadId;
  return root?.startsWith(BOT_THREAD_PREFIX) ? root.slice(BOT_THREAD_PREFIX.length) : null;
}
