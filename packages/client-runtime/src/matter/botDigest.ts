import { MATTER_ROOM_THREAD_PREFIX } from "@t3tools/contracts/matterBotRooms";
import { matterBotMainThreadId } from "@t3tools/contracts/matterNativeBots";
import { matterBotFamilyBotId } from "@t3tools/contracts/orchestrationV2";

import type { EnvironmentThreadShell } from "../state/shell.ts";
import { hasUnseenCompletion } from "../state/threadStatus.ts";
import { botPinKey } from "./botPins.ts";

export interface BotDigest {
  /** The topic it talked in last; null for Main or none. */
  readonly topic: string | null;
  readonly at: string | null;
  /** A reply waits unread in Main or a topic. */
  readonly unread: boolean;
}

export const NO_BOT_DIGEST: BotDigest = { topic: null, at: null, unread: false };

/** Each bot's Main and topics by `botPinKey`: which it talked in last, and whether a reply waits unread. */
export function botDigests(
  shells: Iterable<EnvironmentThreadShell>,
): ReadonlyMap<string, BotDigest> {
  const digests = new Map<string, BotDigest & { readonly at: string }>();
  for (const shell of shells) {
    const botId = matterBotFamilyBotId(shell);
    if (botId === null) continue;
    const main = matterBotMainThreadId(botId);
    // Main and its topics: top-level and rooted at Main, never room deliveries or side work.
    const { lineage } = shell;
    if (shell.id !== main && (lineage.rootThreadId !== main || lineage.parentThreadId !== null))
      continue;
    if (shell.id.startsWith(MATTER_ROOM_THREAD_PREFIX) || shell.archivedAt || shell.deletedAt)
      continue;
    const key = botPinKey(shell.environmentId, botId);
    const previous = digests.get(key);
    const unread = (previous?.unread ?? false) || hasUnseenCompletion(shell);
    digests.set(
      key,
      previous && previous.at >= shell.updatedAt
        ? { ...previous, unread }
        : { topic: shell.id === main ? null : shell.title, at: shell.updatedAt, unread },
    );
  }
  return digests;
}
