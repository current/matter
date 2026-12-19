import { StyleSheet, View } from "react-native";
import Animated, {
  useAnimatedStyle,
  useDerivedValue,
  type DerivedValue,
} from "react-native-reanimated";

import { MENU_GLYPH_BOX, menuGlyphProgress } from "./menuGlyph";

const STROKE = 1.45;
const LINE_Y = [3.1, 10, 16.9] as const;
const LEFT = 2.25;
const LONG = 17.75;
const SHORT = 9.8;
const BAR_X = 2.5;
const BAR_TOP = 3;
const BAR_BOTTOM = 17;
const TIP_X = 8.5;
const SHAFT_END = 18;
const HEAD = 4;

const BAR_BASE = LONG - LEFT + STROKE;
const SHAFT_BASE = LONG - LEFT + STROKE;
const LOWER_BASE = SHORT - LEFT + STROKE;
const ARM_BASE = HEAD * Math.SQRT2 + STROKE;

function mix(a: number, b: number, t: number) {
  "worklet";
  return a + (b - a) * t;
}

function segmentTransform(ax: number, ay: number, bx: number, by: number, baseWidth: number) {
  "worklet";
  const cx = (ax + bx) / 2;
  const cy = (ay + by) / 2;
  const dx = bx - ax;
  const dy = by - ay;
  const length = Math.hypot(dx, dy) + STROKE;
  const angle = (Math.atan2(dy, dx) * 180) / Math.PI;
  return [
    { translateX: cx - baseWidth / 2 },
    { translateY: cy - STROKE / 2 },
    { rotate: `${angle}deg` },
    { scaleX: length / baseWidth },
  ] as const;
}

/**
 * The menu glyph drawn from the drawer's own offset as GPU-composited strokes, so it bends from
 * "≡" into "|←" at 120Hz via transforms only (zero per-frame SVG path reparsing). Reduce Motion
 * swaps the two shapes halfway instead.
 */
export function MenuMorphGlyph(props: {
  readonly offset: DerivedValue<number>;
  readonly width: number;
  readonly reducedMotion: boolean;
  readonly color: string;
}) {
  const { offset, width, reducedMotion } = props;
  const progress = useDerivedValue(() => {
    const open = width > 0 ? Math.min(1, Math.max(0, offset.get() / width)) : 0;
    return reducedMotion ? (open < 0.5 ? 0 : 1) : menuGlyphProgress(open);
  });

  const barStyle = useAnimatedStyle(() => {
    const t = progress.get();
    return {
      transform: segmentTransform(
        mix(LEFT, BAR_X, t),
        mix(LINE_Y[0], BAR_BOTTOM, t),
        mix(LONG, BAR_X, t),
        mix(LINE_Y[0], BAR_TOP, t),
        BAR_BASE,
      ),
    };
  });

  const shaftStyle = useAnimatedStyle(() => {
    const t = progress.get();
    return {
      transform: segmentTransform(
        mix(LEFT, TIP_X, t),
        LINE_Y[1],
        mix(LONG, SHAFT_END, t),
        LINE_Y[1],
        SHAFT_BASE,
      ),
    };
  });

  const lowerStyle = useAnimatedStyle(() => {
    const t = progress.get();
    return {
      transform: segmentTransform(
        mix(LEFT, TIP_X, t),
        mix(LINE_Y[2], LINE_Y[1], t),
        mix(SHORT, TIP_X + HEAD * 1.5, t),
        mix(LINE_Y[2], LINE_Y[1], t),
        LOWER_BASE,
      ),
    };
  });

  const upperArmStyle = useAnimatedStyle(() => {
    const t = progress.get();
    const tipX = mix(LEFT, TIP_X, t);
    const grow = Math.min(1, Math.max(0, (t - 0.2) / 0.8));
    const arm = HEAD * grow * grow * (3 - 2 * grow);
    if (arm <= 0.05) {
      return {
        opacity: 0,
        transform: [
          { translateX: tipX - ARM_BASE / 2 },
          { translateY: LINE_Y[1] - STROKE / 2 },
          { rotate: "-45deg" },
          { scaleX: 0.001 },
        ],
      };
    }
    return {
      opacity: Math.min(1, arm / 0.5),
      transform: segmentTransform(tipX, LINE_Y[1], tipX + arm, LINE_Y[1] - arm, ARM_BASE),
    };
  });

  const lowerArmStyle = useAnimatedStyle(() => {
    const t = progress.get();
    const tipX = mix(LEFT, TIP_X, t);
    const grow = Math.min(1, Math.max(0, (t - 0.2) / 0.8));
    const arm = HEAD * grow * grow * (3 - 2 * grow);
    if (arm <= 0.05) {
      return {
        opacity: 0,
        transform: [
          { translateX: tipX - ARM_BASE / 2 },
          { translateY: LINE_Y[1] - STROKE / 2 },
          { rotate: "45deg" },
          { scaleX: 0.001 },
        ],
      };
    }
    return {
      opacity: Math.min(1, arm / 0.5),
      transform: segmentTransform(tipX, LINE_Y[1], tipX + arm, LINE_Y[1] + arm, ARM_BASE),
    };
  });

  const fill = { backgroundColor: props.color };

  return (
    <View style={styles.box}>
      <Animated.View style={[styles.stroke, { width: BAR_BASE }, fill, barStyle]} />
      <Animated.View style={[styles.stroke, { width: SHAFT_BASE }, fill, shaftStyle]} />
      <Animated.View style={[styles.stroke, { width: LOWER_BASE }, fill, lowerStyle]} />
      <Animated.View style={[styles.stroke, { width: ARM_BASE }, fill, upperArmStyle]} />
      <Animated.View style={[styles.stroke, { width: ARM_BASE }, fill, lowerArmStyle]} />
    </View>
  );
}

const styles = StyleSheet.create({
  box: { width: MENU_GLYPH_BOX, height: MENU_GLYPH_BOX },
  stroke: {
    position: "absolute",
    left: 0,
    top: 0,
    height: STROKE,
    borderRadius: STROKE / 2,
  },
});
