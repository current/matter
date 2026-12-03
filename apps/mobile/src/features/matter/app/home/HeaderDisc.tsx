import { GlassView } from "expo-glass-effect";
import type { ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { NATIVE_LIQUID_GLASS_SUPPORTED } from "../../../../native/native-glass";
import { useShellPalette } from "../navigation/shellPalette";
import { MatterSpace } from "../ui/tokens";

/**
 * Sleeve's round header button: a soft white disc with a hairline rim and a faint shadow, in
 * Liquid Glass tinted the same where the system has it. Fixed at 44pt like UIKit's bar buttons;
 * at accessibility text sizes a long press shows its label in the large content viewer.
 */
export function HeaderDisc(props: {
  readonly label: string;
  readonly expanded?: boolean;
  readonly onPress: () => void;
  readonly children: ReactNode;
}) {
  const palette = useShellPalette();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.label}
      accessibilityState={props.expanded === undefined ? undefined : { expanded: props.expanded }}
      accessibilityShowsLargeContentViewer
      accessibilityLargeContentTitle={props.label}
      onPress={props.onPress}
      style={styles.target}
    >
      {({ pressed }) =>
        NATIVE_LIQUID_GLASS_SUPPORTED ? (
          <GlassView
            glassEffectStyle="regular"
            tintColor={palette.disc}
            isInteractive
            style={[styles.disc, { boxShadow: palette.discShadow }]}
          >
            {props.children}
          </GlassView>
        ) : (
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
        )
      }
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
