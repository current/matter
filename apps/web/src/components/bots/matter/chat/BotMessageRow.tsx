/* oxlint-disable shadcn/no-unknown-classes -- the `mbc-*` classes come from the fork stylesheet matter/bot-chat.css, which loads outside Tailwind. */
import type { TimestampFormat } from "@t3tools/contracts/settings";
import { useMessages } from "gt-react";
import { use } from "react";

import { useNowMinute } from "../../../../hooks/useNowMinute";
import { formatBotTimeDivider, formatChatTimestampTooltip } from "../../../../timestampFormat";
import { TimelineRowCtx, type TimelineRow } from "../../../chat/timelineRowContext";
import { SharedTooltipTrigger } from "../../../ui/shared-tooltip";
import { MatterBotChatPresentationCtx } from "./botChatPresentation";
import { botRowInfo } from "./botChatRows";

/**
 * Screen-reader heading and open-steps rail for a bot's reply in a 1:1 bot chat; nothing anywhere
 * else. The 1:1 transcript drops repetitive per-message avatar/name headers in favor of centered
 * time cluster dividers (BotTimeDivider); a room names each run of bubbles in MatterBotRoomPage.
 */
export function BotMessageAuthor({ row }: { row: TimelineRow }) {
  const presentation = use(MatterBotChatPresentationCtx);
  if (!presentation) return null;
  const { bot } = presentation;
  // Stands in for upstream's "T3 Code" heading, which bot-chat.css hides from screen readers.
  const heading = (
    <h3 className="sr-only select-none" data-matter-bot-heading="">
      {bot.name}
    </h3>
  );
  const info = botRowInfo(row);
  // A reply between a run's open steps carries their rail past it.
  const rail = info?.betweenSteps ? <span className="mbc-steps-rail" aria-hidden="true" /> : null;
  return (
    <>
      {heading}
      {rail}
    </>
  );
}

/** Centered quiet timestamp divider above the first row of each time cluster in a 1:1 bot chat. */
export function BotTimeDivider({ row }: { row: TimelineRow }) {
  const presentation = use(MatterBotChatPresentationCtx);
  const ctx = use(TimelineRowCtx);
  if (!presentation) return null;
  const dividerAt = botRowInfo(row)?.timeDividerAt;
  if (!dividerAt) return null;
  return <BotTimeDividerLine at={dividerAt} timestampFormat={ctx.timestampFormat} />;
}

/** The divider itself, which a room's transcript draws too. */
export function BotTimeDividerLine({
  at,
  timestampFormat,
}: {
  at: string;
  timestampFormat: TimestampFormat;
}) {
  const m = useMessages();
  const nowMinute = useNowMinute();
  const nowMs = Date.parse(`${nowMinute}Z`);
  const label = formatBotTimeDivider(at, timestampFormat, nowMs, undefined, m);
  if (!label) return null;
  return (
    <div className="mbc-time-divider" data-matter-bot-time-divider="">
      <SharedTooltipTrigger
        render={<time className="mbc-time-divider-label" dateTime={at} />}
        label={formatChatTimestampTooltip(at, timestampFormat, m)}
      >
        {label}
      </SharedTooltipTrigger>
    </div>
  );
}
