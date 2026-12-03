import { useGT } from "gt-react-native";
import { Pressable, StyleSheet, type StyleProp, type ViewStyle } from "react-native";
import Animated, { useAnimatedStyle } from "react-native-reanimated";

import { GlassSurface } from "../ui/GlassSurface";
import { MSymbol } from "../ui/MSymbol";
import { MatterSpace } from "../ui/tokens";
import { matterSpring, useMatterMotion } from "./chatMotion";

/**
 * Shown once the reader is more than a screen above the newest message. It springs in from 0.9
 * and fades away at the end; under Reduce Motion it only fades. It rests while it is still.
 */
export function JumpToLatestButton(props: {
  readonly visible: boolean;
  readonly onPress: () => void;
  readonly style?: StyleProp<ViewStyle>;
}) {
  const gt = useGT();
  const { reduced } = useMatterMotion();
  const { visible } = props;
  const presence = useAnimatedStyle(() => ({
    opacity: matterSpring(visible ? 1 : 0, true),
    transform: [{ scale: reduced ? 1 : matterSpring(visible ? 1 : 0.9, false) }],
  }));
  return (
    <Animated.View
      pointerEvents={visible ? "auto" : "none"}
      style={[styles.frame, props.style, presence]}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt("Jump to latest message")}
        accessibilityElementsHidden={!visible}
        importantForAccessibility={visible ? "yes" : "no-hide-descendants"}
        onPress={props.onPress}
      >
        <GlassSurface interactive style={styles.circle}>
          <MSymbol name="arrow.down" size={17} weight="semibold" color="label" />
        </GlassSurface>
      </Pressable>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  // Clear glass over a white page reads as nothing; the lift shadow is what shows it floating.
  frame: {
    width: MatterSpace.hit,
    height: MatterSpace.hit,
    borderRadius: MatterSpace.hit / 2,
    boxShadow: "0 2px 12px rgba(0, 0, 0, 0.16), 0 0 0 0.5px rgba(0, 0, 0, 0.08)",
  },
  circle: {
    width: MatterSpace.hit,
    height: MatterSpace.hit,
    borderRadius: MatterSpace.hit / 2,
    alignItems: "center",
    justifyContent: "center",
  },
});
