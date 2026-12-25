import { describe, expect, it, vi } from "vite-plus/test";

import {
  clearComposerFocusHandoff,
  disarmComposerFocusHandoff,
  handOffComposerFocus,
  isComposerFocusHandedOff,
  rearmComposerFocusHandoff,
} from "./composerFocusHandoff";
import {
  holdingFieldBlurred,
  holdingFieldFocused,
  holdingFieldTyped,
  holdKeyboard,
  releaseKeyboard,
  releaseKeyboardUnlessShowing,
  setHoldingField,
} from "./keyboardHold";

it("keeps the keyboard for a reader who hid it and then came back to type", () => {
  handOffComposerFocus("chat");
  disarmComposerFocusHandoff("chat");
  expect(isComposerFocusHandedOff("chat")).toBe(false);
  rearmComposerFocusHandoff("chat");
  expect(isComposerFocusHandedOff("chat")).toBe(true);
  clearComposerFocusHandoff("chat");
  rearmComposerFocusHandoff("chat");
  expect(isComposerFocusHandedOff("chat")).toBe(false);
});

describe("the field that holds the keyboard while a chat opens", () => {
  function start() {
    let focused = false;
    setHoldingField({
      clear: () => {},
      focus: () => {
        focused = true;
        holdingFieldFocused();
      },
      blur: () => {
        if (!focused) return;
        focused = false;
        holdingFieldBlurred();
      },
    });
    const deliver = vi.fn();
    const open = vi.fn();
    holdKeyboard({ threadKey: "chat", open, deliver });
    expect(open).toHaveBeenCalledTimes(1);
    holdingFieldTyped("and the");
    return { deliver, focused: () => focused };
  }

  it("lets go and hands its words over once, whether the chat is refused or left", () => {
    for (const end of [
      () => releaseKeyboard("chat"),
      () => releaseKeyboardUnlessShowing(null),
      () => releaseKeyboardUnlessShowing("another chat"),
      () => holdingFieldBlurred(),
    ]) {
      const held = start();
      end();
      releaseKeyboard("chat");
      holdingFieldBlurred();
      expect(held.deliver.mock.calls).toEqual([["and the"]]);
    }
  });

  it("keeps it while its own chat shows, and never takes it for a hold that is over", () => {
    const held = start();
    releaseKeyboard("another chat");
    releaseKeyboardUnlessShowing("chat");
    expect(held.focused()).toBe(true);
    releaseKeyboard("chat");
    expect(held.focused()).toBe(false);
    const blur = vi.fn();
    setHoldingField({ clear: () => {}, focus: () => {}, blur });
    holdingFieldFocused();
    expect(blur).toHaveBeenCalledTimes(1);
    setHoldingField(null);
  });
});
