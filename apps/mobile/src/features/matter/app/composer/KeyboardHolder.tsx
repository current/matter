import { StyleSheet, TextInput, type TextInputInstance } from "react-native";

let holder: TextInputInstance | null = null;
let onHeld: (() => void) | null = null;
let typed = "";

/** Far past the frame or two a focus takes: the page opens even if the field never got it. */
const HOLD_LIMIT_MS = 100;

function held() {
  const open = onHeld;
  onHeld = null;
  open?.();
}

/**
 * Takes the keyboard from a page about to be covered, then runs `open`: UIKit puts the keyboard
 * away with the page whose field has it. It stays with the holder until another field takes it.
 */
export function holdKeyboard(open: () => void) {
  if (holder === null) return open();
  takeHeldText();
  onHeld = open;
  holder.focus();
  setTimeout(() => {
    if (onHeld === open) held();
  }, HOLD_LIMIT_MS);
}

/** What was typed while no page's field had the keyboard; the holder lets go of it. */
export function takeHeldText(): string {
  const text = typed;
  typed = "";
  holder?.clear();
  return text;
}

/** The unseen field, over the root stack, that `holdKeyboard` gives the keyboard to. */
export function KeyboardHolder() {
  return (
    <TextInput
      ref={(input) => {
        holder = input;
      }}
      accessible={false}
      accessibilityElementsHidden
      // Half a word goes on in the next field, so it must not be corrected on the way.
      autoCorrect={false}
      spellCheck={false}
      caretHidden
      onChangeText={(text) => {
        typed = text;
      }}
      onFocus={held}
      importantForAccessibility="no-hide-descendants"
      style={styles.field}
    />
  );
}

const styles = StyleSheet.create({
  field: { position: "absolute", left: 0, bottom: 0, width: 1, height: 1, opacity: 0 },
});
