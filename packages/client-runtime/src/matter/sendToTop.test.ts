import { describe, expect, it } from "vite-plus/test";

import {
  DEFAULT_SEND_TO_TOP,
  SEND_TO_TOP_SCROLL_DURATION_MS,
  SEND_TO_TOP_STORAGE_KEY,
  parseStoredSendToTop,
  pinnedMessageMaxHeight,
  pinnedMessageTop,
  pinnedReplyPastEnd,
  resolveSentMessageEndSpace,
  sendToTopEndRoom,
  sendToTopFinished,
  sendToTopLiftTop,
  sendToTopProgress,
} from "./sendToTop.ts";

describe("sendToTopProgress", () => {
  it("runs from 0 to 1 over the rise and never overshoots", () => {
    expect(sendToTopProgress(-10)).toBe(0);
    expect(sendToTopProgress(0)).toBe(0);
    expect(sendToTopProgress(SEND_TO_TOP_SCROLL_DURATION_MS)).toBe(1);
    expect(sendToTopProgress(SEND_TO_TOP_SCROLL_DURATION_MS * 2)).toBe(1);
    let previous = 0;
    for (let ms = 0; ms <= SEND_TO_TOP_SCROLL_DURATION_MS; ms += 8) {
      const progress = sendToTopProgress(ms);
      expect(progress).toBeGreaterThanOrEqual(previous);
      expect(progress).toBeLessThanOrEqual(1);
      previous = progress;
    }
  });

  it("matches ChatGPT's measured rise: half way by about 150 ms, nearly done by 350 ms", () => {
    expect(sendToTopProgress(150)).toBeGreaterThan(0.45);
    expect(sendToTopProgress(150)).toBeLessThan(0.75);
    expect(sendToTopProgress(240)).toBeGreaterThan(0.85);
    expect(sendToTopProgress(350)).toBeGreaterThan(0.97);
  });

  it("finishes at the end of the rise", () => {
    expect(sendToTopFinished(SEND_TO_TOP_SCROLL_DURATION_MS - 1)).toBe(false);
    expect(sendToTopFinished(SEND_TO_TOP_SCROLL_DURATION_MS)).toBe(true);
  });
});

describe("pinnedMessageTop", () => {
  it("rests a short message just under the top edge", () => {
    expect(pinnedMessageTop({ anchorOffset: 24, messageHeight: 60, visibleHeight: 700 })).toBe(24);
  });

  it("keeps only the end of a message taller than half the chat in view", () => {
    expect(pinnedMessageMaxHeight(700)).toBe(350);
    expect(pinnedMessageTop({ anchorOffset: 24, messageHeight: 900, visibleHeight: 700 })).toBe(
      24 - 550,
    );
  });

  it("leaves the message alone while the chat is unmeasured", () => {
    expect(pinnedMessageMaxHeight(0)).toBeUndefined();
    expect(pinnedMessageTop({ anchorOffset: 24, messageHeight: 900, visibleHeight: 0 })).toBe(24);
  });
});

describe("resolveSentMessageEndSpace", () => {
  const rows = ["a", "reply-a", "b", "reply-b"];
  const userId = (row: string) => (row.startsWith("reply") ? null : row);

  it("reserves room under a follow-up message, not only the first", () => {
    expect(resolveSentMessageEndSpace(rows, "b", userId, 24)).toEqual({
      anchorIndex: 2,
      anchorOffset: 24,
    });
  });

  it("reserves nothing without a sent message or when it is not in the list", () => {
    expect(resolveSentMessageEndSpace(rows, null, userId, 24)).toBeUndefined();
    expect(resolveSentMessageEndSpace(rows, "z", userId, 24)).toBeUndefined();
  });
});

describe("sendToTopLiftTop", () => {
  it("rises from where the message landed to its rest on the curve", () => {
    const input = { from: 600, rest: 120, visibleBottom: 700 };
    expect(sendToTopLiftTop({ ...input, elapsedMs: 0 })).toBe(600);
    expect(sendToTopLiftTop({ ...input, elapsedMs: SEND_TO_TOP_SCROLL_DURATION_MS })).toBe(120);
    const halfway = sendToTopLiftTop({ ...input, elapsedMs: 150 });
    expect(halfway).toBeLessThan(600 - 480 * 0.45);
    expect(halfway).toBeGreaterThan(600 - 480 * 0.75);
  });

  it("starts a message sent from far below the screen at the bottom edge", () => {
    expect(sendToTopLiftTop({ from: 4000, rest: 120, visibleBottom: 700, elapsedMs: 0 })).toBe(700);
  });
});

describe("sendToTopEndRoom", () => {
  it("fills what the screen has left below a short reply, so the message can rest at the top", () => {
    expect(sendToTopEndRoom({ visibleHeight: 800, restTop: 120, belowTop: 200 })).toBe(480);
  });

  it("keeps nothing once the reply reaches the bottom edge", () => {
    expect(sendToTopEndRoom({ visibleHeight: 800, restTop: 120, belowTop: 680 })).toBe(0);
    expect(sendToTopEndRoom({ visibleHeight: 800, restTop: 120, belowTop: 2000 })).toBe(0);
  });

  it("keeps more under a tall message resting above the top edge", () => {
    const restTop = pinnedMessageTop({ anchorOffset: 120, messageHeight: 900, visibleHeight: 700 });
    expect(sendToTopEndRoom({ visibleHeight: 800, restTop, belowTop: 950 })).toBe(
      800 - restTop - 950,
    );
  });
});

describe("pinnedReplyPastEnd", () => {
  it("shows scroll to end only once the reply runs past the bottom edge", () => {
    expect(pinnedReplyPastEnd(0)).toBe(false);
    expect(pinnedReplyPastEnd(40)).toBe(false);
    expect(pinnedReplyPastEnd(41)).toBe(true);
  });
});

describe("parseStoredSendToTop", () => {
  it("is on unless the device turned it off", () => {
    expect(DEFAULT_SEND_TO_TOP).toBe(true);
    expect(parseStoredSendToTop(null)).toBe(true);
    expect(parseStoredSendToTop("not json")).toBe(true);
    expect(parseStoredSendToTop(JSON.stringify({ [SEND_TO_TOP_STORAGE_KEY]: false }))).toBe(false);
    expect(parseStoredSendToTop(JSON.stringify({ [SEND_TO_TOP_STORAGE_KEY]: "no" }))).toBe(true);
  });
});
