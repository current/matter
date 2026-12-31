import { MATTER_BOT_CALENDAR_CONNECT_SERVER } from "@t3tools/contracts/matterBotCalendar";
import {
  parseMatterBotCardReceiptId,
  type MatterBotCard,
  type MatterBotCardActionName,
} from "@t3tools/contracts/matterBotCards";
import { useGT } from "gt-react";
import { use } from "react";

import { formatShortTimestamp } from "../../../../timestampFormat";
import { TimelineRowCtx, type TimelineRow } from "../../../chat/timelineRowContext";
import { useBotCard } from "./useBotCard";
import { useBotCardHost } from "./useBotCardHost";

type Gt = ReturnType<typeof useGT>;

function receiptText(
  action: MatterBotCardActionName,
  revision: number,
  card: MatterBotCard | null,
  gt: Gt,
) {
  switch (action) {
    case "send":
      return gt`You sent this`;
    case "save_draft":
      return gt`You saved this as a draft`;
    case "discard":
      return gt`You discarded this draft`;
    case "edit":
      return gt`You edited this draft`;
    case "reopen":
      return gt`You reopened this draft`;
    case "submit": {
      const result = card?.result?.revision === revision ? card.result : null;
      if (card?.kind === "time_slots" && result) {
        const slot = card.payload.slots.find((candidate) => candidate.id === result.ids?.[0]);
        if (!slot) return gt`You said none of these times work`;
        const start = new Date(slot.start);
        if (!Number.isNaN(start.getTime()))
          return gt`You picked ${{
            time: new Intl.DateTimeFormat(undefined, {
              weekday: "short",
              month: "short",
              day: "numeric",
              hour: "numeric",
              minute: "2-digit",
            }).format(start),
          }}`;
      }
      if (
        (card?.kind === "product" || card?.kind === "places" || card?.kind === "comparison") &&
        result
      ) {
        const options: ReadonlyArray<{ readonly id: string; readonly name: string }> =
          card.kind === "comparison" ? card.payload.options : card.payload.items;
        const name = options.find((option) => option.id === result.ids?.[0])?.name;
        if (name) return gt`You picked ${{ choice: name }}`;
      }
      if (card?.kind === "choice" && result) {
        const labels = card.payload.options
          .filter((option) => result.ids?.includes(option.id))
          .map((option) => option.label);
        if (result.other) labels.push(result.other);
        if (labels.length > 0) return gt`You chose ${{ choice: labels.join(", ") }}`;
      }
      return gt`You answered`;
    }
    case "confirm":
      if (card?.kind !== "connect") return gt`You confirmed`;
      return card.payload.server.trim().toLowerCase() === MATTER_BOT_CALENDAR_CONNECT_SERVER
        ? gt`You shared a calendar`
        : gt`You connected it`;
    case "cancel":
      return gt`You cancelled`;
    case "add": {
      if (card?.kind !== "event") return gt`You added this to your calendar`;
      if (card.result?.revision === revision && card.result.error) return gt`You tried to add this`;
      const calendar = card.payload.calendar?.label;
      return calendar
        ? gt`You added this to ${{ calendar }}`
        : gt`You downloaded this for your calendar`;
    }
    case "suggest_time":
      return gt`You suggested another time`;
    case "dismiss":
      return (card?.kind === "product" || card?.kind === "places" || card?.kind === "comparison") &&
        card.payload.pickable === true
        ? gt`You picked none of these`
        : gt({ context: "status of a card the user waved away" })`Dismissed`;
  }
}

/**
 * The message that tells a bot what the user did on its card. The card above already shows the
 * outcome, so the message reads as one quiet line instead of a user bubble.
 */
export function MatterBotCardReceiptRow({
  row,
}: {
  readonly row: Extract<TimelineRow, { kind: "message" }>;
}) {
  const gt = useGT();
  const ctx = use(TimelineRowCtx);
  const host = useBotCardHost();
  const receipt = parseMatterBotCardReceiptId(row.message.id);
  const { card } = useBotCard(host.config, receipt ? host.botId : null, receipt?.cardId ?? "");
  if (!receipt) return null;
  const time = formatShortTimestamp(row.message.createdAt, ctx.timestampFormat);
  return (
    <p data-matter-bot-card-receipt="" data-action={receipt.action}>
      <span dir="auto">{receiptText(receipt.action, receipt.revision, card, gt)}</span>
      {time ? <span data-mbc-receipt-time="">{` · ${time}`}</span> : null}
    </p>
  );
}
