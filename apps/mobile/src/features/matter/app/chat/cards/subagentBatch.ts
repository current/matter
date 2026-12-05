import type { OrchestrationV2ProjectedTurnItem } from "@t3tools/contracts";

export type SubagentItem = Extract<OrchestrationV2ProjectedTurnItem["item"], { type: "subagent" }>;

/**
 * The statuses of the run of subagents `itemId` starts, when it starts one of two or more;
 * otherwise null, so only the first row of a parallel batch carries the summary.
 */
export function subagentBatch(
  entries: ReadonlyArray<OrchestrationV2ProjectedTurnItem>,
  itemId: string,
): ReadonlyArray<SubagentItem["status"]> | null {
  const index = entries.findIndex((entry) => entry.item.id === itemId);
  if (index < 0) return null;
  if (index > 0 && entries[index - 1]!.item.type === "subagent") return null;
  const statuses: SubagentItem["status"][] = [];
  for (let at = index; at < entries.length && entries[at]!.item.type === "subagent"; at += 1) {
    statuses.push(entries[at]!.item.status);
  }
  return statuses.length >= 2 ? statuses : null;
}
