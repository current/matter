import { parseScopedThreadKey } from "@t3tools/client-runtime/environment";
import type { MatterCloudRun } from "@t3tools/client-runtime/matter/cloud-runs";
import { timelineRaisesHand } from "@t3tools/client-runtime/matter/timeline-feed";

import type { MatterChildItem } from "./matterFinalSidebar.logic";
import type { MatterThreadItem } from "./matterSidebar.logic";

export type { MatterTimelineSort } from "@t3tools/client-runtime/matter/timeline-feed";

/** The Timeline's Needs you rows. Bots' waits count once, through their Crew row. */
export function needsYouRows(
  items: ReadonlyArray<MatterThreadItem>,
  needsChildParents: ReadonlySet<string>,
): MatterThreadItem[] {
  return items.filter((item) => item.botId == null && timelineRaisesHand(item, needsChildParents));
}

/** A subagent or delegated task that is still working or waiting on you. */
export function isActiveSubagent(child: MatterThreadItem): boolean {
  return child.attention === "running" || child.attention === "needs";
}

/**
 * Each row's active subagents, those waiting on you first, then the longest running. Finished
 * ones never appear, and nothing does while the setting is off.
 */
export function activeSubagentsByParent(
  children: ReadonlyArray<MatterChildItem>,
  enabled: boolean,
): ReadonlyMap<string, ReadonlyArray<MatterChildItem>> {
  const index = new Map<string, MatterChildItem[]>();
  if (!enabled) return index;
  for (const child of children) {
    if (child.ancestorKey === child.key || !isActiveSubagent(child)) continue;
    const bucket = index.get(child.ancestorKey) ?? [];
    bucket.push(child);
    index.set(child.ancestorKey, bucket);
  }
  for (const [key, bucket] of index) {
    index.set(
      key,
      bucket.toSorted(
        (left, right) =>
          Number(right.attention === "needs") - Number(left.attention === "needs") ||
          Date.parse(left.runningSince ?? left.activityAt) -
            Date.parse(right.runningSince ?? right.activityAt),
      ),
    );
  }
  return index;
}

/**
 * How many of each thread's own subagents, delegated tasks and cloud runs work or wait on you, for
 * the row's count while they aren't nested under it: the same set its Whisper Pill lists, so a
 * grandchild counts for its own parent, not every ancestor.
 */
export function activeSubagentCounts(
  children: ReadonlyArray<MatterChildItem>,
  cloudRuns: ReadonlyMap<string, ReadonlyArray<Pick<MatterCloudRun, "sourceThreadId">>>,
): ReadonlyMap<string, number> {
  const counts = new Map<string, number>();
  for (const child of children) {
    if (child.parentKey === null || !isActiveSubagent(child)) continue;
    counts.set(child.parentKey, (counts.get(child.parentKey) ?? 0) + 1);
  }
  for (const [key, runs] of cloudRuns) {
    const threadId = parseScopedThreadKey(key)?.threadId;
    const own = runs.filter((run) => run.sourceThreadId === threadId).length;
    if (own > 0) counts.set(key, (counts.get(key) ?? 0) + own);
  }
  return counts;
}

/** Where the thread's files live: none when detached from a project, its own worktree, or the project's checkout. */
export function workspaceKind(item: MatterThreadItem): "none" | "worktree" | "local" {
  if (item.projectName === null) return "none";
  return item.worktreePath !== null || item.preparingWorktree === true ? "worktree" : "local";
}

export type MatterUsageMeterTone = "normal" | "warn" | "critical";

/** Severity bucket for a usage meter's used percentage. */
export function usageMeterTone(usedPercent: number): MatterUsageMeterTone {
  if (usedPercent >= 95) return "critical";
  if (usedPercent >= 75) return "warn";
  return "normal";
}

/** The footer's compact window names: "5h", "wk", "mo". */
export function compactWindowLabel(label: string): string {
  if (label === "week") return "wk";
  if (label === "month") return "mo";
  return label;
}
