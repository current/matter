/* oxlint-disable shadcn/no-unknown-classes -- the `mbc-*` classes come from the fork stylesheet matter/bot-chat.css, which loads outside Tailwind. */
import { useMessages } from "gt-react";
import { use } from "react";

import { formatChatTimestampTooltip, formatDayAwareTimestamp } from "../../../../timestampFormat";
import { TimelineRowCtx, type TimelineRow } from "../../../chat/timelineRowContext";
import { SharedTooltipTrigger } from "../../../ui/shared-tooltip";
import { MatterBotAvatar } from "../MatterBotAvatar";
import { MatterBotChatPresentationCtx } from "./botChatPresentation";
import { botRowInfo } from "./botChatRows";

/**
 * The bot's face and name over the first of its messages in a group, in a bot chat; nothing
 * anywhere else. The message's own text becomes a bubble through matter/bot-chat.css.
 */
export function BotMessageAuthor({ row }: { row: TimelineRow }) {
  const presentation = use(MatterBotChatPresentationCtx);
  const ctx = use(TimelineRowCtx);
  const m = useMessages();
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
  if (!info?.leadsGroup) {
    return (
      <>
        {heading}
        {rail}
      </>
    );
  }
  const at = row.kind === "message" ? row.message.createdAt : row.createdAt;
  return (
    <>
      {heading}
      {rail}
      <div className="mbc-author" data-matter-bot-author="">
        <span className="mbc-author-face" aria-hidden="true">
          <MatterBotAvatar avatar={bot.avatar} identity={bot.id} size={28} still />
        </span>
        <span className="mbc-author-name">{bot.name}</span>
        {at ? (
          <SharedTooltipTrigger
            render={<time className="mbc-author-time" dateTime={at} />}
            label={formatChatTimestampTooltip(at, ctx.timestampFormat, m)}
          >
            {formatDayAwareTimestamp(at, ctx.timestampFormat, undefined, undefined, m)}
          </SharedTooltipTrigger>
        ) : null}
      </div>
    </>
  );
}
