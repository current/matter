import { SENT_ROW_LEAD } from "./chatTranscriptRows";
import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("react-native-reanimated", () => ({
  Easing: { out: (fn: unknown) => fn, cubic: (t: number) => t },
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
  capPinRoom,
  endPin,
  makeSendPinState,
  pinnedEffectiveInset,
  pinnedSpacer,
  pinnedTurnRoom,
  sentMessageRest,
  sentRowToPin,
  shouldReassertPinnedScroll,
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
const CLEAR_TOP = BAR + SEND_HEADER_GAP;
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
  it("rests a new conversation's first message near the top, clear of the bar", () => {
    const top = rest({ all: 0 });
    expect(top).toBe(ROW_TOP);
    // The bubble (under the row's lead) starts below the bar with a gap.
    expect(top + SENT_ROW_LEAD).toBeGreaterThanOrEqual(BAR + SEND_HEADER_GAP);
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
    // 310 fits with the keyboard down but not with it up, where the reply would get under 96pt.
    expect(rest({ all: 4000, turn: 310 }, 50, KEYBOARD)).toBe(ROW_TOP);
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
    for (const inset of [0, 150, 320, 275, 100, 0]) {
      expect(restTop + 200 + pinnedSpacer(room, inset) + inset).toBe(PAGE);
    }
    expect(pinnedSpacer(50, 320)).toBe(0);
    expect(pinnedSpacer(50, -10)).toBe(50);
  });

  it("shrinks by what the reply actually adds, and is gone once the reply fills the screen", () => {
    const before = pinnedTurnRoom({ pageHeight: PAGE, restTop, belowTop: 200, cap: -1 });
    const after = pinnedTurnRoom({ pageHeight: PAGE, restTop, belowTop: 330, cap: -1 });
    expect(before - after).toBe(130);
    expect(pinnedTurnRoom({ pageHeight: PAGE, restTop, belowTop: 2000, cap: -1 })).toBe(0);
  });

  it("never grows back once the reader has scrolled the turn", () => {
    expect(pinnedTurnRoom({ pageHeight: PAGE, restTop, belowTop: 100, cap: 120 })).toBe(120);
    expect(pinnedTurnRoom({ pageHeight: PAGE, restTop, belowTop: 650, cap: 120 })).toBe(
      PAGE - restTop - 650,
    );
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

describe("keyboard dismissal while pinned", () => {
  it("expands the reserve spacer as soon as keyboard height contracts ahead of onContentInsetChange", () => {
    const room = pinnedTurnRoom({ pageHeight: 669, restTop: 58, belowTop: 140, cap: -1 });
    // Keyboard fully open (300pt, offset 14 -> reported inset 286pt):
    expect(pinnedEffectiveInset(286, 300, 14)).toBe(286);
    expect(pinnedSpacer(room, pinnedEffectiveInset(286, 300, 14))).toBe(room - 286);
    // Mid-dismissal: live keyboard shrinks to 120pt before reported inset updates from 286pt:
    const midInset = pinnedEffectiveInset(286, 120, 14);
    expect(midInset).toBe(106);
    expect(pinnedSpacer(room, midInset)).toBe(room - 106);
    // Fully dismissed: live keyboard reaches 0 while reported inset may still lag:
    expect(pinnedEffectiveInset(286, 0, 14)).toBe(0);
    expect(pinnedSpacer(room, pinnedEffectiveInset(286, 0, 14))).toBe(room);
    // Or if reported inset drops to 0 first:
    expect(pinnedEffectiveInset(0, 200, 14)).toBe(0);
    expect(pinnedSpacer(room, pinnedEffectiveInset(0, 200, 14))).toBe(room);
    // The instant keyboardWillHide fires (keyboardTargetHeight === 0), expand spacer immediately
    // even while both reported inset and animated keyboard height are still at their open values:
    expect(pinnedEffectiveInset(286, 300, 14, 0)).toBe(0);
    expect(pinnedSpacer(room, pinnedEffectiveInset(286, 300, 14, 0))).toBe(room);
    // While keyboard stays open (target 300) or before any handler event (Infinity), keep inset:
    expect(pinnedEffectiveInset(286, 300, 14, 300)).toBe(286);
    expect(pinnedEffectiveInset(286, 300, 14, Number.POSITIVE_INFINITY)).toBe(286);
  });

  it("reasserts the pinned anchor when keyboard dismissal clamps contentOffset, unless the reader scrolled", () => {
    // Clamped from y=70 down to y=318 while resting and untouched:
    expect(
      shouldReassertPinnedScroll({
        phase: PIN_RESTING,
        cap: -1,
        dragging: false,
        momentum: false,
        lifted: false,
        currentTop: 318,
        targetTop: 70,
      }),
    ).toBe(true);
    // Already anchored within half a point:
    expect(
      shouldReassertPinnedScroll({
        phase: PIN_RESTING,
        cap: -1,
        dragging: false,
        momentum: false,
        lifted: false,
        currentTop: 70.2,
        targetTop: 70,
      }),
    ).toBe(false);
    // Reader manually scrolled (cap >= 0) or is actively dragging/coasting:
    expect(
      shouldReassertPinnedScroll({
        phase: PIN_RESTING,
        cap: 200,
        dragging: false,
        momentum: false,
        lifted: false,
        currentTop: 318,
        targetTop: 70,
      }),
    ).toBe(false);
    expect(
      shouldReassertPinnedScroll({
        phase: PIN_RESTING,
        cap: -1,
        dragging: true,
        momentum: false,
        lifted: false,
        currentTop: 318,
        targetTop: 70,
      }),
    ).toBe(false);
    expect(
      shouldReassertPinnedScroll({
        phase: PIN_RESTING,
        cap: -1,
        dragging: false,
        momentum: true,
        lifted: false,
        currentTop: 318,
        targetTop: 70,
      }),
    ).toBe(false);
  });
});
