import {
  botAwaitingReply,
  botLandingChange,
  botLandingKind,
  type BotLandingRow,
} from "@t3tools/client-runtime/matter/bot-landing";
import { use, useLayoutEffect, useRef, useState } from "react";

import type { TimelineEntry } from "../../../../session-logic";
import type { MessagesTimelineRow } from "../../../chat/MessagesTimeline.logic";
import { MatterBotChatPresentationCtx } from "./botChatPresentation";
import { createBotRowsCache, presentBotChatRows, summarizeBotRuns } from "./botChatRows";
import {
  type BotRowsSnapshot,
  botRowsOnScreen,
  botTypingEntered,
  botTypingRowOnScreen,
  playBotReplyLanding,
  playBotTurnSettle,
  playBotTypingExit,
} from "./botLandingMotion";

const landingRow = (row: MessagesTimelineRow): BotLandingRow => ({
  id: row.id,
  kind: botLandingKind(row),
});

/** Plays a watched reply's landing and its run's end; opening, paging and syncs move nothing. */
function useBotLanding(rows: ReadonlyArray<MessagesTimelineRow>, on: boolean) {
  const shown = useRef<{
    rows: readonly BotLandingRow[];
    typing: HTMLElement | null;
    scrollTop: number | null;
    /** Where the rows stood while the run was live, and when its typing row left. */
    places: BotRowsSnapshot | null;
    endedAt: number | null;
    awaitingReply: boolean;
  }>({
    rows: [],
    typing: null,
    scrollTop: null,
    places: null,
    endedAt: null,
    awaitingReply: false,
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Starts Web Animations on the rows this commit added or removed, before they paint.
  useLayoutEffect(() => {
    if (!on) return;
    const before = shown.current;
    const after = rows.map(landingRow);
    const now = performance.now();
    const change = botLandingChange(
      before.rows,
      after,
      before.endedAt === null ? null : now - before.endedAt,
      before.awaitingReply,
    );
    if (change.typingEntered) botTypingEntered();
    const arrived = change.arrived.at(-1);
    if (arrived !== undefined) playBotReplyLanding(arrived, before.scrollTop);
    if (change.typingLeft) playBotTypingExit(before.typing, arrived !== undefined);
    if (change.typingLeft || change.left.length > 0) playBotTurnSettle(before.places, change.left);
    const typing = botTypingRowOnScreen();
    shown.current = {
      rows: after,
      typing,
      scrollTop: typing?.closest(".messages-timeline-scroll")?.scrollTop ?? null,
      // Kept past the run's end: its interim lines can drop a commit after its typing row.
      places: typing ? botRowsOnScreen() : change.left.length > 0 ? null : before.places,
      endedAt: typing ? null : change.typingLeft ? now : before.endedAt,
      awaitingReply: botAwaitingReply(before.rows, after, before.awaitingReply),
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
