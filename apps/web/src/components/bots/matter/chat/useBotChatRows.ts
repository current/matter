import { use, useState } from "react";

import type { TimelineEntry } from "../../../../session-logic";
import type { MessagesTimelineRow } from "../../../chat/MessagesTimeline.logic";
import { MatterBotChatPresentationCtx } from "./botChatPresentation";
import { createBotRowsCache, presentBotChatRows, summarizeBotRuns } from "./botChatRows";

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
  return openSteps && summaries
    ? (presentBotChatRows(rows, { openSteps, showAllSteps }, summaries, cache) as unknown as R)
    : rows;
}
