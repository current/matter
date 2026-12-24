import type { GestureResponderEvent } from "react-native";
import { KeyboardController } from "react-native-keyboard-controller";

/** A finger that moved farther than this was no tap. */
const TAP_SLOP = 10;

let kept = false;
let tap: { readonly x: number; readonly y: number } | null = null;

/**
 * On a conversation's page: a tap on its empty ground hides the keyboard. React Native asks views
 * from the touched one outwards and stops at the first that claims the touch, so being asked means
 * no button or link took it. Never claim it here: a scroll view inside a view that holds the touch
 * doesn't scroll.
 */
export const HIDES_KEYBOARD = {
  onStartShouldSetResponderCapture: () => {
    kept = false;
    tap = null;
    return false;
  },
  onStartShouldSetResponder: ({ nativeEvent }: GestureResponderEvent) => {
    tap = kept ? null : { x: nativeEvent.pageX, y: nativeEvent.pageY };
    return false;
  },
  onTouchEnd: ({ nativeEvent }: GestureResponderEvent) => {
    const start = tap;
    tap = null;
    if (start && Math.hypot(nativeEvent.pageX - start.x, nativeEvent.pageY - start.y) <= TAP_SLOP)
      void KeyboardController.dismiss();
  },
  onTouchCancel: () => {
    tap = null;
  },
} as const;

/** On a view whose taps never count as the ground's. It claims nothing, so what it holds scrolls. */
export const KEEPS_KEYBOARD = {
  onStartShouldSetResponder: () => {
    kept = true;
    return false;
  },
} as const;
