import { isThreadMoveMessage } from "@t3tools/contracts";
import { resolveUserMessagePresentation } from "@t3tools/client-runtime/user-message";

import {
  isMatterBotCardReceipt,
  isMatterBotCardToolItem,
} from "../bots/matter/cards/matterBotCardEntry";
import type { MessagesTimelineRow } from "./MessagesTimeline.logic";

type RowShape = "activity" | "reply" | "block" | "user";

/**
 * The space under a row, by its shape and the next row's. An activity row is a 20px line in 28px,
 * so rows that touch read 8px apart. Everything else has 16px clear on both sides, 20px above a
 * user message: each value is that less what the two rows already keep clear (4px in an activity
 * row, 2px around a reply, 5px under a user message's time).
 */
const GAP_CLASS = {
  activity: { activity: "pb-0", reply: "pb-[10px]", block: "pb-[12px]", user: "pb-[16px]" },
  reply: { activity: "pb-[10px]", reply: "pb-[12px]", block: "pb-[14px]", user: "pb-[18px]" },
  block: { activity: "pb-[12px]", reply: "pb-[14px]", block: "pb-[16px]", user: "pb-[20px]" },
  user: { activity: "pb-[7px]", reply: "pb-[9px]", block: "pb-[11px]", user: "pb-[15px]" },
} as const satisfies Record<RowShape, Record<RowShape, string>>;

type EventRow = Extract<MessagesTimelineRow, { kind: "event" }>;

const isOpenRequest = (item: EventRow["projectedItem"]["item"] | undefined) =>
  item !== undefined &&
  item.type.endsWith("_request") &&
  (item.status === "pending" || item.status === "running" || item.status === "waiting");

function rowShape(row: MessagesTimelineRow): RowShape {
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

/** A reply with its actions, or a message without a time under it, ends on its own edge. */
const endsOnOwnEdge = (row: MessagesTimelineRow) => {
  if (row.kind !== "message" || rowShape(row) === "activity") return false;
  if (row.message.role === "assistant") return row.showAssistantMeta;
  if (isMatterBotCardReceipt(row.message.id)) return true;
  const { attribution } = resolveUserMessagePresentation(row.message);
  return attribution === "agent" || attribution === "automation";
};

export function matterTimelineGapClass(
  row: MessagesTimelineRow,
  next: MessagesTimelineRow | undefined,
): string | undefined {
  // Messages you sent one after another keep their own tighter gap.
  if (row.kind === "message" && row.groupedWithNext) return undefined;
  const shape = endsOnOwnEdge(row) ? "block" : rowShape(row);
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
