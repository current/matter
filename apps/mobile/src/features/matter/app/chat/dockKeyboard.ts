import { makeMutable, type SharedValue } from "react-native-reanimated";

import { KEYS_MIN_HEIGHT } from "../ui/useSoftwareKeyboard";

/** With the keyboard up, a page under this height leaves the chat a few lines, so its dock keeps one row over the message box. */
export const KEYBOARD_SHORT_PAGE = 700;
/** The round arrow's size in the agents pill's row, and what it keeps clear beside it. */
export const DOCK_ARROW = { size: 36, room: 44 } as const;

/** What a chat's dock gives up to the keyboard, read on the UI thread as the keyboard starts to move. */
export interface DockKeyboard {
  /** The row the dock closes while the keyboard is up. */
  readonly row: SharedValue<number>;
  /** The keyboard is up, or on its way. */
  readonly up: SharedValue<boolean>;
  /** The keyboard that moves is the on-screen one, not a hardware keyboard's thin bar. */
  readonly keys: SharedValue<boolean>;
}

export function makeDockKeyboard(): DockKeyboard {
  return { row: makeMutable(0), up: makeMutable(false), keys: makeMutable(false) };
}

/** The keyboard starts for `inset`; 0 as it closes, which keeps what kind it was. */
export function dockKeyboardMoves(keyboard: DockKeyboard, inset: number) {
  "worklet";
  const keys = inset > KEYS_MIN_HEIGHT;
  if (inset > 0) keyboard.keys.set(keys);
  keyboard.up.set(keys);
}
