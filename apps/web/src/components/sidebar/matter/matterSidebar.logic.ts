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

function byActivityDesc(left: MatterThreadItem, right: MatterThreadItem): number {
  return Date.parse(right.activityAt) - Date.parse(left.activityAt);
}

/** Searches titles and project names; every whitespace-separated term must match. */
export function filterThreadsByQuery(
  items: ReadonlyArray<MatterThreadItem>,
  query: string,
): ReadonlyArray<MatterThreadItem> {
  const terms = query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  if (terms.length === 0) return items;
  return items
    .filter((item) => {
      const haystack = `${item.title} ${item.projectName ?? ""}`.toLocaleLowerCase();
      return terms.every((term) => haystack.includes(term));
    })
    .toSorted(byActivityDesc);
}
