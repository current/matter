import { useEffect, type ReactNode } from "react";
import { StyleSheet, useWindowDimensions, View } from "react-native";
import Animated, {
  cancelAnimation,
  Easing,
  ReduceMotion,
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";

import type { StatusTextOverProps } from "./MatterStatusText";

const SUBHEADLINE = 15;
// Steps from the words' ink to the full one. Each is a copy of the words cut to a window that moves.
const STEPS = [1, 2, 3, 4, 5];
// The clock counts points and starts over only after hours, far past any turn.
const RUN = 10_000_000;

/** The band: its speed, how far it reaches ahead of its centre and behind, and one pass, in points. */
export interface GlintBand {
  readonly speed: number;
  readonly ahead: number;
  readonly behind: number;
  /** The same for every phrase, so new words never change the glint's pace or place. */
  readonly pass: number;
}

/** The Mac's live glint (shimmer.css, status-text.css), in ems of a subheadline. */
export function LiveGlint(props: StatusTextOverProps) {
  const em = SUBHEADLINE * useWindowDimensions().fontScale;
  return (
    <Glint
      {...props}
      band={{ speed: 12.8 * em, ahead: 1.95 * em, behind: 2.65 * em, pass: 32 * em }}
    />
  );
}

export function Glint(props: StatusTextOverProps & { readonly band: GlintBand }) {
  const { width } = props;
  const { ahead, behind, pass, speed } = props.band;
  const run = useSharedValue(0);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- runs the glint's UI-thread loop for as long as the words are up
  useEffect(() => {
    run.set(
      withTiming(RUN, {
        duration: (RUN / speed) * 1000,
        easing: Easing.linear,
        reduceMotion: ReduceMotion.Never,
      }),
    );
    return () => cancelAnimation(run);
  }, [run, speed]);
  const centre = useDerivedValue(() => (run.get() % pass) - ahead);
  return STEPS.map((step) => (
    <GlintStep key={step} step={step} centre={centre} width={width} ahead={ahead} behind={behind}>
      {props.children}
    </GlintStep>
  ));
}

function GlintStep(props: {
  readonly step: number;
  readonly centre: SharedValue<number>;
  readonly width: number;
  readonly ahead: number;
  readonly behind: number;
  readonly children: ReactNode;
}) {
  const { step, centre } = props;
  const count = STEPS.length;
  // The windows nest: the widest starts the ramp and the narrowest finishes it at the centre.
  const reach = 1 - (step - 0.5) / count;
  const behind = props.behind * reach;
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
          { width: behind + props.ahead * reach, opacity: 1 / (count - step + 1) },
          cut,
        ]}
      >
        <Animated.View style={[{ width: props.width }, hold]}>{props.children}</Animated.View>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  clip: { overflow: "hidden" },
  window: { position: "absolute", top: 0, bottom: 0, left: 0, overflow: "hidden" },
});
