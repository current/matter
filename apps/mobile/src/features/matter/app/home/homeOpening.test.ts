import { describe, expect, it, vi } from "vite-plus/test";

import {
  afterChatPageDrawn,
  chatOpeningKey,
  chatPageDrawn,
  chatPageGone,
} from "../chat/chatOpening";
import {
  afterComposerFocusHandoff,
  afterComposerFocusSettled,
  clearComposerFocusHandoff,
  disarmComposerFocusHandoff,
  handOffComposerFocus,
  holdComposerFocusHandoff,
  isComposerFocusHandedOff,
} from "../composer/composerFocusHandoff";
import { shouldWaitForDrawerClose } from "./homeOpening";

describe("composer focus handoff", () => {
  const threadKey = "env-1:thread-new";

  it("lets Home go once the stand-in holds the keyboard, and keeps it for the composer", () => {
    const openingKey = chatOpeningKey("env-1", "thread-new");
    const startFade = vi.fn();
    const standInLeaves = vi.fn();
    handOffComposerFocus(threadKey);
    afterComposerFocusSettled(threadKey, standInLeaves);
    const cancelDrawn = afterChatPageDrawn(
      openingKey,
      () => afterComposerFocusHandoff(threadKey, startFade),
      1500,
    );

    chatPageDrawn(openingKey);
    expect(startFade).not.toHaveBeenCalled();
    holdComposerFocusHandoff(threadKey);
    expect(startFade).toHaveBeenCalledTimes(1);
    expect(isComposerFocusHandedOff(threadKey)).toBe(true);
    expect(standInLeaves).not.toHaveBeenCalled();

    clearComposerFocusHandoff(threadKey);
    expect(standInLeaves).toHaveBeenCalledTimes(1);
    expect(startFade).toHaveBeenCalledTimes(1);
    expect(isComposerFocusHandedOff(threadKey)).toBe(false);
    cancelDrawn();
    chatPageGone(openingKey);
  });

  it("does not bring back a keyboard put away before the composer came", () => {
    handOffComposerFocus(threadKey);
    holdComposerFocusHandoff(threadKey);
    disarmComposerFocusHandoff(threadKey);
    expect(isComposerFocusHandedOff(threadKey)).toBe(false);
    clearComposerFocusHandoff(threadKey);
  });
});

describe("shouldWaitForDrawerClose", () => {
  it("does not wait or trigger a close animation when the drawer is already shut", () => {
    expect(shouldWaitForDrawerClose({ offset: 0, revealed: false })).toBe(false);
    expect(shouldWaitForDrawerClose({ offset: 0.5, revealed: false })).toBe(false);
  });

  it("waits when the drawer is open or revealing", () => {
    expect(shouldWaitForDrawerClose({ offset: 1, revealed: false })).toBe(true);
    expect(shouldWaitForDrawerClose({ offset: 0, revealed: true })).toBe(true);
  });
});
