import type { OrchestrationV2ProjectedTurnItem, RunId } from "@t3tools/contracts";
import type { ThreadFeedEntry } from "@t3tools/client-runtime/work-log/thread-feed";
import { compactDynamicToolOutput, isChatArtifactWrite } from "@t3tools/shared/toolOutput";

// Older projections can identify a write but lack its revision. Open the library in that case.
export function chatArtifactRevision(entry: OrchestrationV2ProjectedTurnItem, threadId: string) {
  const { item } = entry;
  if (
    item.type !== "dynamic_tool" ||
    item.status !== "completed" ||
    !isChatArtifactWrite(item.toolName) ||
    entry.visibility !== "local" ||
    entry.sourceThreadId !== threadId ||
    item.threadId !== threadId
  )
    return undefined;
  const output = compactDynamicToolOutput(item.output, item.toolName);
  if (output?.isError || (output?.artifact && output.artifact.threadId !== threadId))
    return undefined;
  return output?.artifact ?? null;
}

export type ChatRevision = Exclude<ReturnType<typeof chatArtifactRevision>, undefined>;

export function chatArtifactsByRun(feed: readonly ThreadFeedEntry[], threadId: string) {
  const byRun = new Map<RunId, { key: string; revision: ChatRevision }[]>();
  for (const row of feed) {
    if (row.type !== "activity-group" || !row.runId) continue;
    for (const { projectedItem } of row.activities) {
      const revision = chatArtifactRevision(projectedItem, threadId);
      if (revision === undefined) continue;
      const rows = byRun.get(row.runId) ?? [];
      rows.push({ key: projectedItem.item.id, revision });
      byRun.set(row.runId, rows);
    }
  }
  return byRun;
}
