import { botLandingChange, type BotLandingRow } from "@t3tools/client-runtime/matter/bot-landing";
import { use, useLayoutEffect, useRef, useState } from "react";

import type { TimelineEntry } from "../../../../session-logic";
import type { MessagesTimelineRow } from "../../../chat/MessagesTimeline.logic";
import { MatterBotChatPresentationCtx } from "./botChatPresentation";
import { createBotRowsCache, presentBotChatRows, summarizeBotRuns } from "./botChatRows";
import {
  botTypingEntered,
  botTypingRowOnScreen,
  playBotReplyLanding,
  playBotTypingExit,
} from "./botLandingMotion";

const landingRow = (row: MessagesTimelineRow): BotLandingRow => ({
  id: row.id,
  kind:
    row.kind === "working"
      ? "typing"
      : row.kind === "message" && row.message.role === "assistant"
        ? "reply"
        : "other",
});

/** Plays a watched reply's landing and its run's end; opening, paging and syncs move nothing. */
function useBotLanding(rows: ReadonlyArray<MessagesTimelineRow>, on: boolean) {
  const shown = useRef<{
    rows: readonly BotLandingRow[];
    typing: HTMLElement | null;
    scrollTop: number | null;
  }>({ rows: [], typing: null, scrollTop: null });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Starts Web Animations on the rows this commit added or removed, before they paint.
  useLayoutEffect(() => {
    if (!on) return;
    const before = shown.current;
    const after = rows.map(landingRow);
    const change = botLandingChange(before.rows, after);
    if (change.typingEntered) botTypingEntered();
    const arrived = change.arrived.at(-1);
    if (arrived !== undefined) playBotReplyLanding(arrived, before.scrollTop);
    if (change.typingLeft) playBotTypingExit(before.typing, arrived !== undefined);
    const typing = botTypingRowOnScreen();
    shown.current = {
      rows: after,
      typing,
      scrollTop: typing?.closest(".messages-timeline-scroll")?.scrollTop ?? null,
    };
  }, [rows, on]);
}

/** The timeline's rows as a bot chat shows them; unchanged outside one. */
export function useMatterBotChatRows<R extends ReadonlyArray<MessagesTimelineRow>>(
  rows: R,
  timelineEntries: ReadonlyArray<TimelineEntry>,
): R {
  const presentation = use(MatterBotChatPresentationCtx);
  const [cache] = useState(createBotRowsCache);
  const on = presentation !== null;
  const summaries = on ? summarizeBotRuns(timelineEntries) : null;
  const openSteps = presentation?.openSteps;
  const showAllSteps = presentation?.showAllSteps ?? false;
  const shown =
    openSteps && summaries
      ? (presentBotChatRows(rows, { openSteps, showAllSteps }, summaries, cache) as unknown as R)
      : rows;
  useBotLanding(shown, on);
  return shown;
}
