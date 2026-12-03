import { useGT } from "gt-react-native";
import {
  Pressable,
  StyleSheet,
  useColorScheme,
  View,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import Animated, { useAnimatedStyle } from "react-native-reanimated";

import { GlassSurface } from "../ui/GlassSurface";
import { MSymbol } from "../ui/MSymbol";
import { MatterSpace } from "../ui/tokens";
import { matterSpring, useMatterMotion } from "./chatMotion";

// The composer card's material: glass under a frost, a hairline rim and a short shadow, so it
// reads on the grey ground and on black, where clear glass alone shows nothing.
const MATERIAL = {
  light: {
    veil: "rgba(255, 255, 255, 0.78)",
    rim: "rgba(0, 0, 0, 0.12)",
    shadow: "0px 2px 10px rgba(0, 0, 0, 0.12)",
  },
  dark: {
    veil: "rgba(44, 44, 46, 0.82)",
    rim: "rgba(255, 255, 255, 0.14)",
    shadow: "0px 2px 10px rgba(0, 0, 0, 0.5)",
  },
} as const;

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
  const material = useColorScheme() === "dark" ? MATERIAL.dark : MATERIAL.light;
  const { visible } = props;
  const presence = useAnimatedStyle(() => ({
    opacity: matterSpring(visible ? 1 : 0, true),
    transform: [{ scale: reduced ? 1 : matterSpring(visible ? 1 : 0.9, false) }],
  }));
  return (
    <Animated.View
      pointerEvents={visible ? "auto" : "none"}
      style={[styles.frame, { boxShadow: material.shadow }, props.style, presence]}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt("Jump to latest message")}
        accessibilityElementsHidden={!visible}
        importantForAccessibility={visible ? "yes" : "no-hide-descendants"}
        onPress={props.onPress}
      >
        <GlassSurface interactive style={styles.circle}>
          <View
            pointerEvents="none"
            style={[styles.fill, { backgroundColor: material.veil, borderColor: material.rim }]}
          />
          <MSymbol name="arrow.down" size={17} weight="semibold" color="label" />
        </GlassSurface>
      </Pressable>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  frame: {
    width: MatterSpace.hit,
    height: MatterSpace.hit,
    borderRadius: MatterSpace.hit / 2,
  },
  circle: {
    width: MatterSpace.hit,
    height: MatterSpace.hit,
    borderRadius: MatterSpace.hit / 2,
    alignItems: "center",
    justifyContent: "center",
  },
  fill: {
    ...StyleSheet.absoluteFill,
    borderRadius: MatterSpace.hit / 2,
    borderWidth: StyleSheet.hairlineWidth,
  },
});
