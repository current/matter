import type { ReactNode } from "react";
import { StyleSheet, type StyleProp, type View, type ViewStyle } from "react-native";
import Animated, {
  useAnimatedRef,
  useAnimatedStyle,
  useSharedValue,
  type AnimatedRef,
} from "react-native-reanimated";

import { useSlidePart, type SlideFill, type SlideShift } from "../chatSlideTable";

/**
 * What wraps in a row of the flat Duo's stage: a reply's block, a sent bubble's words, a card. As
 * the sidebar slides it keeps the wrap the slide ends at and only moves: a line it gains is
 * uncovered at its foot, and its bubble's edge cuts it at the bubble's own inset.
 */
export function StageBlock(props: {
  readonly gap?: number;
  /** The words' own layout. */
  readonly style?: StyleProp<ViewStyle>;
  readonly children: ReactNode;
}) {
  const view = useAnimatedRef<View>();
  const shift = useSharedValue<SlideShift | null>(null);
  useSlidePart({ kind: "words", view, shift });
  const outer = useAnimatedStyle(() => {
    const at = shift.get();
    return { transform: [{ translateX: at?.x ?? 0 }, { translateY: at?.y ?? 0 }] };
  });
  const inner = useAnimatedStyle(() => {
    const at = shift.get();
    return { transform: [{ translateX: at?.innerX ?? 0 }, { translateY: at?.innerY ?? 0 }] };
  });
  return (
    <Animated.View
      ref={view}
      collapsable={false}
      style={[styles.block, props.gap ? { marginTop: props.gap } : null, outer]}
    >
      <Animated.View collapsable={false} style={[props.style, inner]}>
        {props.children}
      </Animated.View>
    </Animated.View>
  );
}

/** What follows a bubble in its row: it rides the bubble's foot. */
export function StageFollow(props: { readonly children: ReactNode }) {
  const view = useAnimatedRef<View>();
  const shift = useSharedValue<SlideShift | null>(null);
  useSlidePart({ kind: "after", view, shift });
  const style = useAnimatedStyle(() => ({ transform: [{ translateY: shift.get()?.y ?? 0 }] }));
  return (
    <Animated.View ref={view} collapsable={false} style={style}>
      {props.children}
    </Animated.View>
  );
}

const CORNERS = ["TopLeft", "TopRight", "BottomLeft", "BottomRight"] as const;

/**
 * A bubble's fill, behind its words. At rest it is one view; while the bubble's size is on the way
 * it is pieces that only move: a cell for each corner, so no corner stretches, and two bands
 * between them.
 */
export function StageFill(props: {
  /** The bubble, laid out at the size the slide ends at. */
  readonly bubble: AnimatedRef<View>;
  /** The pane's edge the bubble hugs. */
  readonly side: "leading" | "trailing";
  /** The text is so large that bubbles take the whole column. */
  readonly whole: boolean;
  readonly color: string;
  readonly corners: ViewStyle;
}) {
  const { bubble, side, whole, corners } = props;
  const fill = useSharedValue<SlideFill | null>(null);
  useSlidePart({ kind: "fill", view: bubble, fill, side, whole });
  const rest = useAnimatedStyle(() => ({ opacity: fill.get() === null ? 1 : 0 }));
  const pieces = useAnimatedStyle(() => ({ display: fill.get() === null ? "none" : "flex" }));
  const backgroundColor = props.color;
  return (
    <>
      <Animated.View
        pointerEvents="none"
        style={[StyleSheet.absoluteFill, styles.curve, corners, { backgroundColor }, rest]}
      />
      <Animated.View pointerEvents="none" style={[styles.pieces, pieces]}>
        <FillBand fill={fill} color={backgroundColor} upright />
        <FillBand fill={fill} color={backgroundColor} upright={false} />
        {CORNERS.map((corner) => (
          <FillCorner
            key={corner}
            fill={fill}
            color={backgroundColor}
            corner={corner}
            radius={corners[`border${corner}Radius`] ?? corners.borderRadius}
          />
        ))}
      </Animated.View>
    </>
  );
}

function cornerRadius(
  corner: (typeof CORNERS)[number],
  radius: ViewStyle["borderRadius"],
): ViewStyle {
  return { [`border${corner}Radius`]: radius };
}

type FillValue = ReturnType<typeof useSharedValue<SlideFill | null>>;

function FillCorner(props: {
  readonly fill: FillValue;
  readonly color: string;
  readonly corner: (typeof CORNERS)[number];
  readonly radius: ViewStyle["borderRadius"];
}) {
  const { fill, corner } = props;
  const right = corner.endsWith("Right");
  const bottom = corner.startsWith("Bottom");
  const size = useAnimatedStyle(() => {
    const cell = fill.get()?.corner ?? 0;
    return { width: cell, height: cell };
  });
  const place = useAnimatedStyle(() => {
    const at = fill.get();
    if (at === null) return { transform: [{ translateX: 0 }, { translateY: 0 }] };
    return {
      transform: [
        { translateX: right ? at.right - at.corner : at.left },
        { translateY: bottom ? at.bottom - at.corner : 0 },
      ],
    };
  });
  return (
    <Animated.View
      style={[
        styles.piece,
        styles.curve,
        { backgroundColor: props.color },
        cornerRadius(corner, props.radius),
        size,
        place,
      ]}
    />
  );
}

/** A band's own size, which its transform scales. */
const BAND = 100;

/** The fill between the corners' cells, a point under them so no seam shows. */
function FillBand(props: {
  readonly fill: FillValue;
  readonly color: string;
  readonly upright: boolean;
}) {
  const { fill, upright } = props;
  const place = useAnimatedStyle(() => {
    const at = fill.get() ?? { left: 0, right: 0, bottom: 0, corner: 0 };
    const inset = Math.max(0, at.corner - 1);
    const left = upright ? at.left + inset : at.left;
    const right = upright ? at.right - inset : at.right;
    const top = upright ? 0 : inset;
    const bottom = upright ? at.bottom : at.bottom - inset;
    return {
      transform: [
        { translateX: (left + right - BAND) / 2 },
        { translateY: (top + bottom - BAND) / 2 },
        { scaleX: Math.max(0, right - left) / BAND },
        { scaleY: Math.max(0, bottom - top) / BAND },
      ],
    };
  });
  return (
    <Animated.View style={[styles.piece, styles.band, { backgroundColor: props.color }, place]} />
  );
}

const styles = StyleSheet.create({
  block: { overflow: "hidden" },
  curve: { borderCurve: "continuous" },
  pieces: { position: "absolute", top: 0, left: 0 },
  piece: { position: "absolute", top: 0, left: 0 },
  band: { width: BAND, height: BAND },
});
