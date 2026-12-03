import {
  deriveMatterAiStatusPhaseFrom,
  type MatterAiStatusPhase,
  type MatterAiStatusRow,
} from "@t3tools/client-runtime/matter/ai-status";
import type { WorkLogPresentationEntry } from "@t3tools/client-runtime/work-log/presentation";
import { extractToolActivityPresentation } from "@t3tools/client-runtime/work-log/tool-presentation";
import type { OrchestrationV2ProjectedTurnItem, OrchestrationV2TurnItem } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";

const LIVE: ReadonlySet<string> = new Set(["pending", "running", "waiting"]);
const TOOL_TYPES: ReadonlySet<string> = new Set([
  "command_execution",
  "file_change",
  "file_search",
  "web_search",
  "dynamic_tool",
]);

/** What the AI status needs of a running tool: its type and payload, as the work log reads it. */
function toolEntry(item: OrchestrationV2TurnItem): WorkLogPresentationEntry {
  const title = item.title?.trim() || "";
  return {
    ...extractToolActivityPresentation(item),
    id: item.id,
    createdAt: DateTime.formatIso(item.startedAt ?? item.updatedAt),
    label: title,
    tone: "tool",
    itemType: item.type,
    toolLifecycleStatus: "inProgress",
    structuredPayload: item,
    ...(item.type === "command_execution" ? { command: item.input, rawCommand: item.input } : {}),
    ...(item.type === "dynamic_tool"
      ? {
          toolTitle: title || item.toolName || undefined,
          toolData: { input: item.input, output: item.output },
        }
      : { toolData: item }),
  };
}

type StatusInput = OrchestrationV2ProjectedTurnItem | "working";

function toStatusRow(entry: StatusInput): MatterAiStatusRow {
  if (entry === "working") return { kind: "working", compacting: false };
  const item = entry.item;
  if (item.type === "assistant_message") return item.streaming ? { kind: "streaming-reply" } : null;
  if (!LIVE.has(item.status)) return null;
  if (item.type === "reasoning") return { kind: "thinking", delegating: false };
  if (item.type === "compaction") return { kind: "compacting" };
  if (item.type === "subagent" || item.type === "thread_created") {
    return { kind: "tool-group", summaryKind: "agent-tool" };
  }
  return TOOL_TYPES.has(item.type) ? { kind: "tool", entry: toolEntry(item) } : null;
}

/**
 * The live turn's phase, read from the items since the last message the user sent: the newest
 * running step, a streaming reply, or Thinking when nothing runs. A waiting request wins.
 */
export function chatAiStatusPhase(
  entries: ReadonlyArray<OrchestrationV2ProjectedTurnItem>,
  activity: { readonly awaitingUser: boolean },
): MatterAiStatusPhase {
  const lastUser = entries.findLastIndex((entry) => entry.item.type === "user_message");
  const turn: ReadonlyArray<StatusInput> = ["working", ...entries.slice(lastUser + 1)];
  return deriveMatterAiStatusPhaseFrom(turn, toStatusRow, {
    awaitingUser: activity.awaitingUser,
    compacting: false,
    preparingWorktree: false,
  });
}
