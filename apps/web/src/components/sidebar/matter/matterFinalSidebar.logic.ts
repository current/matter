import { toServerClock } from "@t3tools/client-runtime/clock";
import { SHORT_PROVIDER_NAME } from "../../matterProviderNames";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { primaryUsageMeterWindows } from "@t3tools/client-runtime/matter/limit-band";
import { compactAge, type MatterListFilter } from "@t3tools/client-runtime/matter/timeline-feed";
import { resolveListedAncestorThreadRef } from "@t3tools/client-runtime/state/threads";
import { remainingPercent } from "@t3tools/shared/usageLimits";
import { claudeCloudAccountInstanceId } from "@t3tools/contracts/matterClaudeCloudInstances";
import type { ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import type { ServerProviderUsageWindow } from "@t3tools/contracts/providerUsageLimits";
import type { ServerProvider } from "@t3tools/contracts/server";

import type { MatterThreadItem } from "./matterSidebar.logic";

export { compactAge, type MatterListFilter };

function byActivityDesc(left: MatterThreadItem, right: MatterThreadItem): number {
  return Date.parse(right.activityAt) - Date.parse(left.activityAt);
}

const CHILD_RANK: Record<MatterThreadItem["attention"], number> = {
  needs: 0,
  running: 1,
  review: 2,
  idle: 2,
};

/** A subagent or delegated task with the key of the rail row it nests under. */
export interface MatterChildItem extends MatterThreadItem {
  /** The nearest listed ancestor, so a subagent's own subagents nest under the same row. */
  readonly ancestorKey: string;
}

/** Points each child at its nearest listed ancestor, skipping subagents-of-subagents. */
export function attachListedAncestors(
  children: ReadonlyArray<MatterThreadItem>,
  threads: Parameters<typeof resolveListedAncestorThreadRef>[1],
): ReadonlyArray<MatterChildItem> {
  return children.map((child) => ({
    ...child,
    ancestorKey: scopedThreadKey(resolveListedAncestorThreadRef(child.ref, threads)),
  }));
}

/** Each row's subagents and delegated tasks: blocked and running first, then newest. */
export function indexChildrenByParent(
  children: ReadonlyArray<MatterChildItem>,
): ReadonlyMap<string, ReadonlyArray<MatterChildItem>> {
  const index = new Map<string, MatterChildItem[]>();
  for (const child of children) {
    if (child.ancestorKey === child.key) continue;
    const bucket = index.get(child.ancestorKey) ?? [];
    bucket.push(child);
    index.set(child.ancestorKey, bucket);
  }
  for (const [key, bucket] of index) {
    index.set(
      key,
      bucket.toSorted(
        (left, right) =>
          CHILD_RANK[left.attention] - CHILD_RANK[right.attention] || byActivityDesc(left, right),
      ),
    );
  }
  return index;
}

/** Rows with at least one child that needs you. */
export function parentsWithNeedsChild(
  childrenByParent: ReadonlyMap<string, ReadonlyArray<MatterThreadItem>>,
): ReadonlySet<string> {
  const keys = new Set<string>();
  for (const [key, bucket] of childrenByParent) {
    if (bucket.some((child) => child.attention === "needs")) keys.add(key);
  }
  return keys;
}

export type MatterStatusTone = "running" | "needs" | "done" | "failed" | "muted";

export interface MatterRowStatus {
  readonly tone: MatterStatusTone;
  /** A compact age, or null when the label is a word ("Done", "Needs you"). */
  readonly age: string | null;
}

/** What a subagent row says on its right: live elapsed time, a raised hand, or done. */
export function subagentStatus(child: MatterThreadItem, nowMs: number): MatterRowStatus {
  if (child.attention === "needs") return { tone: "needs", age: null };
  if (child.attention === "running") {
    const since = child.runningSince ?? child.activityAt;
    return {
      tone: "running",
      age: compactAge(since, toServerClock(child.ref.environmentId, nowMs)),
    };
  }
  if (child.failed) return { tone: "failed", age: null };
  return { tone: "done", age: null };
}

/** "5h", "week", "month", or the provider's own label for anything else. */
export function shortWindowLabel(window: ServerProviderUsageWindow): string {
  switch (window.kind) {
    case "session": {
      const minutes = window.windowDurationMins;
      if (minutes !== undefined && minutes > 0 && minutes % 60 === 0) return `${minutes / 60}h`;
      return window.label;
    }
    case "weekly":
      return "week";
    case "monthly":
      return "month";
    default:
      return window.label;
  }
}

export interface MatterUsageMeter {
  readonly key: string;
  readonly instanceId: string;
  readonly driver: ProviderDriverKind;
  readonly providerName: string;
  readonly accountName: string;
  readonly windowLabel: string;
  readonly usedPercent: number;
  readonly remainingPercent: number;
  readonly resetsAt: string | null;
}

function mostConstrainingWindow(
  driver: ProviderDriverKind,
  windows: ReadonlyArray<ServerProviderUsageWindow>,
): ServerProviderUsageWindow | null {
  const pool = primaryUsageMeterWindows(driver, windows);
  let best: ServerProviderUsageWindow | null = null;
  for (const window of pool)
    if (best === null || window.usedPercent > best.usedPercent) best = window;
  return best;
}

/**
 * Footer A's two meters: each provider's most constrained limit window, one account per
 * provider (its most used), the two tightest providers first.
 */
export function pickUsageMeters(
  providers: ReadonlyArray<ServerProvider>,
  limit = 2,
  hiddenDrivers: ReadonlyArray<string> = [],
): ReadonlyArray<MatterUsageMeter> {
  const byDriver = new Map<string, MatterUsageMeter>();
  for (const provider of providers) {
    const limits = provider.usageLimits;
    if (!provider.enabled || limits === undefined || limits.unavailable !== undefined) continue;
    // A cloud instance spends its account's limits, which that account already shows.
    if (claudeCloudAccountInstanceId(provider.instanceId) !== undefined) continue;
    if (hiddenDrivers.includes(provider.driver)) continue;
    const window = mostConstrainingWindow(provider.driver, limits.windows);
    if (window === null) continue;
    const meter: MatterUsageMeter = {
      key: `${provider.instanceId}:${window.id}`,
      instanceId: provider.instanceId,
      driver: provider.driver,
      providerName: SHORT_PROVIDER_NAME[provider.driver] ?? provider.displayName ?? provider.driver,
      accountName: provider.displayName ?? provider.instanceId,
      windowLabel: shortWindowLabel(window),
      usedPercent: Math.round(Math.max(0, Math.min(100, window.usedPercent))),
      remainingPercent: remainingPercent(window),
      resetsAt: window.resetsAt ?? null,
    };
    const current = byDriver.get(provider.driver);
    if (current === undefined || meter.usedPercent > current.usedPercent) {
      byDriver.set(provider.driver, meter);
    }
  }
  return [...byDriver.values()]
    .toSorted((left, right) => right.usedPercent - left.usedPercent)
    .slice(0, limit);
}

/** "2h 14m" until a reset, or a weekday and time once it is a day or more away. */
export function formatResetLabel(resetsAt: string | null, nowMs: number): string | null {
  if (resetsAt === null) return null;
  const at = Date.parse(resetsAt);
  if (!Number.isFinite(at)) return null;
  const minutes = Math.round((at - nowMs) / 60_000);
  if (minutes <= 0) return null;
  if (minutes < 60) return `${minutes}m`;
  if (minutes < 24 * 60) {
    const rest = minutes % 60;
    return rest === 0 ? `${Math.floor(minutes / 60)}h` : `${Math.floor(minutes / 60)}h ${rest}m`;
  }
  return null;
}
