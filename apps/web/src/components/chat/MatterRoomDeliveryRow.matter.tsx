import {
  matterRoomThreadBinding,
  parseMatterBotRoomDelivery,
} from "@t3tools/contracts/matterBotRooms";
import { Link } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { ChevronDownIcon, UsersIcon } from "lucide-react";
import { use, useState } from "react";

import { cn } from "~/lib/utils";
import { findRevealRef } from "./markdownFindContext";
import { MessageAuthorHeading, TimelineRowTimestamp } from "./TimelineRowParts";
import { TimelineRowCtx, type TimelineRow } from "./timelineRowContext";

/** Whether a user message is a Matter room delivery, which the bot's chat shows folded. */
export function isMatterRoomDelivery(text: string) {
  return text.startsWith("<matter_room ") && parseMatterBotRoomDelivery(text) !== null;
}

/**
 * A room's turn as its bot received it: "From <room>" and the newest room message, with the
 * whole prompt (transcript and instructions) one click away.
 */
export function MatterRoomDeliveryRow({ row }: { row: Extract<TimelineRow, { kind: "message" }> }) {
  const ctx = use(TimelineRowCtx);
  const gt = useGT();
  const [expanded, setExpanded] = useState(false);
  const revealRef = findRevealRef(() => setExpanded(true));
  const delivery = parseMatterBotRoomDelivery(row.message.text);
  if (!delivery) return null;
  // The room's own words for the user; whoever reads this chat is that user.
  const latest = delivery.latest?.startsWith("the user: ")
    ? gt`You: ${{ text: delivery.latest.slice("the user: ".length) }}`
    : delivery.latest;
  // Find reads the DOM, so a folded prompt stays mounted but hidden while find is open.
  const bodyMounted = expanded || ctx.findActive;
  return (
    <div className="group flex flex-col items-end gap-1" data-matter-room-delivery="">
      <div
        className={cn(
          "min-w-0 max-w-[80%] rounded-2xl bg-message text-message-foreground",
          expanded && "w-full",
        )}
        data-user-message-bubble=""
      >
        <MessageAuthorHeading>{gt`From ${{ room: delivery.title }}`}</MessageAuthorHeading>
        <button
          type="button"
          aria-expanded={expanded}
          data-scroll-anchor-ignore
          onClick={() => setExpanded((value) => !value)}
          className="flex w-full min-w-0 items-center gap-1.5 rounded-2xl px-3 py-2 text-left text-sm focus-visible:outline-2 focus-visible:outline-ring"
        >
          <UsersIcon className="size-4 shrink-0 stroke-2 text-muted-foreground" />
          <span className="max-w-1/2 shrink-0 truncate text-muted-foreground">
            {gt`From ${{ room: delivery.title }}`}
          </span>
          {latest ? <span className="min-w-0 flex-1 truncate">{latest}</span> : null}
          <ChevronDownIcon
            className={cn(
              "ms-auto size-3.5 shrink-0 text-muted-foreground transition-transform",
              expanded && "rotate-180",
            )}
          />
        </button>
        {bodyMounted ? (
          // `beforematch` does not bubble, so the reveal listener sits on the hidden fold itself.
          <div
            ref={revealRef}
            hidden={!expanded}
            className={cn(
              "px-3 pb-3 text-sm whitespace-pre-wrap wrap-anywhere text-muted-foreground",
              !ctx.findActive && "max-h-96 overflow-auto",
            )}
            data-thread-find-text="true"
          >
            {row.message.text}
          </div>
        ) : null}
      </div>
      {expanded ? (
        <div className="flex w-full max-w-[80%] items-center justify-end gap-2 pe-1 text-xs tabular-nums">
          {ctx.threadRef && matterRoomThreadBinding(ctx.threadRef.threadId) ? null : (
            <Link
              to="/bots/matter/rooms/$roomId"
              params={{ roomId: delivery.roomId }}
              search={{ environmentId: ctx.activeThreadEnvironmentId }}
              className="rounded-sm text-muted-foreground hover:underline focus-visible:outline-2 focus-visible:outline-ring"
            >
              <T>Open room</T>
            </Link>
          )}
          <TimelineRowTimestamp
            createdAt={row.message.createdAt}
            timestampFormat={ctx.timestampFormat}
            alwaysVisible
          />
        </div>
      ) : null}
    </div>
  );
}
