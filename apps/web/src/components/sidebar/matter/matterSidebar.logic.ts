import {
  buildMatterThreadItem,
  type MatterProjectRef,
  type MatterThreadItem,
} from "@t3tools/client-runtime/matter/timeline-feed";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { ProviderDriverKind } from "@t3tools/contracts";

import {
  hasUnseenCompletion,
  resolveThreadListRowStatus,
} from "@t3tools/client-runtime/state/thread-status";

export {
  workingDescendantSince,
  workingNativeSubagentKeys,
  withDescendantWork,
  withNativeSubagentWork,
  withOrchestratorAsks,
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
  options?: {
    readonly preparingWorktree?: boolean;
    readonly launching?: boolean;
  },
): MatterThreadItem {
  return buildMatterThreadItem(thread, project, nowIso, {
    status: resolveThreadListRowStatus(thread),
    unread: hasUnseenCompletion(thread),
    driver,
    ...(options?.preparingWorktree === undefined
      ? {}
      : { preparingWorktree: options.preparingWorktree }),
    ...(options?.launching === true ? { launching: true } : {}),
  });
}
