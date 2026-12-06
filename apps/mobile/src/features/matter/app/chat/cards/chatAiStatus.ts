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

/** What the AI status and step glyphs need of a tool: its type and payload, as the work log reads it. */
export function toolEntry(item: OrchestrationV2TurnItem): WorkLogPresentationEntry {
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
 * How long a reply that just finished still reads as Writing. The turn ends a beat after its last
 * reply does, and Thinking in that gap flashed a phase that never happened.
 */
export const CHAT_REPLY_SETTLE_MS = 2500;

/**
 * The live turn's phase, read from the items since the last message the user sent: the newest
 * running step, a streaming reply (or one that just finished and nothing came after), or
 * Thinking when nothing runs. A waiting request wins.
 */
export function chatAiStatusPhase(
  entries: ReadonlyArray<OrchestrationV2ProjectedTurnItem>,
  activity: { readonly awaitingUser: boolean; readonly nowMs: number },
): MatterAiStatusPhase {
  const lastUser = entries.findLastIndex((entry) => entry.item.type === "user_message");
  const last = entries.length - 1 > lastUser ? entries.at(-1)?.item : undefined;
  if (
    !activity.awaitingUser &&
    last?.type === "assistant_message" &&
    !last.streaming &&
    activity.nowMs - DateTime.toEpochMillis(last.completedAt ?? last.updatedAt) <
      CHAT_REPLY_SETTLE_MS
  ) {
    return "writing";
  }
  const turn: ReadonlyArray<StatusInput> = ["working", ...entries.slice(lastUser + 1)];
  return deriveMatterAiStatusPhaseFrom(turn, toStatusRow, {
    awaitingUser: activity.awaitingUser,
    compacting: false,
    preparingWorktree: false,
  });
}

/**
 * Whether the status shows a phase change at once instead of after the phase hold: a request
 * arriving needs the reader now, leaving one means they just answered it, and Thinking over a
 * reply already streaming would contradict the text on screen.
 */
export function chatAiStatusChangesAtOnce(from: MatterAiStatusPhase, to: MatterAiStatusPhase) {
  return from === "input" || to === "input" || (from === "thinking" && to === "writing");
}
