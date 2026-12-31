import type { RunId } from "@t3tools/contracts/baseSchemas";
import {
  isDeliveredProviderTurn,
  type OrchestrationV2ProviderTurn,
  type OrchestrationV2Run,
  type OrchestrationV2RunAttempt,
} from "@t3tools/contracts/orchestrationV2";
import * as DateTime from "effect/DateTime";

import type { ThreadCheckpointSummary } from "../state/threadCheckpoints.ts";
import { turnChanges, turnHasChanges } from "../state/threadRepositories.ts";

export interface MatterTurnTokens {
  /** New text read plus text written. Cache reads repeat the whole chat on every step. */
  readonly total: number;
  readonly input: number;
  readonly output: number;
  readonly cached: number;
}

/** What one finished turn changed and used; each part is null when the turn has none to show. */
export interface MatterTurnSummary {
  readonly changes: {
    readonly files: number;
    readonly additions: number;
    readonly deletions: number;
  } | null;
  readonly tokens: MatterTurnTokens | null;
  readonly durationMs: number | null;
}

type Run = Pick<OrchestrationV2Run, "id" | "status" | "startedAt" | "completedAt">;
type Attempt = Pick<OrchestrationV2RunAttempt, "id" | "runId" | "rootNodeId" | "providerThreadId">;
type Turn = Pick<
  OrchestrationV2ProviderTurn,
  "nodeId" | "providerThreadId" | "runAttemptId" | "turnTokenUsage" | "promptDropped"
>;
type Checkpoint = Pick<ThreadCheckpointSummary, "runId" | "files" | "filesTotal" | "repositories">;

const FINISHED: ReadonlySet<Run["status"]> = new Set([
  "completed",
  "interrupted",
  "failed",
  "cancelled",
]);

/** Tokens by run. A run with any turn whose counts are missing is null, never a low total. */
function tokensByRun(attempts: ReadonlyArray<Attempt>, turns: ReadonlyArray<Turn>) {
  const roots = new Map(attempts.map((attempt) => [attempt.id, attempt]));
  const byRun = new Map<RunId, MatterTurnTokens | null>();
  for (const turn of turns) {
    const root = turn.runAttemptId === null ? undefined : roots.get(turn.runAttemptId);
    if (
      root === undefined ||
      root.rootNodeId !== turn.nodeId ||
      root.providerThreadId !== turn.providerThreadId ||
      !isDeliveredProviderTurn(turn) ||
      turn.turnTokenUsage?.localCommand
    )
      continue;
    const { inputTokens, outputTokens, cachedInputTokens = 0 } = turn.turnTokenUsage ?? {};
    const sum = byRun.get(root.runId);
    if (inputTokens === undefined || outputTokens === undefined || sum === null) {
      byRun.set(root.runId, null);
      continue;
    }
    const input = Math.max(0, inputTokens - cachedInputTokens) + (sum?.input ?? 0);
    const output = outputTokens + (sum?.output ?? 0);
    const cached = cachedInputTokens + (sum?.cached ?? 0);
    byRun.set(root.runId, { total: input + output, input, output, cached });
  }
  return byRun;
}

/** The summary under each finished turn's reply. A turn with nothing to say has no entry. */
export function deriveMatterTurnSummaries(input: {
  readonly runs: ReadonlyArray<Run>;
  readonly attempts: ReadonlyArray<Attempt>;
  readonly providerTurns: ReadonlyArray<Turn>;
  readonly checkpoints: ReadonlyArray<Checkpoint>;
  /** Turns whose own row already says how long they worked. */
  readonly timedRunIds: ReadonlySet<RunId>;
}): ReadonlyMap<RunId, MatterTurnSummary> {
  const tokens = tokensByRun(input.attempts, input.providerTurns);
  const checkpoints = new Map(input.checkpoints.map((entry) => [entry.runId, entry]));
  const summaries = new Map<RunId, MatterTurnSummary>();
  for (const run of input.runs) {
    if (!FINISHED.has(run.status)) continue;
    const checkpoint = checkpoints.get(run.id);
    const totals =
      checkpoint !== undefined && turnHasChanges(checkpoint)
        ? turnChanges(checkpoint).totals
        : null;
    const used = tokens.get(run.id) ?? null;
    const summary: MatterTurnSummary = {
      changes:
        totals === null || totals.count === 0
          ? null
          : { files: totals.count, additions: totals.additions, deletions: totals.deletions },
      tokens: used !== null && used.total > 0 ? used : null,
      durationMs:
        run.startedAt === null || run.completedAt === null || input.timedRunIds.has(run.id)
          ? null
          : Math.max(
              0,
              DateTime.toEpochMillis(run.completedAt) - DateTime.toEpochMillis(run.startedAt),
            ),
    };
    if (summary.changes || summary.tokens || summary.durationMs !== null) {
      summaries.set(run.id, summary);
    }
  }
  return summaries;
}
