import { useRef, type ReactNode } from "react";
import { StyleSheet, type ViewStyle } from "react-native";
import Animated, { useAnimatedStyle, useSharedValue } from "react-native-reanimated";

import type { ChatSlide } from "../chatSlide";
import { BOT_BUBBLE_INSET_X } from "./BotChatContext";
import { duoStageBubbleMax } from "./duoStage";

/** Wider than any pane: a wrapped reply fills whatever its bubble may take. */
const WRAPPED = 1e6;

/**
 * A reply's fill on the flat Duo in landscape. The words inside wrap once, for the width the
 * sidebar's slide ends at; the fill moves between the two widths with the sidebar and cuts them at
 * the bubble's own inset.
 */
export function useStageBubble(text: string) {
  const natural = useSharedValue(0);
  // A one-line reply that wraps in the narrow pane keeps its line's width, so the way back ends on it.
  const line = useRef({ text, width: 0 });
  const measured = (width: number, max: number) => {
    if (line.current.text !== text) line.current = { text, width: 0 };
    if (width < max - 1) line.current.width = width;
    natural.set(width < max - 1 ? width : line.current.width > max ? line.current.width : WRAPPED);
  };
  return { natural, measured };
}

export function StageBubble(props: {
  readonly slide: ChatSlide;
  readonly natural: ReturnType<typeof useStageBubble>["natural"];
  /** The text is so large that bubbles take the whole column. */
  readonly whole: boolean;
  readonly fill: string;
  readonly corners: ViewStyle | null;
  readonly children: ReactNode;
}) {
  const { natural, whole, fill } = props;
  const { visible, pane } = props.slide;
  // At rest the bubble inside draws alone, so the menu's lift leaves no fill behind it.
  const box = useAnimatedStyle(() => {
    const max = duoStageBubbleMax(visible.get(), whole);
    return {
      maxWidth: max,
      minWidth: Math.min(natural.get(), max),
      backgroundColor: Math.abs(visible.get() - pane) > 0.5 ? fill : "transparent",
    };
  });
  const inset = useAnimatedStyle(() => ({
    opacity: Math.abs(visible.get() - pane) > 0.5 ? 1 : 0,
  }));
  return (
    <Animated.View style={[styles.box, props.corners, box]}>
      {props.children}
      <Animated.View
        pointerEvents="none"
        style={[styles.inset, { backgroundColor: fill }, inset]}
      />
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  // A row that scrolls measures what it holds free of its own width, so the fill's width moving
  // never wraps the words again. It clips them all the same.
  box: {
    alignSelf: "flex-start",
    flexDirection: "row",
    alignItems: "flex-start",
    overflow: "scroll",
    borderCurve: "continuous",
  },
  inset: { position: "absolute", top: 0, bottom: 0, right: 0, width: BOT_BUBBLE_INSET_X },
});
