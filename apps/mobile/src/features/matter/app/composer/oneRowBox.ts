import { useIsFocused } from "@react-navigation/native";
import { useLayoutEffect, useRef } from "react";
import { Platform, useWindowDimensions } from "react-native";
import { useReanimatedKeyboardAnimation } from "react-native-keyboard-controller";
import {
  makeMutable,
  useAnimatedReaction,
  useReducedMotion,
  type SharedValue,
} from "react-native-reanimated";

import { KEYS_MIN_HEIGHT, useSoftwareKeyboard } from "../ui/useSoftwareKeyboard";
import { animateComposerValue } from "./composerMotion";

/** With the keyboard up, a page under this height leaves the chat a few lines. */
export const KEYBOARD_SHORT_PAGE = 700;

/**
 * The message box in one row while the keyboard is up on a short page. The box keeps its full
 * height in the layout and only its top comes down, so what stands over it, and the chat behind,
 * can take their new places at once.
 */
export interface OneRowBox {
  /** How far the keyboard has turned the box, on a spring of its own: UIKit's would redraw the glass at its new height at once. */
  readonly up: SharedValue<number>;
  /** How much of what the draft holds goes in one row. */
  readonly fits: SharedValue<number>;
  /** What one row gives back. */
  readonly saving: SharedValue<number>;
  /** Where `fits` is on its way to. */
  readonly closes: SharedValue<number>;
  /** What an emptied draft still has to give back: its lines and its photos, folding away. */
  readonly emptying: SharedValue<number>;
  /** Its page is in front, so the keyboard is this page's. */
  readonly front: SharedValue<boolean>;
}

export function makeOneRowBox(): OneRowBox {
  return {
    up: makeMutable(0),
    fits: makeMutable(0),
    saving: makeMutable(0),
    closes: makeMutable(0),
    emptying: makeMutable(0),
    front: makeMutable(false),
  };
}

/** How far the box's top stands under its full height now. */
export function oneRowDown(box: OneRowBox): number {
  "worklet";
  return box.up.get() * box.fits.get() * box.saving.get();
}

/** Where it stands once the keyboard is up. */
export function oneRowRoom(box: OneRowBox): number {
  "worklet";
  if (!box.front.get()) return 0;
  return box.fits.get() * box.saving.get();
}

/** What a send has yet to take off the box's height. */
export function boxLeaving(box: OneRowBox, keyboardUp: boolean): number {
  "worklet";
  const row = keyboardUp ? Math.max(0, box.closes.get() - box.fits.get()) * box.saving.get() : 0;
  return row + box.emptying.get();
}

export function useShortKeyboardPage(): boolean {
  const { height } = useWindowDimensions();
  return height < KEYBOARD_SHORT_PAGE && !(Platform.OS === "ios" && Platform.isPad);
}

/** Drives `box`; answers whether the box is in one row, or on its way there. */
export function useOneRowBox(
  box: OneRowBox,
  input: { readonly short: boolean; readonly fits: boolean; readonly saving: number },
): boolean {
  const { short, saving } = input;
  const fits = short && input.fits;
  const reduced = useReducedMotion();
  const keyboard = useReanimatedKeyboardAnimation();
  const front = useIsFocused();
  const typing = useSoftwareKeyboard() && short && front;
  // `up` only ever follows the keyboard of the page in front, from the first reading on: a chat
  // opened by a link joins as the last one's keyboard leaves, and no change may follow.
  useAnimatedReaction(
    () => short && front && -keyboard.height.get() > KEYS_MIN_HEIGHT,
    (next, before) => {
      if (next === before) return;
      const to = next ? 1 : 0;
      box.up.set(before === null ? to : animateComposerValue(to, reduced));
    },
  );
  const mounted = useRef(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drives the box's height on the UI thread as the draft outgrows one row
  useLayoutEffect(() => {
    box.saving.set(saving);
    box.front.set(front);
    const to = fits ? 1 : 0;
    box.closes.set(to);
    box.fits.set(mounted.current ? animateComposerValue(to, reduced) : to);
    // A box that joins the window with the keyboard already up is drawn in one row at once.
    if (!mounted.current) box.up.set(typing ? 1 : 0);
    mounted.current = true;
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- the keyboard counts only as the box joins
  }, [box, fits, front, reduced, saving]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a dock whose box has gone gives nothing back
  useLayoutEffect(() => () => box.fits.set(0), [box]);
  return typing && fits;
}
