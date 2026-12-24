import type { NativeStackHeaderItem } from "@react-navigation/native-stack";
import { use } from "react";
import { ActivityIndicator, StyleSheet, Text, View } from "react-native";

import { NATIVE_LIQUID_GLASS_SUPPORTED } from "../../../../native/native-glass";
import { ShellChromeContext } from "../navigation/shellChrome";
import { useMatterFillInk, useMatterTintFill } from "./tokens";

/** The height UIKit gives a bar's prominent button. */
const HEIGHT = NATIVE_LIQUID_GLASS_SUPPORTED ? 44 : 34;

/**
 * A form's confirming button in the navigation bar: plain until the form can be sent, filled once it
 * can, and still filled, with a spinner beside the same words, while it works. UIKit has no busy
 * state for a bar item and dims a disabled one until it can't be read, so Matter draws that one.
 */
export function confirmBarItem(props: {
  readonly title: string;
  readonly enabled: boolean;
  readonly busy: boolean;
  /** `useMatterTintFill()`. */
  readonly fill: string;
  /** Whether the page's bar is the iPhone Duo's vertical one; pages inside the shell know already. */
  readonly verticalBar?: boolean;
  readonly onPress: () => void;
}): NativeStackHeaderItem {
  if (props.busy)
    return {
      type: "custom",
      identifier: "confirm-busy",
      hidesSharedBackground: true,
      element: <BusyBarButton title={props.title} verticalBar={props.verticalBar} />,
    };
  return {
    type: "button",
    label: props.title,
    // A disabled filled item still reads as enabled in dark, so it stays plain until valid.
    variant: props.enabled ? "done" : "plain",
    tintColor: props.enabled ? props.fill : undefined,
    disabled: !props.enabled,
    onPress: props.onPress,
  };
}

function BusyBarButton(props: { readonly title: string; readonly verticalBar?: boolean }) {
  const fill = useMatterTintFill();
  const ink = useMatterFillInk();
  const shell = use(ShellChromeContext);
  // The vertical bar has no room for the spinner and the words, so VoiceOver alone gets the words.
  const verticalBar = props.verticalBar ?? shell?.verticalBar ?? false;
  return (
    <View
      accessible
      accessibilityRole="button"
      accessibilityLabel={props.title}
      accessibilityState={{ disabled: true, busy: true }}
      style={[styles.capsule, verticalBar ? styles.disc : null, { backgroundColor: fill }]}
    >
      <ActivityIndicator color={ink} />
      {verticalBar ? null : (
        // Bars keep the system font at one size, as UIKit's own items do.
        <Text allowFontScaling={false} numberOfLines={1} style={[styles.title, { color: ink }]}>
          {props.title}
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  capsule: {
    height: HEIGHT,
    borderRadius: HEIGHT / 2,
    borderCurve: "continuous",
    paddingHorizontal: 14,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
  },
  disc: { width: HEIGHT, paddingHorizontal: 0 },
  title: { fontSize: 17, fontWeight: "600" },
});
