import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { matterBotFamilyBotId } from "@t3tools/contracts/orchestrationV2";
import { linkOptions } from "@tanstack/react-router";

/**
 * The palette's thread rows that are a bot's conversations, by row value, each with the bot page
 * that opens it. The bot has its own "Message" row, so these show only as message matches.
 */
export function matterBotPaletteChats(threads: ReadonlyArray<EnvironmentThreadShell>) {
  const chats = new Map<string, ReturnType<typeof botChatLink>>();
  for (const thread of threads) {
    const botId = matterBotFamilyBotId(thread);
    if (botId !== null)
      chats.set(`thread:${thread.environmentId}:${thread.id}`, botChatLink(thread, botId));
  }
  return chats;
}

function botChatLink(thread: EnvironmentThreadShell, botId: string) {
  return linkOptions({
    to: "/bots/matter/$botId",
    params: { botId },
    search: {
      environmentId: thread.environmentId,
      ...(thread.id.startsWith("matter-topic-") ? { topic: thread.id } : {}),
    },
  });
}
