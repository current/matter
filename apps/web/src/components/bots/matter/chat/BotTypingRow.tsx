/* oxlint-disable shadcn/no-unknown-classes -- the `mbc-*` classes come from the fork stylesheet matter/bot-chat.css, which loads outside Tailwind. */
import { useGT, useMessages } from "gt-react";
import { use } from "react";

import { tickTextContent } from "../../../../lib/tickTextContent";
import { observeVisibleAnimation } from "../../../../lib/visibleAnimation";
import { MatterAiStatusPhaseCtx, type MatterAiStatusPhase } from "../../../../matterAiStatus";
import {
  TimelineRowActivityCtx,
  TimelineRowCtx,
  type TimelineRow,
} from "../../../chat/timelineRowContext";
import { formatWorkingTimerNow } from "../../../chat/TimelineWorkGroupRows.logic";
import { MatterLiveText } from "../../../matter/MatterLiveText";
import { MatterBotAvatar } from "../MatterBotAvatar";
import {
  MatterBotChatPresentationCtx,
  MatterBotLiveComputerCtx,
  MatterBotLiveHostCtx,
} from "./botChatPresentation";
import { botRowInfo } from "./botChatRows";

type GT = ReturnType<typeof useGT>;

/** What the bot is doing, as a person would say it: "Rex is browsing acme.com…". */
function botPresenceLine(
  phase: MatterAiStatusPhase,
  name: string,
  host: string | null,
  gt: GT,
): string {
  switch (phase) {
    case "input":
      return gt`${{ name }} needs you`;
    case "searching":
      return gt`${{ name }} is searching…`;
    case "reading":
      return gt`${{ name }} is reading…`;
    case "browsing":
      return host ? gt`${{ name }} is browsing ${{ host }}…` : gt`${{ name }} is browsing…`;
    case "editing":
      return gt`${{ name }} is editing…`;
    case "delegating":
      return gt`${{ name }} is asking a helper…`;
    case "writing":
      return gt`${{ name }} is typing…`;
    case "compacting":
      return gt`${{ name }} is catching up…`;
    case "setup":
      return gt`${{ name }} is getting ready…`;
    case "running":
    case "working":
      return gt`${{ name }} is working…`;
    case "thinking":
      return gt`${{ name }} is thinking…`;
  }
}

/**
 * The live run in a bot chat: the bot's face, a typing bubble and what it is doing. Its steps
 * open from the run's activity line above. Replaces the coding chat's working row.
 */
export function BotTypingRow({ row }: { row: Extract<TimelineRow, { kind: "working" }> }) {
  const gt = useGT();
  const m = useMessages();
  const presentation = use(MatterBotChatPresentationCtx);
  const phase = use(MatterAiStatusPhaseCtx);
  const host = use(MatterBotLiveHostCtx);
  const computer = use(MatterBotLiveComputerCtx);
  const { activeThreadEnvironmentId } = use(TimelineRowCtx);
  const { awaitingUser } = use(TimelineRowActivityCtx);
  if (!presentation) return null;
  const { bot } = presentation;
  const shownPhase: MatterAiStatusPhase = awaitingUser
    ? "input"
    : row.compacting
      ? "compacting"
      : phase;
  const { createdAt } = row;
  const needsYou = shownPhase === "input";
  return (
    <div
      className="mbc-typing"
      data-matter-bot-typing={needsYou ? "needs-you" : ""}
      data-grouped={botRowInfo(row)?.leadsGroup === false ? "" : undefined}
    >
      <span className="mbc-typing-face" aria-hidden="true">
        <MatterBotAvatar
          avatar={bot.avatar}
          identity={bot.id}
          activity={needsYou ? "needs-you" : "working"}
          size={28}
        />
      </span>
      <div className="mbc-typing-body">
        {needsYou ? (
          <span className="mbc-typing-alert" aria-hidden="true" />
        ) : (
          <span className="mbc-typing-dots" ref={observeVisibleAnimation} aria-hidden="true">
            <i />
            <i />
            <i />
          </span>
        )}
        <MatterLiveText
          className="mbc-typing-text"
          role="status"
          text={botPresenceLine(shownPhase, bot.name, host, gt)}
          live={!needsYou}
        />
        {createdAt && !needsYou ? (
          <span
            className="mbc-typing-timer"
            ref={tickTextContent(
              () => formatWorkingTimerNow(createdAt, activeThreadEnvironmentId, m),
              true,
            )}
          />
        ) : null}
        {computer && !needsYou ? <div className="basis-full pt-1.5">{computer}</div> : null}
      </div>
    </div>
  );
}
