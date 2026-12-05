import {
  buildMatterThreadItem,
  type MatterProjectRef,
  type MatterThreadItem,
} from "@t3tools/client-runtime/matter/timeline-feed";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { ProviderDriverKind } from "@t3tools/contracts";

import { hasUnseenCompletion, resolveSidebarRowStatus } from "../../Sidebar.logic";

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
    status: resolveSidebarRowStatus(thread),
    unread: hasUnseenCompletion(thread),
    driver,
  });
}
