import { useIsFocused } from "@react-navigation/native";
import { useLayoutEffect, useSyncExternalStore } from "react";
import { Platform } from "react-native";
import { KeyboardController, KeyboardEvents } from "react-native-keyboard-controller";

// With a hardware keyboard UIKit still reports the field's thin assistant bar.
export const KEYS_MIN_HEIGHT = 120;

let shown = false;
const listeners = new Set<() => void>();
let stop: (() => void) | null = null;

function set(next: boolean) {
  if (next === shown) return;
  shown = next;
  for (const listener of listeners) listener();
}

const readShown = () =>
  KeyboardController.isVisible() && KeyboardController.state().height > KEYS_MIN_HEIGHT;

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (stop === null) {
    // The keyboard's start, not its landing, so what shows with it moves with it.
    const subscriptions = [
      KeyboardEvents.addListener("keyboardWillShow", ({ height }) => set(height > KEYS_MIN_HEIGHT)),
      // A fold or a turn can leave the keyboard at another height, or gone, than its start said.
      KeyboardEvents.addListener("keyboardDidShow", ({ height }) => set(height > KEYS_MIN_HEIGHT)),
      KeyboardEvents.addListener("keyboardWillHide", () => set(false)),
      KeyboardEvents.addListener("keyboardDidHide", () => set(false)),
    ];
    stop = () => {
      for (const subscription of subscriptions) subscription.remove();
    };
    set(readShown());
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size > 0) return;
    stop?.();
    stop = null;
  };
}

const isShown = () => (stop === null ? readShown() : shown);

/** Whether the on-screen keyboard is up, on any device. */
export const useKeyboardShown = () => useSyncExternalStore(subscribe, isShown);

/** Whether the on-screen keyboard covers part of an iPhone's page; an iPad's has a hide key. */
export function useSoftwareKeyboard(): boolean {
  const up = useKeyboardShown();
  return up && !(Platform.OS === "ios" && Platform.isPad);
}

let composers = 0;
const composerListeners = new Set<() => void>();

function countComposer(change: 1 | -1) {
  composers += change;
  for (const listener of composerListeners) listener();
}

function subscribeComposers(listener: () => void) {
  composerListeners.add(listener);
  return () => void composerListeners.delete(listener);
}

/**
 * Whether a composer shows its Hide Keyboard button now. While its page is in front the Duo's
 * vertical bar leaves out its own (`useComposerHidesKeyboard`), so the page never shows two.
 */
export function useComposerKeyboardButton(shown: boolean): boolean {
  const claims = useIsFocused() && shown;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tells the native bar, which another part of the tree owns, that this page has the button
  useLayoutEffect(() => {
    if (!claims) return;
    countComposer(1);
    return () => countComposer(-1);
  }, [claims]);
  return useSoftwareKeyboard() && claims;
}

export function useComposerHidesKeyboard(): boolean {
  return useSyncExternalStore(subscribeComposers, () => composers > 0);
}
