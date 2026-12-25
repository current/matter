import { StyleSheet, TextInput } from "react-native";

import {
  holdingFieldBlurred,
  holdingFieldFocused,
  holdingFieldTyped,
  setHoldingField,
} from "./keyboardHold";

/** The unseen field, over the root stack, that `holdKeyboard` gives the keyboard to. */
export function KeyboardHolder() {
  return (
    <TextInput
      ref={setHoldingField}
      accessible={false}
      accessibilityElementsHidden
      // Half a word goes on in the next field, so it must not be corrected on the way.
      autoCorrect={false}
      spellCheck={false}
      caretHidden
      onChangeText={holdingFieldTyped}
      onFocus={holdingFieldFocused}
      onBlur={holdingFieldBlurred}
      importantForAccessibility="no-hide-descendants"
      style={styles.field}
    />
  );
}

const styles = StyleSheet.create({
  field: { position: "absolute", left: 0, bottom: 0, width: 1, height: 1, opacity: 0 },
});
