import type { NativeStackHeaderItem } from "@react-navigation/native-stack";
import { ActivityIndicator, StyleSheet } from "react-native";

import { NATIVE_LIQUID_GLASS_SUPPORTED } from "../../../../native/native-glass";
import { MatterColors } from "./tokens";

/** The height UIKit gives a bar's items. */
const HEIGHT = NATIVE_LIQUID_GLASS_SUPPORTED ? 44 : 34;

/**
 * A form's confirming button in the navigation bar: plain until the form can be sent, filled once it
 * can. While it works it stays UIKit's own button, so it keeps its size and place in every posture,
 * and a spinner joins it on its inner side. A drawn stand-in never matched the button's size, and a
 * disabled one is dimmed until it can't be read, so its taps are ignored instead.
 */
export function confirmBarItems(props: {
  readonly title: string;
  readonly enabled: boolean;
  readonly busy: boolean;
  /** `useMatterTintFill()`. */
  readonly fill: string;
  /**
   * False on a page whose bar is the iPhone Duo's vertical one: a second item there could push the
   * button along, so the page itself says it is working.
   */
  readonly spinner?: boolean;
  readonly onPress: () => void;
}): NativeStackHeaderItem[] {
  const filled = props.enabled || props.busy;
  return [
    {
      type: "button",
      label: props.title,
      // A disabled filled item still reads as enabled in dark, so it stays plain until valid.
      variant: filled ? "done" : "plain",
      tintColor: filled ? props.fill : undefined,
      disabled: !filled,
      onPress: props.busy ? () => {} : props.onPress,
    },
    // UIKit lays trailing items out from the far end, so this one never moves the button.
    ...(props.busy && props.spinner !== false
      ? [
          {
            type: "custom" as const,
            identifier: "confirm-busy",
            hidesSharedBackground: true,
            element: (
              <ActivityIndicator
                accessibilityLabel={props.title}
                accessibilityState={{ busy: true }}
                color={MatterColors.secondaryLabel}
                style={styles.spinner}
              />
            ),
          },
        ]
      : []),
  ];
}

const styles = StyleSheet.create({
  spinner: { height: HEIGHT, width: 28 },
});
