import { VOICE_LIVE_ID } from "@t3tools/client-runtime/matter/voice-transcript";
import type { MessagesTimelineRow } from "./MessagesTimeline.logic";
import type { ChatScrollRow } from "./chatScrollView";

export function chatScrollRow(row: MessagesTimelineRow): ChatScrollRow {
  const { id } = row;
  switch (row.kind) {
    case "message": {
      if (row.message.role === "user")
        return {
          id,
          kind: "user",
          messageId: row.message.id,
          guest: row.message.context?.guest,
          speaking: row.message.id.startsWith(VOICE_LIVE_ID),
        };
      if (row.message.role !== "assistant") return { id, kind: "work" };
      const item = row.projectedItem?.item;
      const phase = item?.type === "assistant_message" ? item.phase : undefined;
      return {
        id,
        kind: phase === "commentary" ? "work" : phase === "final_answer" ? "answer" : "prose",
        length: row.message.text.length,
      };
    }
    case "working":
    case "thinking":
    case "assistant-meta":
      return { id, kind: "status" };
    case "proposed-plan":
    case "html-render":
    case "home-widget":
    case "mcp-app":
    case "sent-message":
      return { id, kind: "answer" };
    case "work-live":
      return { id, kind: "work", moves: row.active };
    default:
      return { id, kind: "work" };
  }
}
