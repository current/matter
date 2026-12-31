import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import {
  deriveMatterAiStatusPhaseFrom,
  type MatterAiStatusRow,
} from "@t3tools/client-runtime/matter/ai-status";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { MatterLiveStatusEntry } from "@t3tools/contracts/matterLiveStatus";
import type {
  OrchestrationV2AppThreadLineage,
  OrchestrationV2TurnItem,
} from "@t3tools/contracts/orchestrationV2";
import * as DateTime from "effect/DateTime";

import {
  deriveLiveActivitySummary,
  resolveLiveActivityPhrase,
  type LiveActivityProjection,
} from "@t3tools/client-runtime/matter/live-activity-summary";
import type { ThreadListStatus } from "@t3tools/client-runtime/state/thread-status";
import type {
  IslandPhase,
  IslandPlanProgress,
  IslandThread,
} from "../../../../matter/island/types";

const MAX_LABEL_LENGTH = 72;

/**
 * Whether a thread is one the user started and lists: forks count, while subagents, delegated
 * tasks, side chats and workflow steps live under their parent.
 */
export function isIslandMainThread(thread: {
  readonly archivedAt: unknown;
  readonly lineage: OrchestrationV2AppThreadLineage;
  readonly delegatedFrom?: unknown;
}): boolean {
  const { lineage } = thread;
  return (
    thread.archivedAt === null &&
    thread.delegatedFrom == null &&
    lineage.sideChat !== true &&
    lineage.workflowStep !== true &&
    lineage.relationshipToParent !== "subagent" &&
    (lineage.parentThreadId === null || lineage.relationshipToParent === "fork")
  );
}

export type IslandShellState = "needs-you" | "running" | "done" | "failed" | "limited" | "idle";

export function islandShellState(
  sidebarStatus: ThreadListStatus,
  latestRunStatus: string | undefined,
): IslandShellState {
  switch (sidebarStatus) {
    case "approval":
    case "action":
    case "input":
    case "request":
      return "needs-you";
    case "preparing":
    case "working":
    case "waiting":
    case "connecting":
    case "reconnecting":
    case "offline":
      return "running";
    case "limited":
      return "limited";
    case "failed":
      return "failed";
    case "ready":
      if (latestRunStatus === "failed") return "failed";
      return latestRunStatus === "completed" ? "done" : "idle";
  }
}

const STATUS_RANK: Record<IslandThread["status"], number> = {
  "needs-you": 0,
  running: 1,
  done: 2,
  failed: 2,
  limited: 2,
  blocked: 2,
};

/** Needs-you first, then running, then finished; newest first within each. */
export function orderIslandThreads<
  T extends { readonly status: IslandThread["status"]; readonly sortAt: number },
>(entries: ReadonlyArray<T>, limit: number): T[] {
  return entries
    .toSorted((a, b) => STATUS_RANK[a.status] - STATUS_RANK[b.status] || b.sortAt - a.sortAt)
    .slice(0, limit);
}

function truncateText(text: string, maxLength: number): string {
  const cleaned = text.replace(/\s+/g, " ").trim();
  if (cleaned.length <= maxLength) return cleaned;
  return `${cleaned.slice(0, maxLength - 1).trimEnd()}…`;
}

function isRunningStatus(status: OrchestrationV2TurnItem["status"]): boolean {
  return status === "running" || status === "pending" || status === "waiting";
}

function toStatusRow(item: OrchestrationV2TurnItem): MatterAiStatusRow {
  switch (item.type) {
    case "assistant_message":
    case "proposed_plan":
      return item.streaming || isRunningStatus(item.status) ? { kind: "streaming-reply" } : null;
    case "reasoning":
      return item.streaming || isRunningStatus(item.status)
        ? { kind: "thinking", delegating: false }
        : null;
    case "compaction":
      return isRunningStatus(item.status) ? { kind: "compacting" } : null;
    case "subagent":
      return isRunningStatus(item.status)
        ? { kind: "tool-group", summaryKind: "agent-tool" }
        : null;
    case "command_execution":
    case "file_change":
    case "file_search":
    case "web_search":
    case "dynamic_tool":
    case "thread_created":
      if (!isRunningStatus(item.status)) return null;
      return {
        kind: "tool",
        entry: {
          id: item.id,
          createdAt: DateTime.formatIso(item.startedAt ?? item.updatedAt),
          label: item.title ?? "",
          tone: "tool",
          itemType: item.type,
          ...(item.title ? { toolTitle: item.title } : {}),
          structuredPayload: item,
        },
      };
    default:
      return null;
  }
}

