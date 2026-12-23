import type { RunId } from "@t3tools/contracts";

import {
  type WorkLogPresentationEntry,
  workEntryDisplayIndicatesToolFailure,
  workEntryToolInput,
} from "../work-log/presentation.ts";

/** How many failed steps of one turn stay in view; the rest are only counted. */
export const SHOWN_FAILED_STEPS = 3;

const TOOL_ITEMS: ReadonlySet<WorkLogPresentationEntry["itemType"]> = new Set([
  "command_execution",
  "file_change",
  "file_search",
  "web_search",
  "dynamic_tool",
]);

/** These answer "no" with exit code 1. */
const QUESTIONS = new Set(["rg", "grep", "egrep", "fgrep", "diff", "cmp", "test", "[", "which"]);
const HARMLESS = new Set(["cd", "echo", "printf", "ls", "cat", "head", "tail", "sort", "uniq"]);

export interface FailedStepSource {
  readonly runId: string | null;
  readonly entry: WorkLogPresentationEntry;
}

export interface FailedSteps {
  /** Every step that failed and was not put right later in its turn. */
  readonly failed: ReadonlySet<WorkLogPresentationEntry>;
  /** The newest of those in each turn, which stay in view while their steps are folded. */
  readonly shown: ReadonlySet<WorkLogPresentationEntry>;
}

const NONE: FailedSteps = { failed: new Set(), shown: new Set() };

export function failedStepExitCode(entry: WorkLogPresentationEntry): number | undefined {
  const item = entry.structuredPayload;
  return item?.type === "command_execution" ? item.exitCode : undefined;
}

/** A search that found nothing, or a comparison that found a difference, did its job. */
function onlyAnsweredNo(entry: WorkLogPresentationEntry): boolean {
  if (failedStepExitCode(entry) !== 1 || !entry.command) return false;
  const programs = entry.command
    .replace(/'[^']*'|"(?:\\.|[^"\\])*"/g, "''")
    .split(/&&|\|\||[;|\n]/)
    .flatMap((part) => part.trim().split(/\s+/)[0] || []);
  return (
    programs.some((program) => QUESTIONS.has(program)) &&
    programs.every((program) => QUESTIONS.has(program) || HARMLESS.has(program))
  );
}

/** What a step set out to do, so a later attempt at the same thing is recognised. */
function stepKey(entry: WorkLogPresentationEntry): string {
  if (entry.itemType === "command_execution") return entry.command?.trim() || entry.id;
  if (entry.itemType === "file_change") return entry.changedFiles?.join("\n") || entry.id;
  const input = workEntryToolInput(entry);
  return `${entry.toolTitle ?? entry.label}\n${input === undefined ? "" : JSON.stringify(input)}`;
}

/**
 * Which failed steps stay visible when their steps are folded. A step that a later identical one
 * put right, one you declined, and a search that found nothing do not count as failed.
 */
export function deriveFailedSteps(steps: ReadonlyArray<FailedStepSource>): FailedSteps {
  const candidate = ({ entry }: FailedStepSource) =>
    TOOL_ITEMS.has(entry.itemType) &&
    entry.toolLifecycleStatus !== "inProgress" &&
    entry.toolLifecycleStatus !== "declined" &&
    entry.toolLifecycleStatus !== "stopped" &&
    workEntryDisplayIndicatesToolFailure(entry) &&
    !onlyAnsweredNo(entry);
  if (!steps.some(candidate)) return NONE;

  const failed = new Set<WorkLogPresentationEntry>();
  const shown = new Set<WorkLogPresentationEntry>();
  const putRight = new Set<string>();
  const shownInRun = new Map<string | null, number>();
  for (const step of [...steps].reverse()) {
    const { runId, entry } = step;
    if (!TOOL_ITEMS.has(entry.itemType)) continue;
    if (!candidate(step)) {
      if (
        entry.toolLifecycleStatus === "completed" &&
        !workEntryDisplayIndicatesToolFailure(entry)
      ) {
        putRight.add(`${runId}\n${entry.itemType}\n${stepKey(entry)}`);
      }
      continue;
    }
    if (putRight.has(`${runId}\n${entry.itemType}\n${stepKey(entry)}`)) continue;
    failed.add(entry);
    const count = shownInRun.get(runId) ?? 0;
    if (count >= SHOWN_FAILED_STEPS) continue;
    shownInRun.set(runId, count + 1);
    shown.add(entry);
  }
  return { failed, shown };
}

const keptSteps = new WeakMap<object, object>();

/** The rows for the failed steps under a folded row, kept so an unchanged one keeps its identity. */
const failedStepRows = new WeakMap<object, { readonly id: string; readonly activities: unknown }>();

export function failedStepsRow<
  Activity extends {
    readonly workEntry: WorkLogPresentationEntry;
    readonly createdAt: string;
    readonly runId: RunId | null;
  },
>(foldId: string, folded: ReadonlyArray<Activity>, shown: FailedSteps["shown"]) {
  if (shown.size === 0) return null;
  const activities = folded.flatMap((activity) => {
    if (!shown.has(activity.workEntry)) return [];
    let kept = keptSteps.get(activity) as (Activity & { readonly failedStep: true }) | undefined;
    if (!kept) {
      kept = { ...activity, failedStep: true };
      keptSteps.set(activity, kept);
    }
    return [kept];
  });
  const first = activities[0];
  if (first === undefined) return null;
  const row = {
    type: "activity-group" as const,
    id: `failed-steps:${foldId}`,
    createdAt: first.createdAt,
    runId: first.runId,
    activities,
  };
  const kept = failedStepRows.get(first) as typeof row | undefined;
  if (
    kept?.id === row.id &&
    kept.activities.length === activities.length &&
    kept.activities.every((activity, index) => activity === activities[index])
  )
    return kept;
  failedStepRows.set(first, row);
  return row;
}
