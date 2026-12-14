import {
  buildMatterThreadItem,
  type MatterProjectRef,
  type MatterThreadItem,
} from "@t3tools/client-runtime/matter/timeline-feed";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { matterBotMainThreadId, type ProviderDriverKind } from "@t3tools/contracts";

import {
  hasUnseenCompletion,
  resolveThreadListRowStatus,
} from "@t3tools/client-runtime/state/thread-status";

export {
  workingDescendantSince,
  workingNativeSubagentKeys,
  withDescendantWork,
  withNativeSubagentWork,
} from "@t3tools/client-runtime/matter/timeline-feed";
export type {
  MatterNeedsKind,
  MatterProjectRef,
  MatterPullRequestBadge,
  MatterPullRequestState,
  MatterThreadAttention,
  MatterThreadItem,
} from "@t3tools/client-runtime/matter/timeline-feed";

export function toMatterThreadItem(
  thread: EnvironmentThreadShell,
  project: MatterProjectRef | null,
  nowIso: string,
  driver: ProviderDriverKind | null = null,
): MatterThreadItem {
  return buildMatterThreadItem(thread, project, nowIso, {
    status: resolveThreadListRowStatus(thread),
    unread: hasUnseenCompletion(thread),
    driver,
  });
}

/** Where a bot's conversation opens on its page: a topic as itself, Main and room deliveries on Main. */
export function matterBotChat(item: MatterThreadItem) {
  if (item.botId == null) return null;
  const topic = item.ref.threadId.startsWith("matter-topic-") ? item.ref.threadId : null;
  const threadId = topic ?? matterBotMainThreadId(item.botId);
  return {
    botId: item.botId,
    topic,
    key: scopedThreadKey(scopeThreadRef(item.ref.environmentId, threadId)),
  };
}
