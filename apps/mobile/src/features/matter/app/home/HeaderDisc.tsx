import type { ComponentRef, ReactNode, Ref } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import Animated from "react-native-reanimated";

import { NATIVE_LIQUID_GLASS_SUPPORTED } from "../../../../native/native-glass";
import { usePressScale } from "../ui/motion";
import { GlassControl } from "../ui/GlassMaterial";
import { MatterSpace } from "../ui/tokens";

/**
 * The round header button in the composer's glass. Fixed at 44pt like UIKit's bar buttons; the
 * large content viewer shows its label.
 */
export function HeaderDisc({
  ref,
  touchHandledByParent = false,
  ...props
}: {
  readonly label: string;
  readonly expanded?: boolean;
  readonly onPress: () => void;
  readonly children: ReactNode;
  readonly ref?: Ref<ComponentRef<typeof View>>;
  /** When a parent UI-thread Gesture.Tap owns touch taps, avoid firing a duplicate JS Pressable. */
  readonly touchHandledByParent?: boolean;
}) {
  const press = usePressScale({
    disabled: NATIVE_LIQUID_GLASS_SUPPORTED || touchHandledByParent,
  });
  const accessibilityState =
    props.expanded === undefined ? undefined : { expanded: props.expanded };
  if (touchHandledByParent) {
    return (
      <View
        ref={ref}
        accessible
        accessibilityRole="button"
        accessibilityLabel={props.label}
        accessibilityState={accessibilityState}
        accessibilityShowsLargeContentViewer
        accessibilityLargeContentTitle={props.label}
        onAccessibilityTap={props.onPress}
        style={styles.target}
      >
        <GlassControl radius={MatterSpace.hit / 2} style={styles.disc}>
          {props.children}
        </GlassControl>
      </View>
    );
  }
  return (
    <Pressable
      ref={ref}
      accessibilityRole="button"
      accessibilityLabel={props.label}
      accessibilityState={accessibilityState}
      accessibilityShowsLargeContentViewer
      accessibilityLargeContentTitle={props.label}
      onPress={props.onPress}
      onPressIn={press.onPressIn}
      onPressOut={press.onPressOut}
      style={styles.target}
    >
      <Animated.View style={press.style}>
        <GlassControl radius={MatterSpace.hit / 2} style={styles.disc}>
          {props.children}
        </GlassControl>
      </Animated.View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  target: { width: MatterSpace.hit, height: MatterSpace.hit },
  disc: {
    width: MatterSpace.hit,
    height: MatterSpace.hit,
    alignItems: "center",
    justifyContent: "center",
  },
});
