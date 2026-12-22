import { useEffect, useState, type ReactNode } from "react";
import { StyleSheet, View, type ColorValue } from "react-native";
import Animated, {
  cancelAnimation,
  Easing,
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";

import { MText } from "../../ui/MText";
import { useMatterMotion } from "../chatMotion";

/** The glint's speed, and how far its dark reaches ahead of its centre and trails behind it. */
const GLINT_SPEED = 260;
const GLINT_AHEAD = 40;
const GLINT_BEHIND = 80;
// Steps from the grey to the full ink. Each is a copy of the words cut to a window that moves.
const GLINT_STEPS = [1, 2, 3, 4, 5];

/** The working line: grey words a dark glint keeps crossing. Reduce Motion holds them grey. */
export function StageGlint(props: {
  readonly text: string;
  readonly color: ColorValue;
  readonly glint: ColorValue;
}) {
  const { reduced } = useMatterMotion();
  const [width, setWidth] = useState(0);
  const centre = useSharedValue(-GLINT_AHEAD);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- runs the glint's UI-thread loop for as long as the words are up
  useEffect(() => {
    if (reduced || width === 0) return;
    const distance = width + GLINT_AHEAD + GLINT_BEHIND;
    centre.set(-GLINT_AHEAD);
    centre.set(
      withRepeat(
        withTiming(width + GLINT_BEHIND, {
          duration: (distance / GLINT_SPEED) * 1000,
          easing: Easing.linear,
          reduceMotion: ReduceMotion.Never,
        }),
        -1,
        false,
      ),
    );
    return () => cancelAnimation(centre);
  }, [centre, reduced, width]);
  return (
    <View style={styles.line} onLayout={(event) => setWidth(event.nativeEvent.layout.width)}>
      <MText numberOfLines={1} style={[styles.words, { color: props.color }]}>
        {props.text}
      </MText>
      {reduced || width === 0
        ? null
        : GLINT_STEPS.map((step) => (
            <GlintStep key={step} step={step} centre={centre} width={width}>
              <MText numberOfLines={1} style={[styles.words, { width, color: props.glint }]}>
                {props.text}
              </MText>
            </GlintStep>
          ))}
    </View>
  );
}

function GlintStep(props: {
  readonly step: number;
  readonly centre: SharedValue<number>;
  readonly width: number;
  readonly children: ReactNode;
}) {
  const { step, centre } = props;
  const count = GLINT_STEPS.length;
  // The windows nest: the widest starts the ramp and the narrowest finishes it at the centre.
  const reach = 1 - (step - 0.5) / count;
  const behind = GLINT_BEHIND * reach;
  const cut = useAnimatedStyle(() => ({
    transform: [{ translateX: centre.get() - behind }],
  }));
  const hold = useAnimatedStyle(() => ({
    transform: [{ translateX: behind - centre.get() }],
  }));
  return (
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.clip]}>
      <Animated.View
        style={[
          styles.window,
          // Over the steps below it, each adds an equal share of the ink.
          { width: behind + GLINT_AHEAD * reach, opacity: 1 / (count - step + 1) },
          cut,
        ]}
      >
        <Animated.View style={[{ width: props.width }, hold]}>{props.children}</Animated.View>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  line: { flexShrink: 1 },
  words: { fontSize: 17, lineHeight: 24, includeFontPadding: false },
  clip: { overflow: "hidden" },
  window: { position: "absolute", top: 0, bottom: 0, left: 0, overflow: "hidden" },
});
