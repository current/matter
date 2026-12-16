import { describe, expect, it } from "vite-plus/test";

import {
  releasableEndSpace,
  resolveSendPlacement,
  sendReplyRoom,
} from "./matterSendPlacement.matter";

// A 1000px window: 800px of chat above the composer, so a reply gets 280px.
const VISIBLE = 800;
const ANCHOR = 36;
const place = (input: {
  top: number;
  height?: number;
  scrollTop?: number;
  predecessorDistance?: number | null;
}) =>
  resolveSendPlacement({
    top: input.top,
    height: input.height ?? 60,
    scrollTop: input.scrollTop ?? 0,
    visibleHeight: VISIBLE,
    predecessorDistance: input.predecessorDistance ?? null,
    anchorOffset: ANCHOR,
  });

describe("resolveSendPlacement", () => {
  it("leaves a new conversation's first message where it lands at the top", () => {
    expect(sendReplyRoom(VISIBLE)).toBe(280);
    expect(place({ top: 16 })).toEqual({ kind: "stay", top: 16 });
  });

  it("does not move a message sent under a short exchange that is fully visible", () => {
    // Previous turn pinned at the top, its short reply ending at 300: the message lands below it.
    expect(place({ top: 320, scrollTop: 2400, predecessorDistance: 284 })).toEqual({
      kind: "stay",
      top: 320,
    });
  });

  it("puts a message right under a short previous exchange when it lands below the fold", () => {
    // At the end of a long chat the message lands under the composer; the exchange before it is 300px.
    expect(place({ top: 810, scrollTop: 5000, predecessorDistance: 300 })).toEqual({
      kind: "below-previous",
      top: 336,
    });
  });

  it("lifts a message to the top when the previous response exceeds the screen", () => {
    expect(place({ top: 810, scrollTop: 5000, predecessorDistance: 1400 })).toEqual({
      kind: "top",
      top: ANCHOR,
    });
  });

  it("brings a message sent while reading earlier content into view", () => {
    const short = place({ top: 6000, scrollTop: 400, predecessorDistance: 200 });
    expect(short).toEqual({ kind: "below-previous", top: 236 });
    const long = place({ top: 6000, scrollTop: 400, predecessorDistance: 2000 });
    expect(long).toEqual({ kind: "top", top: ANCHOR });
  });

  it("keeps a long message's beginning clear of the header", () => {
    expect(place({ top: 810, height: 1200, scrollTop: 5000, predecessorDistance: 200 })).toEqual({
      kind: "top",
      top: ANCHOR,
    });
    // Even one that landed in view, when its reply would have no room.
    expect(place({ top: 300, height: 400, scrollTop: 5000 }).top).toBe(ANCHOR);
  });

  it("never rests a message lower than the start of the chat allows", () => {
    // A tall first message in a short chat can't sit at 36 when it starts at 16.
    expect(place({ top: 16, height: 700 })).toEqual({ kind: "top", top: 16 });
    // Scrolled 10px, the message can come down only those 10px.
    expect(place({ top: 20, scrollTop: 10, predecessorDistance: 200 })).toEqual({
      kind: "below-previous",
      top: 30,
    });
  });

  it("moves a message partly under the header down to show it whole", () => {
    expect(place({ top: 20, scrollTop: 300, predecessorDistance: 200 })).toEqual({
      kind: "below-previous",
      top: 236,
    });
  });
});

describe("releasableEndSpace", () => {
  it("releases room below the viewport and keeps what is on screen", () => {
    expect(releasableEndSpace({ endSpace: 400, hiddenBelow: 100, composerInset: 120 })).toBe(100);
  });

  it("keeps everything while the reader looks at the end", () => {
    expect(releasableEndSpace({ endSpace: 400, hiddenBelow: 0, composerInset: 120 })).toBe(0);
  });

  it("drops room the composer's inset already covers", () => {
    expect(releasableEndSpace({ endSpace: 400, hiddenBelow: 350, composerInset: 120 })).toBe(400);
    expect(releasableEndSpace({ endSpace: 80, hiddenBelow: 0, composerInset: 120 })).toBe(80);
  });

  it("has nothing to release once the reply fills the room", () => {
    expect(releasableEndSpace({ endSpace: 0, hiddenBelow: 900, composerInset: 120 })).toBe(0);
  });
});
