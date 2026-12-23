import {
  botAwaitingReply,
  botLandingChange,
  type BotLandingRow,
} from "@t3tools/client-runtime/matter/bot-landing";
import type { MatterBotRoomDelivery, MatterBotRoomMessage } from "@t3tools/contracts";
import { type RefObject, useLayoutEffect, useRef } from "react";

import {
  botTypingEntered,
  playBotReplyLanding,
  playBotTurnSettle,
  playBotTypingExit,
  watchBotRows,
} from "./botLandingMotion";

export interface RoomLanding {
  /** Each reply that arrived while it was watched, with the live row it came out of. */
  readonly landed: ReadonlyMap<string, string | null>;
  /** Live rows that ended without a reply. */
  readonly ended: readonly string[];
}

type LiveRow = Pick<MatterBotRoomDelivery, "id" | "botId" | "messageId">;
type Post = Pick<MatterBotRoomMessage, "id" | "speaker" | "parentId">;

/** Pairs each new reply with its own bot's live row: several bots can be answering at once. */
export function pairRoomLanding(
  arrived: readonly string[],
  messages: readonly Post[],
  gone: readonly LiveRow[],
): RoomLanding {
  const left = new Set(gone);
  const landed = new Map<string, string | null>();
  for (const id of arrived) {
    const post = messages.find((message) => message.id === id);
    const own = [...left].filter((row) => row.botId === post?.speaker);
    const from = own.find((row) => row.messageId === post?.parentId) ?? own[0];
    if (from) left.delete(from);
    landed.set(id, from?.id ?? null);
  }
  return { landed, ended: [...left].map((row) => row.id) };
}

/** A room's replies land as a bot chat's do; opening, switching, paging and syncs move nothing. */
export function useRoomLanding(
  scroller: RefObject<HTMLElement | null>,
  messages: readonly Post[],
  live: readonly LiveRow[],
) {
  const shown = useRef<{
    rows: readonly BotLandingRow[];
    live: readonly LiveRow[];
    awaitingReply: boolean;
  }>({ rows: [], live: [], awaitingReply: false });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Starts Web Animations on the rows this commit added or removed, before they paint.
  useLayoutEffect(() => {
    const before = shown.current;
    const rows: BotLandingRow[] = [
      ...messages.map(({ id, speaker }) => ({
        id,
        kind: speaker === "user" ? ("user" as const) : ("reply" as const),
      })),
      ...live.map(({ id }) => ({ id, kind: "typing" as const })),
    ];
    const awaitingReply = botAwaitingReply(before.rows, rows, before.awaitingReply);
    shown.current = { rows, live, awaitingReply };
    const { arrived } = botLandingChange(before.rows, rows, null, before.awaitingReply);
    const last = before.rows.findLast((row) => row.kind !== "typing");
    const at = last ? messages.findIndex((message) => message.id === last.id) : -1;
    const replies = messages.slice(at + 1).filter((message) => message.speaker !== "user");
    if (at !== -1 && replies.length === arrived.length) {
      const gone = before.live.filter((row) => !live.some(({ id }) => id === row.id));
      const { landed, ended } = pairRoomLanding(arrived, messages, gone);
      if (before.live.length === 0 && live.length > 0) botTypingEntered();
      if (ended.length > 0) playBotTypingExit(ended);
      if (landed.size > 0) playBotReplyLanding([...landed.keys()], landed, scroller.current);
      if (gone.length > 0 && live.length === 0) playBotTurnSettle([]);
    }
    if (live.length > 0 || awaitingReply) watchBotRows(scroller.current);
  }, [scroller, messages, live]);
}
