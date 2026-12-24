import { expect, it } from "vite-plus/test";

import {
  clearComposerFocusHandoff,
  disarmComposerFocusHandoff,
  handOffComposerFocus,
  isComposerFocusHandedOff,
  rearmComposerFocusHandoff,
} from "./composerFocusHandoff";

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
