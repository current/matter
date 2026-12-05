import { GlassView } from "expo-glass-effect";
import type { ComponentRef, ReactNode, Ref } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { NATIVE_LIQUID_GLASS_SUPPORTED } from "../../../../native/native-glass";
import { useShellPalette } from "../navigation/shellPalette";
import { MatterSpace } from "../ui/tokens";

/**
 * The round header button: interactive Liquid Glass, the same material UIKit gives the bar buttons
 * beside it on iOS 26. Before iOS 26 it is Sleeve's drawn disc: the ground's grey, shaded at the
 * top and lit along the bottom, in a hairline rim. Fixed at 44pt like UIKit's bar buttons; the
 * large content viewer shows its label.
 */
export function HeaderDisc({
  ref,
  ...props
}: {
  readonly label: string;
  readonly expanded?: boolean;
  readonly onPress: () => void;
  readonly children: ReactNode;
  readonly ref?: Ref<ComponentRef<typeof View>>;
}) {
  const palette = useShellPalette();
  return (
    <Pressable
      ref={ref}
      accessibilityRole="button"
      accessibilityLabel={props.label}
      accessibilityState={props.expanded === undefined ? undefined : { expanded: props.expanded }}
      accessibilityShowsLargeContentViewer
      accessibilityLargeContentTitle={props.label}
      onPress={props.onPress}
      style={styles.target}
    >
      {NATIVE_LIQUID_GLASS_SUPPORTED
        ? // The glass answers the touch itself, as a bar button's does.
          () => (
            <GlassView glassEffectStyle="regular" isInteractive style={styles.disc}>
              {props.children}
            </GlassView>
          )
        : ({ pressed }) => (
            <View
              style={[
                styles.disc,
                {
                  backgroundColor: palette.disc,
                  experimental_backgroundImage: palette.discGradient,
                  boxShadow: palette.discShadow,
                  opacity: pressed ? 0.7 : 1,
                },
              ]}
            >
              {props.children}
            </View>
          )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  target: { width: MatterSpace.hit, height: MatterSpace.hit },
  disc: {
    width: MatterSpace.hit,
    height: MatterSpace.hit,
    borderRadius: MatterSpace.hit / 2,
    alignItems: "center",
    justifyContent: "center",
  },
});
