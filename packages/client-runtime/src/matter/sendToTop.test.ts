import { describe, expect, it } from "vite-plus/test";

import {
  SEND_TO_TOP_SCROLL_DURATION_MS,
  pinnedMessageMaxHeight,
  pinnedMessageTop,
  resolveSentMessageEndSpace,
  sendToTopFinished,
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
