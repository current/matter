import type { RunId } from "@t3tools/contracts/baseSchemas";

import type { MessagesTimelineRow } from "../chat/MessagesTimeline.logic";

/** The run whose artifact cards a reply's own row draws: where its copy button and time show. */
export function replyArtifactRunId(row: MessagesTimelineRow): RunId | null {
  return row.kind === "assistant-meta" ||
    (row.kind === "message" && row.message.role === "assistant" && row.showAssistantMeta)
    ? (row.message.runId ?? null)
    : null;
}

function rowRunId(row: MessagesTimelineRow): RunId | null {
  switch (row.kind) {
    case "message":
    case "assistant-meta":
      return row.message.runId ?? null;
    case "turn-fold":
    case "attempt-fold":
      return row.runId;
    case "work-toggle":
      return row.runId ?? null;
    case "work":
    case "work-live":
      return row.groupedEntries.at(-1)?.runId ?? null;
    case "event":
      return row.projectedItem.item.runId;
    case "status-line": {
      const last = row.members.at(-1);
      return last ? rowRunId(last) : null;
    }
    default:
      return null;
  }
}

/**
 * Rows that must carry a finished run's artifact cards because the run ended without a reply to
 * put them under (it was stopped, failed, or its last act was the tool call): the run's last row.
 */
export function strayArtifactRows(
  rows: readonly MessagesTimelineRow[],
  runsWithCards: ReadonlySet<string>,
  liveRunId: string | null,
): ReadonlyMap<string, RunId> {
  const lastRow = new Map<RunId, string>();
  if (runsWithCards.size === 0) return new Map();
  const replied = new Set<string>();
  for (const row of rows) {
    const reply = replyArtifactRunId(row);
    if (reply) replied.add(reply);
    const runId = rowRunId(row);
    if (runId && runId !== liveRunId && runsWithCards.has(runId)) lastRow.set(runId, row.id);
  }
  return new Map(
    [...lastRow].flatMap(([runId, rowId]) => (replied.has(runId) ? [] : [[rowId, runId] as const])),
  );
}
