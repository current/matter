import { isThreadMoveMessage } from "@t3tools/contracts/orchestratorMcp";
import { resolveUserMessagePresentation } from "@t3tools/client-runtime/user-message";

import {
  isMatterBotCardReceipt,
  isMatterBotCardToolItem,
} from "../bots/matter/cards/matterBotCardEntry";
import type { MessagesTimelineRow } from "./MessagesTimeline.logic";

type RowShape = "activity" | "reply" | "replyWithActions" | "block" | "user";
type NextShape = Exclude<RowShape, "replyWithActions">;

/**
 * Clear space is 28px around a reply (40px above your next message), else 16px (20px), and rows of
 * activity touch. Values leave out what the rows keep clear: 4px in activity, 2px around a reply,
 * 5px under your message, and a reply's 22px of actions, so nothing moves when those mount.
 */
const GAP_CLASS = {
  activity: { activity: "pb-0", reply: "pb-[22px]", block: "pb-[12px]", user: "pb-[16px]" },
  reply: { activity: "pb-[22px]", reply: "pb-[24px]", block: "pb-[26px]", user: "pb-[38px]" },
  replyWithActions: { activity: "pb-0", reply: "pb-[2px]", block: "pb-[4px]", user: "pb-[16px]" },
  block: { activity: "pb-[12px]", reply: "pb-[26px]", block: "pb-[16px]", user: "pb-[20px]" },
  user: { activity: "pb-[7px]", reply: "pb-[9px]", block: "pb-[11px]", user: "pb-[15px]" },
} as const satisfies Record<RowShape, Record<NextShape, string>>;

type EventRow = Extract<MessagesTimelineRow, { kind: "event" }>;

const isOpenRequest = (item: EventRow["projectedItem"]["item"] | undefined) =>
  item !== undefined &&
  item.type.endsWith("_request") &&
  (item.status === "pending" || item.status === "running" || item.status === "waiting");

function rowShape(row: MessagesTimelineRow): NextShape {
  switch (row.kind) {
    case "work": {
      const item = row.groupedEntries[0]?.projectedItem?.item;
      return item?.type === "approval_request" && isOpenRequest(item) ? "block" : "activity";
    }
    case "work-live":
    case "work-toggle":
    case "thinking":
    case "turn-fold":
    case "attempt-fold":
    case "working":
    case "status-line":
    case "worktree-setup":
    case "context-compaction":
      return "activity";
    case "event":
      return row.resourceSummary ||
        isOpenRequest(row.projectedItem.item) ||
        isMatterBotCardToolItem(row.projectedItem.item)
        ? "block"
        : "activity";
    case "message":
      if (row.message.role === "assistant") return "reply";
      return isThreadMoveMessage(row.message) ? "activity" : "user";
    case "sent-message":
      return "reply";
    default:
      return "block";
  }
}

/** A row's shape for the space under it, where a reply's actions and a missing time count. */
function shapeAbove(row: MessagesTimelineRow): RowShape {
  const shape = rowShape(row);
  if (row.kind !== "message" || shape === "activity") return shape;
  if (row.message.role === "assistant") {
    return row.showAssistantMeta || row.message.sideAnswer ? "replyWithActions" : shape;
  }
  // Nothing sits under these messages, so they end on their own edge.
  if (isMatterBotCardReceipt(row.message.id)) return "block";
  const { attribution } = resolveUserMessagePresentation(row.message);
  return attribution === "agent" || attribution === "automation" ? "block" : shape;
}

export function matterTimelineGapClass(
  row: MessagesTimelineRow,
  next: MessagesTimelineRow | undefined,
): string | undefined {
  // Messages you sent one after another keep their own tighter gap.
  if (row.kind === "message" && row.groupedWithNext) return undefined;
  const shape = shapeAbove(row);
  return GAP_CLASS[shape][next ? rowShape(next) : shape === "activity" ? "activity" : "block"];
}

/**
 * A bot chat spaces its bubbles itself and hides steps after the gaps are decided, so only a turn's
 * open steps share the rows' pitch there. Everything else keeps the gap it has without the table.
 */
export function matterBotTimelineGapClass(row: MessagesTimelineRow): string | undefined {
  switch (row.kind) {
    case "work":
    case "work-live":
    case "work-toggle":
    case "thinking":
      break;
    case "event":
      if (row.projectedItem.item.type !== "subagent") return "pb-2";
      break;
    case "context-compaction":
      if (row.active) return undefined;
      break;
    default:
      return undefined;
  }
  return row.gapClass === GAP_CLASS.activity.activity ? row.gapClass : "pb-2";
}
