import {
  parseMatterBotCardReceiptId,
  type MatterBotCard,
  type MatterBotCardActionName,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import { use } from "react";

import { formatShortTimestamp } from "../../../../timestampFormat";
import { TimelineRowCtx, type TimelineRow } from "../../../chat/timelineRowContext";
import { useBotCardHost } from "./MatterBotCard";
import { useBotCard } from "./useBotCard";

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
      return gt`You confirmed`;
    case "cancel":
      return gt`You cancelled`;
    case "add":
      return gt`You added this to your calendar`;
    case "suggest_time":
      return gt`You suggested another time`;
    case "dismiss":
      return gt({ context: "status of a card the user waved away" })`Dismissed`;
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
