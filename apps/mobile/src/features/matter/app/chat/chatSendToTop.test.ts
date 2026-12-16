import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("react-native-reanimated", () => ({
  makeMutable: (value: unknown) => ({ value }),
  withTiming: (value: unknown) => value,
  ReduceMotion: { Never: "never" },
}));

import { sendToTopLiftTop } from "@t3tools/client-runtime/matter/send-to-top";

import {
  PIN_NONE,
  PIN_RESTING,
  PIN_RISING,
  SEND_HEADER_GAP,
  SENT_ROW_LEAD,
  capPinRoom,
  endPin,
  makeSendPinState,
  pinnedTurnRoom,
  sentMessageRest,
  sentRowToPin,
  trimmedReserve,
} from "./chatSendToTop";
import type { ChatPendingMessage, ChatRow } from "./chatTranscriptRows";

const NOW = 1_000_000;

function pending(id: string, createdAtMs = NOW - 100): ChatRow {
  const message: ChatPendingMessage = {
    messageId: id,
    text: id,
    context: undefined as ChatPendingMessage["context"],
    attachmentCount: 0,
    createdAtMs,
    acknowledged: false,
    queued: false,
  };
  return { kind: "pending", key: `msg:${id}`, message };
}

const group = (key: string): ChatRow => ({
  kind: "work-group",
  key,
  group: { key, count: 1, startedAtMs: 0, endedAtMs: 0, live: false, open: false },
});

describe("sentRowToPin", () => {
  it("pins the message this device just sent", () => {
    const before = [group("a")];
    expect(sentRowToPin(before, [...before, pending("m1")], NOW)).toBe("msg:m1");
  });

  it("pins the newest of several sent at once", () => {
    expect(sentRowToPin([group("a")], [group("a"), pending("m1"), pending("m2")], NOW)).toBe(
      "msg:m2",
    );
  });

  it("leaves a message that was already showing alone", () => {
    const rows = [group("a"), pending("m1")];
    expect(sentRowToPin(rows, [...rows, group("b")], NOW)).toBeNull();
  });

  it("pins the message a chat opens on when it was just sent from Home", () => {
    expect(sentRowToPin([], [pending("m1")], NOW)).toBe("msg:m1");
  });

  it("leaves a restored outbox message alone", () => {
    expect(sentRowToPin([], [pending("old", NOW - 60_000)], NOW)).toBeNull();
  });

  it("pins nothing without a waiting message", () => {
    expect(sentRowToPin([], [group("a")], NOW)).toBeNull();
  });
});

// A phone in points, from the transcript's top edge (under the bar): the bar and status bar end at
// 100, the list's bottom edge is the screen's, and the composer's room is 90 over it.
const BAR = 100;
/** `ChatHeaderEdge`'s fade below the bar (its module needs React Native). */
const FADE_BELOW_BAR = 40;
const CLEAR_TOP = BAR + FADE_BELOW_BAR + SEND_HEADER_GAP;
const PAGE = 844;
const COMPOSER = 90;
const KEYBOARD = 300;
const ROW_TOP = CLEAR_TOP - SENT_ROW_LEAD;

function rest(
  above: { readonly all: number; readonly turn?: number },
  messageHeight = 50,
  keyboard = 0,
) {
  return sentMessageRest({
    clearTop: CLEAR_TOP,
    lead: SENT_ROW_LEAD,
    usableBottom: PAGE - keyboard - COMPOSER,
    messageHeight,
    turnAbove: above.turn ?? above.all,
    allAbove: above.all,
  });
}

