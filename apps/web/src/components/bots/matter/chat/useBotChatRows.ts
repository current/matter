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
  botTypingEntered,
  playBotReplyLanding,
  playBotTurnSettle,
  playBotTypingExit,
  watchBotRows,
} from "./botLandingMotion";

const landingRow = (row: MessagesTimelineRow): BotLandingRow => ({
  id: row.id,
  kind: botLandingKind(row),
});

/** Plays a watched reply's landing and its run's end; opening, paging and syncs move nothing. */
function useBotLanding(rows: ReadonlyArray<MessagesTimelineRow>, on: boolean) {
  const shown = useRef<{
    rows: readonly BotLandingRow[];
    /** When the run's typing row left. */
    endedAt: number | null;
    awaitingReply: boolean;
  }>({ rows: [], endedAt: null, awaitingReply: false });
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
    if (change.typingLeft) playBotTypingExit();
    if (change.arrived.length > 0) playBotReplyLanding(change.arrived);
    if (change.typingLeft || change.left.length > 0) playBotTurnSettle(change.left);
    const typing = after.some((row) => row.kind === "typing");
    const awaitingReply = botAwaitingReply(before.rows, after, before.awaitingReply);
    if (typing || awaitingReply) watchBotRows();
    shown.current = {
      rows: after,
      endedAt: typing ? null : change.typingLeft ? now : before.endedAt,
      awaitingReply,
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
