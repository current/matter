import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import {
  afterChatPageDrawn,
  chatOpeningKey,
  chatPageDrawn,
  chatPageGone,
} from "../chat/chatOpening";
import {
  afterComposerFocusHandoff,
  clearComposerFocusHandoff,
  handOffComposerFocus,
  isComposerFocusHandedOff,
} from "../composer/composerFocusHandoff";
import { shouldHandOffHomeComposerFocus, shouldWaitForDrawerClose } from "./homeOpening";

describe("shouldHandOffHomeComposerFocus", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("skips focus handoff when a newly queued thread has no server shell yet", () => {
    expect(shouldHandOffHomeComposerFocus({ keyboardVisible: true, hasThreadShell: false })).toBe(
      false,
    );
    expect(shouldHandOffHomeComposerFocus({ keyboardVisible: false, hasThreadShell: true })).toBe(
      false,
    );
    expect(shouldHandOffHomeComposerFocus({ keyboardVisible: true, hasThreadShell: true })).toBe(
      true,
    );
  });

  it("lets Home start fading immediately on first chat draw without waiting on a 1500ms timeout", () => {
    const openingKey = chatOpeningKey("env-1", "thread-new");
    const threadKey = "env-1:thread-new";
    const startFade = vi.fn();

    // New queued thread has no server shell yet, so Home does not arm composer focus handoff.
    if (shouldHandOffHomeComposerFocus({ keyboardVisible: true, hasThreadShell: false })) {
      handOffComposerFocus(threadKey);
    }

    const cancelDrawn = afterChatPageDrawn(
      openingKey,
      () => {
        afterComposerFocusHandoff(threadKey, startFade);
      },
      1500,
    );

    // ChatTranscript commits the queued outbox row synchronously on mount.
    chatPageDrawn(openingKey);
    expect(startFade).toHaveBeenCalledTimes(1);
    expect(isComposerFocusHandedOff(threadKey)).toBe(false);

    cancelDrawn();
    chatPageGone(openingKey);
  });

  it("clears a handed-off focus entry if Home gives up waiting so it never pops the keyboard late", () => {
    const threadKey = "env-1:thread-existing";
    const startFade = vi.fn();

    expect(shouldHandOffHomeComposerFocus({ keyboardVisible: true, hasThreadShell: true })).toBe(
      true,
    );
    handOffComposerFocus(threadKey);
    expect(isComposerFocusHandedOff(threadKey)).toBe(true);

    const cancelFocus = afterComposerFocusHandoff(threadKey, startFade);
    expect(startFade).not.toHaveBeenCalled();

    // If Home cancels/times out before ThreadComposerBody settles, clearing drops the stale entry.
    cancelFocus();
    clearComposerFocusHandoff(threadKey);
    expect(isComposerFocusHandedOff(threadKey)).toBe(false);
    expect(startFade).not.toHaveBeenCalled();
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
