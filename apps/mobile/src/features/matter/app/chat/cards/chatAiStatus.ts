import {
  deriveMatterAiStatusPhaseFrom,
  matterAiStatusToolPhase,
  type MatterAiStatusPhase,
  type MatterAiStatusRow,
} from "@t3tools/client-runtime/matter/ai-status";
import type { WorkLogPresentationEntry } from "@t3tools/client-runtime/work-log/presentation";
import { extractToolActivityPresentation } from "@t3tools/client-runtime/work-log/tool-presentation";
import type {
  OrchestrationV2ProjectedTurnItem,
  OrchestrationV2RuntimeRequest,
  OrchestrationV2TurnItem,
} from "@t3tools/contracts/orchestrationV2";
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

/** The phase a step of any status belongs to, as a finished run's activity line counts it. */
export function chatItemPhase(item: OrchestrationV2TurnItem): MatterAiStatusPhase | null {
  if (item.type === "reasoning") return "thinking";
  if (item.type === "subagent" || item.type === "thread_created") return "delegating";
  return TOOL_TYPES.has(item.type) ? matterAiStatusToolPhase(toolEntry(item)) : null;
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
 * The step whose words the line carries into the gap after it (`deriveLiveActivityPhrase` keeps the
 * last three items'), so its glyph stays with them; null once the agent thinks aloud.
 */
export function chatCarriedPhase(
  entries: ReadonlyArray<OrchestrationV2ProjectedTurnItem>,
): MatterAiStatusPhase | null {
  for (const { item } of entries.slice(-3).reverse()) {
    if (item.type === "reasoning" && item.text.trim() === "") continue;
    return item.type === "reasoning" ? null : chatItemPhase(item);
  }
  return null;
}

/**
 * Whether the status shows a phase change at once instead of after the phase hold: a request
 * arriving needs the reader now, leaving one means they just answered it, and Thinking over a
 * reply already streaming would contradict the text on screen.
 */
export function chatAiStatusChangesAtOnce(from: MatterAiStatusPhase, to: MatterAiStatusPhase) {
  return from === "input" || to === "input" || (from === "thinking" && to === "writing");
}

const USER_WAITS: ReadonlySet<string> = new Set(["user_input_request", "approval_request"]);

/** A question or approval, which waits on the reader for as long as it is open. */
export function isUserWaitItem(item: OrchestrationV2TurnItem): boolean {
  return USER_WAITS.has(item.type);
}

/** A request's open span in epoch ms; `endMs` is null while it still waits. */
export interface ChatUserWaitSpan {
  readonly startMs: number;
  readonly endMs: number | null;
}

/**
 * The spans the thread's runtime requests waited on the user, the same kinds the cards answer
 * (auth refreshes and dynamic tool calls never reach the reader). A request closed without a
 * resolution time leaves no span.
 */
export function chatRequestWaitSpans(
  requests: ReadonlyArray<
    Pick<OrchestrationV2RuntimeRequest, "kind" | "status" | "createdAt" | "resolvedAt">
  >,
): ReadonlyArray<ChatUserWaitSpan> {
  const spans: ChatUserWaitSpan[] = [];
  for (const request of requests) {
    if (request.kind === "auth_refresh" || request.kind === "dynamic_tool_call") continue;
    if (request.status !== "pending" && request.resolvedAt === null) continue;
    spans.push({
      startMs: DateTime.toEpochMillis(request.createdAt),
      endMs:
        request.status === "pending" || request.resolvedAt === null
          ? null
          : DateTime.toEpochMillis(request.resolvedAt),
    });
  }
  return spans;
}

/**
 * How much of the time from `sinceMs` to `nowMs` the turn spent waiting on the user (a question
 * or approval open), overlaps counted once: the status line's time is the agent's, so an answer
 * doesn't jump it by however long the reader took. `requests` covers the waits shown as cards
 * over the composer, which have no turn item in the timeline.
 */
export function chatUserWaitMs(
  entries: ReadonlyArray<OrchestrationV2ProjectedTurnItem>,
  sinceMs: number,
  nowMs: number,
  requests: ReadonlyArray<ChatUserWaitSpan> = [],
): number {
  const spans: Array<readonly [number, number]> = [];
  const add = (startMs: number, endMs: number | null) => {
    const from = Math.max(sinceMs, startMs);
    const to = Math.min(nowMs, endMs ?? nowMs);
    if (to > from) spans.push([from, to]);
  };
  for (const { item } of entries) {
    if (!isUserWaitItem(item) || item.startedAt === null) continue;
    const ended = item.completedAt ?? (LIVE.has(item.status) ? null : item.updatedAt);
    add(
      DateTime.toEpochMillis(item.startedAt),
      ended === null ? null : DateTime.toEpochMillis(ended),
    );
  }
  for (const request of requests) add(request.startMs, request.endMs);
  spans.sort((a, b) => a[0] - b[0]);
  let waited = 0;
  let reached = Number.NEGATIVE_INFINITY;
  for (const [from, to] of spans) {
    const start = Math.max(from, reached);
    if (to > start) waited += to - start;
    reached = Math.max(reached, to);
  }
  return waited;
}
