import { KeyboardController } from "react-native-keyboard-controller";

/**
 * On a conversation's page: a tap on its empty ground hides the keyboard. Buttons and links take
 * their own taps, a message or card without one keeps it with `KEEPS_KEYBOARD`, and a drag belongs
 * to the scroll view.
 */
export const HIDES_KEYBOARD = {
  onStartShouldSetResponder: () => true,
  onResponderRelease: () => void KeyboardController.dismiss(),
} as const;

/** On a view whose taps never reach the ground behind it. */
export const KEEPS_KEYBOARD = { onStartShouldSetResponder: () => true } as const;
