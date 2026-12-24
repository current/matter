import {
  NO_ROOM_ROWS,
  roomLandingChange,
  type RoomLiveRow,
  type RoomPost,
  type RoomRows,
} from "@t3tools/client-runtime/matter/bot-landing";
import { type RefObject, useLayoutEffect, useRef } from "react";

import {
  botTypingEntered,
  playBotReplyLanding,
  playBotTurnSettle,
  playBotTypingExit,
  watchBotRows,
} from "./botLandingMotion";

/** A room's replies land as a bot chat's do; opening, switching, paging and syncs move nothing. */
export function useRoomLanding(
  scroller: RefObject<HTMLElement | null>,
  messages: readonly RoomPost[],
  live: readonly RoomLiveRow[],
) {
  const shown = useRef<RoomRows>(NO_ROOM_ROWS);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Starts Web Animations on the rows this commit added or removed, before they paint.
  useLayoutEffect(() => {
    const before = shown.current;
    const { shown: after, landing } = roomLandingChange(before, messages, live);
    shown.current = after;
    if (landing) {
      const { landed, ended } = landing;
      if (before.live.length === 0 && live.length > 0) botTypingEntered();
      if (ended.length > 0) playBotTypingExit(ended);
      if (landed.size > 0) playBotReplyLanding([...landed.keys()], landed, scroller.current);
      if (before.live.length > 0 && live.length === 0) playBotTurnSettle([]);
    }
    if (live.length > 0 || after.awaitingReply) watchBotRows(scroller.current);
  }, [scroller, messages, live]);
}