function summarizePlan(item: OrchestrationV2TurnItem): IslandPlanProgress | null {
  if (item.type !== "todo_list" || item.steps.length === 0) return null;
  let completed = 0;
  let currentStep: string | null = null;
  for (const step of item.steps) {
    if (step.status === "completed") completed += 1;
    else if (currentStep === null && step.status === "running") currentStep = step.text;
  }
  return {
    completed,
    total: item.steps.length,
    currentStep: currentStep === null ? null : truncateText(currentStep, MAX_LABEL_LENGTH),
  };
}

export interface IslandThreadActivityInput {
  readonly title?: string;
  readonly awaitingUser: boolean;
  readonly preparingWorktree: boolean;
  readonly narratedStatus?: { readonly runId: string; readonly phrase: string } | null;
}

export interface IslandThreadActivity {
  readonly phase: IslandPhase;
  readonly detail: string | null;
  readonly plan: IslandPlanProgress | null;
}

const activityCache = new WeakMap<
  LiveActivityProjection,
  { readonly input: IslandThreadActivityInput; readonly activity: IslandThreadActivity }
>();

/** Looks up a thread's Tier 2 narrated status using the canonical `scopedThreadKey(ref)`. */
export function lookupIslandLiveStatus(
  entries: ReadonlyMap<string, MatterLiveStatusEntry>,
  ref: ScopedThreadRef,
): MatterLiveStatusEntry | null {
  return entries.get(scopedThreadKey(ref)) ?? null;
}

/** The live phase, what it is about and the newest plan's progress, read from the current run. */
export function deriveIslandThreadActivity(
  projection: LiveActivityProjection | null,
  input: IslandThreadActivityInput,
): IslandThreadActivity {
  if (projection === null) {
    return {
      phase: deriveMatterAiStatusPhaseFrom([], () => null, { ...input, compacting: false }),
      detail: null,
      plan: null,
    };
  }
  // The host re-renders on every streamed token; threads that did not change reuse their result.
  const cached = activityCache.get(projection);
  if (
    cached &&
    cached.input.title === input.title &&
    cached.input.awaitingUser === input.awaitingUser &&
    cached.input.preparingWorktree === input.preparingWorktree &&
    cached.input.narratedStatus?.runId === input.narratedStatus?.runId &&
    cached.input.narratedStatus?.phrase === input.narratedStatus?.phrase
  ) {
    return cached.activity;
  }

  const runId = projection.runs.at(-1)?.id ?? null;
  const items = projection.visibleTurnItems;
  let row: MatterAiStatusRow = null;
  let plan: IslandPlanProgress | null = null;
  let inCurrentRun = true;
  for (let index = items.length - 1; index >= 0; index -= 1) {
    const item = items[index]!.item;
    if (inCurrentRun && runId !== null && item.runId !== null && item.runId !== runId) {
      inCurrentRun = false;
    }
    if (inCurrentRun && row === null) {
      row = toStatusRow(item);
    }
    // Plans outlive the run that wrote them, so the newest one from any run counts.
    if (plan === null) plan = summarizePlan(item);
    if (plan !== null && (row !== null || !inCurrentRun)) break;
  }

  const phase = deriveMatterAiStatusPhaseFrom(row === null ? [] : [row], (r) => r, {
    ...input,
    compacting: false,
  });
  const tier1 =
    phase === "input" || phase === "setup" || phase === "compacting"
      ? null
      : deriveLiveActivitySummary(projection, input.title);
  const tier2Phrase =
    input.narratedStatus && runId !== null && input.narratedStatus.runId === runId
      ? input.narratedStatus.phrase
      : null;
  const activity: IslandThreadActivity = {
    phase,
    detail:
      phase === "input" || phase === "setup" || phase === "compacting"
        ? null
        : resolveLiveActivityPhrase(tier1, tier2Phrase, input.title),
    plan,
  };
  activityCache.set(projection, { input, activity });
  return activity;
}
