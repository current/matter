import { parseMatterChannelDelivery } from "@t3tools/client-runtime/matter/channel-delivery";
import { T, useGT, useMessages } from "gt-react";
import { use, useState } from "react";

import { cn } from "~/lib/utils";
import { formatChatTimestampTooltip, formatDayAwareTimestamp } from "../../timestampFormat";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { findRevealRef } from "./markdownFindContext";
import { MatterChannelMark } from "./matterChannelMarks.matter";
import { MessageAuthorHeading } from "./TimelineRowParts";
import { TimelineRowCtx, type TimelineRow } from "./timelineRowContext";

/** Whether a user message is mail or a chat message someone sent a bot from outside Matter. */
export function isMatterChannelDelivery(text: string) {
  return parseMatterChannelDelivery(text) !== null;
}

/**
 * Someone else's message as its bot received it: who sent it, from where, and their words, with
 * the host's whole prompt (the quote and the bot's instructions) one click away.
 */
export function MatterChannelDeliveryRow({
  row,
}: {
  row: Extract<TimelineRow, { kind: "message" }>;
}) {
  const ctx = use(TimelineRowCtx);
  const gt = useGT();
  const m = useMessages();
  const [expanded, setExpanded] = useState(false);
  const revealRef = findRevealRef(() => setExpanded(true));
  const delivery = parseMatterChannelDelivery(row.message.text);
  if (!delivery) return null;
  const via = delivery.where
    ? gt`on ${{ channel: delivery.channel }} · ${{ where: delivery.where }}`
    : gt`on ${{ channel: delivery.channel }}`;
  const bodyMounted = expanded || ctx.findActive;
  return (
    <div
      className="group flex flex-col items-end gap-1"
      data-matter-channel-delivery=""
      data-matter-user-row=""
    >
      <div
        className="min-w-0 max-w-[80%] rounded-2xl bg-message p-3 text-message-foreground"
        data-user-message-bubble=""
      >
        <MessageAuthorHeading>{delivery.sender}</MessageAuthorHeading>
        <div className="flex min-w-0 items-center gap-1.5 text-xs">
          <MatterChannelMark
            channel={delivery.channel}
            className="size-3.5 shrink-0 stroke-2 text-muted-foreground"
          />
          <span className="min-w-0 truncate font-medium">{delivery.sender}</span>
          <span className="min-w-0 shrink-[4] truncate text-muted-foreground">{via}</span>
        </div>
        {delivery.subject ? (
          <p className="mt-1 text-sm font-medium wrap-anywhere" dir="auto">
            {delivery.subject}
          </p>
        ) : null}
        <p
          className="mt-1 text-sm whitespace-pre-wrap wrap-anywhere"
          dir="auto"
          data-thread-find-text="true"
        >
          {delivery.text.trim() || gt`(empty)`}
        </p>
        {bodyMounted ? (
          // `beforematch` does not bubble, so the reveal listener sits on the hidden fold itself.
          <div
            ref={revealRef}
            hidden={!expanded}
            className={cn(
              "mt-2 border-t pt-2 text-xs whitespace-pre-wrap wrap-anywhere text-muted-foreground",
              !ctx.findActive && "max-h-96 overflow-auto",
            )}
            data-thread-find-text="true"
          >
            {row.message.text}
          </div>
        ) : null}
      </div>
      <div
        className="flex w-full max-w-[80%] items-center justify-end gap-2 pe-1 text-xs"
        data-matter-actions-below=""
        data-matter-message-actions=""
      >
        <button
          type="button"
          aria-expanded={expanded}
          data-scroll-anchor-ignore
          onClick={() => setExpanded((value) => !value)}
          className="rounded-sm text-2xs text-muted-foreground hover:underline focus-visible:outline-2 focus-visible:outline-ring"
        >
          {expanded ? <T>Hide what the bot read</T> : <T>Show what the bot read</T>}
        </button>
        <SharedTooltipTrigger
          render={
            <p className="text-muted-foreground text-xs tabular-nums" data-matter-message-time="" />
          }
          label={formatChatTimestampTooltip(row.message.createdAt, ctx.timestampFormat, m)}
        >
          {formatDayAwareTimestamp(
            row.message.createdAt,
            ctx.timestampFormat,
            undefined,
            undefined,
            m,
          )}
        </SharedTooltipTrigger>
      </div>
    </div>
  );
}