describe("sentMessageRest", () => {
  it("rests a new conversation's first message near the top, past the bar's soft edge", () => {
    const top = rest({ all: 0 });
    expect(top).toBe(ROW_TOP);
    // The bubble (under the row's lead) starts below the bar, its fade and a gap.
    expect(top + SENT_ROW_LEAD).toBeGreaterThanOrEqual(BAR + FADE_BELOW_BAR + SEND_HEADER_GAP);
  });

  it("keeps a short chat in place: the message lands directly below everything above it", () => {
    expect(rest({ all: 220 })).toBe(ROW_TOP + 220);
  });

  it("rests directly below a short previous exchange when the chat above it is long", () => {
    expect(rest({ all: 4000, turn: 240 })).toBe(ROW_TOP + 240);
  });

  it("rises near the top when the previous response runs past the screen", () => {
    expect(rest({ all: 4000, turn: 900 })).toBe(ROW_TOP);
  });

  it("rises near the top when the previous exchange leaves the reply too little room", () => {
    // 240 fits with the keyboard down but not with it up, where the reply would get under 96pt.
    expect(rest({ all: 4000, turn: 240 }, 50, KEYBOARD)).toBe(ROW_TOP);
  });

  it("shows a long message's first line rather than its end", () => {
    expect(rest({ all: 0 }, 1200)).toBe(ROW_TOP);
    expect(rest({ all: 4000, turn: 100 }, 1200, KEYBOARD)).toBe(ROW_TOP);
  });

  it("never rests under the header, and leaves the reply room whenever it stays below", () => {
    for (const all of [0, 80, 300, 600, 5000]) {
      for (const turn of [0, 40, 200, 500]) {
        for (const height of [40, 200, 700]) {
          for (const keyboard of [0, KEYBOARD]) {
            const top = rest({ all, turn: Math.min(turn, all) }, height, keyboard);
            expect(top).toBeGreaterThanOrEqual(ROW_TOP);
            if (top > ROW_TOP) {
              expect(top + height + 96).toBeLessThanOrEqual(PAGE - keyboard - COMPOSER);
            }
          }
        }
      }
    }
  });

  it("brings a message sent while reading history in from the bottom edge, not past the history", () => {
    const target = rest({ all: 9000, turn: 1200 });
    const visibleBottom = PAGE - COMPOSER;
    // Sent from 3000pt below the screen, it enters at the bottom edge and lands at its rest.
    expect(sendToTopLiftTop({ from: 3000, rest: target, visibleBottom, elapsedMs: 0 })).toBe(
      visibleBottom,
    );
    expect(sendToTopLiftTop({ from: 3000, rest: target, visibleBottom, elapsedMs: 1000 })).toBe(
      target,
    );
  });
});

describe("pinnedTurnRoom", () => {
  const restTop = ROW_TOP;

  it("puts the chat's end on the list's bottom edge, whatever the keyboard does", () => {
    const room = pinnedTurnRoom({ pageHeight: PAGE, restTop, belowTop: 200, cap: -1 });
    expect(restTop + 200 + room).toBe(PAGE);
    // The keyboard's inset only lengthens the scroll range: with the end on the list's bottom,
    // closing it keeps the resting offset in range (max = content - page), so nothing drops.
    const contentEnd = restTop + 200 + room;
    expect(contentEnd - PAGE).toBeGreaterThanOrEqual(0);
  });

  it("shrinks by what the reply actually adds, and is gone once the reply fills the screen", () => {
    const before = pinnedTurnRoom({ pageHeight: PAGE, restTop, belowTop: 200, cap: -1 });
    const after = pinnedTurnRoom({ pageHeight: PAGE, restTop, belowTop: 330, cap: -1 });
    expect(before - after).toBe(130);
    expect(pinnedTurnRoom({ pageHeight: PAGE, restTop, belowTop: 2000, cap: -1 })).toBe(0);
  });

  it("never grows back once the reader has scrolled the turn", () => {
    expect(pinnedTurnRoom({ pageHeight: PAGE, restTop, belowTop: 100, cap: 120 })).toBe(120);
    expect(pinnedTurnRoom({ pageHeight: PAGE, restTop, belowTop: 650, cap: 120 })).toBe(56);
    expect(pinnedTurnRoom({ pageHeight: PAGE, restTop, belowTop: 900, cap: 120 })).toBe(0);
  });
});

describe("trimmedReserve", () => {
  it("lets go of the room the reader scrolls out past the bottom edge", () => {
    expect(trimmedReserve(400, 400, 120)).toBe(280);
    expect(trimmedReserve(400, 400, 900)).toBe(0);
  });

  it("asks for the same room again while the smaller one hasn't laid out", () => {
    const first = trimmedReserve(400, 400, 120);
    // The next event still reads the old layout: the same room, not trimmed twice.
    expect(trimmedReserve(400, first, 120)).toBe(first);
  });

  it("keeps what shows, and never grows back as the reader scrolls toward the end", () => {
    expect(trimmedReserve(400, 400, 0)).toBe(400);
    expect(trimmedReserve(400, 280, -60)).toBe(280);
  });
});

describe("the reader and a pinned turn", () => {
  it("takes over a rising message where it is, keeping only the room it had", () => {
    const pin = makeSendPinState();
    pin.phase.value = PIN_RISING;
    pin.reserve.value = 320;
    capPinRoom(pin);
    expect(pin.phase.value).toBe(PIN_RESTING);
    expect(pin.cap.value).toBe(320);
  });

  it("leaves a chat with no pinned turn alone", () => {
    const pin = makeSendPinState();
    capPinRoom(pin);
    expect(pin.cap.value).toBe(-1);
  });

  it("follows the end again on Jump to Latest, with no blank room kept", () => {
    const pin = makeSendPinState();
    pin.phase.value = PIN_RESTING;
    pin.reserve.value = 320;
    pin.cap.value = 200;
    endPin(pin);
    expect(pin.phase.value).toBe(PIN_NONE);
    expect(pin.reserve.value).toBe(0);
    expect(pin.cap.value).toBe(-1);
  });
});
