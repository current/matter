import { use, useRef, type ReactNode } from "react";
import { StyleSheet, useWindowDimensions, View, type ViewStyle } from "react-native";
import Animated, {
  measure,
  useAnimatedReaction,
  useAnimatedRef,
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
  type AnimatedRef,
} from "react-native-reanimated";

import {
  ChatEndContext,
  keepReadingLine,
  offerListAnchor,
  offerReadingAnchor,
} from "../ChatMotionHeight";
import type { ChatSlide } from "../chatSlide";
import { BOT_BUBBLE_INSET_X } from "./BotChatContext";
import { duoStageBubbleMax } from "./duoStage";

/** Wider than any pane: a wrapped reply fills whatever its bubble may take. */
const WRAPPED = 1e6;

/** Taller than any sent message. */
export const SENT_SLACK = 20_000;

/** What a row's content measures laid out for one pane, and the pane's width it draws whole at. */
interface PaneSize {
  readonly pane: number;
  readonly at: number;
  readonly width: number;
  readonly height: number;
}

/**
 * A row's size as the sidebar slides: its words wrap once, for the width the slide ends at, and its
 * size follows the pane's edge from the old wrap's, so a slide turned back retraces it. `content`
 * is a view the row already has, since XCTest can't read a tree much deeper than this one.
 */
function useSlideSize(slide: ChatSlide, content: AnimatedRef<View>, blocks = false) {
  const end = use(ChatEndContext);
  // The wrap the slide leaves, held from before the render that rewraps, and the one before it.
  const left = useSharedValue<PaneSize | null>(null);
  const before = useSharedValue<PaneSize | null>(null);
  // Where the pane stood as the new wrap landed: a finger can have moved it by then.
  const landed = useSharedValue<number | null>(null);
  // The height drawn last, and where the row stood as the slide began.
  const drawn = useSharedValue({ height: 0, top: 0 });
  const { pane, visible } = slide;
  const screen = useWindowDimensions().height;
  /** The size to draw at; null at rest and off the screen, when the content's own is it. */
  const size = useDerivedValue(() => {
    const held = left.get();
    if (held === null) return null;
    const earlier = before.get();
    let from: PaneSize | null = held;
    let to = held;
    if (held.pane === pane) {
      from = earlier;
    } else {
      const edge = visible.get();
      if (Math.abs(edge - pane) < 0.5) return null;
      const box = measure(content);
      if (box !== null) {
        const back = earlier !== null && earlier.pane === pane;
        to = { pane, at: back ? earlier.at : pane, width: box.width, height: box.height };
        if (earlier === null) {
          if (landed.get() === null) landed.set(edge);
          from = { ...held, at: landed.get() ?? edge };
        }
      }
    }
    if (from === null || from.pane === to.pane || Math.abs(to.at - from.at) < 1) return to;
    const way = (visible.get() - from.at) / (to.at - from.at);
    const share = Math.min(1, Math.max(0, way));
    return {
      pane,
      width: from.width + (to.width - from.width) * share,
      height: from.height + (to.height - from.height) * share,
    };
  });
  useAnimatedReaction(
    () => end?.relayout.get() ?? 0,
    (now, last) => {
      if (last === null || now === last) return;
      const box = measure(content);
      if (box === null) return;
      if (end !== null && !blocks) offerReadingAnchor(end, content, box.pageY);
      const held = left.get();
      drawn.set({ height: size.get()?.height ?? box.height, top: box.pageY });
      if (held !== null && held.pane === pane) return;
      // Off the screen nothing is held, so a long chat costs a slide no more than a short one. For a
      // reader scrolled up the list's anchor can be a tall reply's top, well above the page.
      const over = end?.pinned.get() === false ? end.scroll.get()?.over : undefined;
      if (end !== null && over) offerListAnchor(end, over, box.pageY, box.pageY + box.height);
      if (box.pageY + box.height < -(over ? over * 2 : screen / 2) || box.pageY > screen * 1.5) {
        left.set(null);
        return;
      }
      const earlier = before.get();
      before.set(
        held === null || Math.abs(visible.get() - pane) < 0.5
          ? null
          : { ...held, at: landed.get() ?? held.at },
      );
      landed.set(null);
      left.set({
        pane,
        at: earlier !== null && earlier.pane === pane ? earlier.at : pane,
        width: box.width,
        height: box.height,
      });
    },
  );
  useAnimatedReaction(
    () => end?.settled.get() !== false,
    (settled, last) => {
      if (!settled || last !== false) return;
      left.set(null);
      before.set(null);
      landed.set(null);
    },
  );
  useAnimatedReaction(
    () => size.get()?.height ?? null,
    (height) => {
      if (height === null || end === null || blocks) return;
      const { height: last, top } = drawn.get();
      drawn.set({ height, top });
      keepReadingLine(end, top, height - last);
    },
  );
  return size;
}

/**
 * A reply's fill on the flat Duo in landscape. The words inside wrap once, for the width the
 * sidebar's slide ends at; the fill's width moves with the sidebar and cuts them at the bubble's
 * own inset, and its height is its blocks' (`StageBlock`).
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
  readonly content: AnimatedRef<View>;
  readonly natural: ReturnType<typeof useStageBubble>["natural"];
  /** The text is so large that bubbles take the whole column. */
  readonly whole: boolean;
  readonly fill: string;
  readonly corners: ViewStyle | null;
  readonly children: ReactNode;
}) {
  const { natural, whole, fill } = props;
  const { pane, visible } = props.slide;
  // Its blocks already keep a scrolled-up reader's line, so the bubble must not count twice.
  const size = useSlideSize(props.slide, props.content, true);
  // At rest the bubble inside draws alone, so the menu's lift leaves no fill behind it.
  const box = useAnimatedStyle(() => {
    const drawn = size.get();
    const max = duoStageBubbleMax(drawn === null ? pane : visible.get(), whole);
    return {
      maxWidth: max,
      minWidth: Math.min(natural.get(), max),
      backgroundColor: drawn === null ? "transparent" : fill,
    };
  });
  const inset = useAnimatedStyle(() => ({ opacity: size.get() === null ? 0 : 1 }));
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

/** The same for the reader's own bubble, which keeps to the pane's trailing edge. */
export function StageSentBubble(props: {
  readonly slide: ChatSlide;
  readonly content: AnimatedRef<View>;
  readonly fill: string;
  readonly corners: ViewStyle;
  readonly children: ReactNode;
}) {
  const { fill } = props;
  const size = useSlideSize(props.slide, props.content);
  const box = useAnimatedStyle(() => {
    const drawn = size.get();
    return {
      width: drawn === null ? ("auto" as const) : drawn.width,
      height: drawn === null ? ("auto" as const) : drawn.height,
      backgroundColor: drawn === null ? "transparent" : fill,
    };
  });
  return (
    <Animated.View style={[styles.box, styles.sent, props.corners, box]}>
      {props.children}
    </Animated.View>
  );
}

/** One block of a reply: a line it gains is uncovered at its foot, and one it loses closes there. */
export function StageBlock(props: {
  readonly slide: ChatSlide;
  readonly gap: number;
  readonly children: ReactNode;
}) {
  const content = useAnimatedRef<View>();
  const size = useSlideSize(props.slide, content);
  const box = useAnimatedStyle(() => ({ height: size.get()?.height ?? ("auto" as const) }));
  return (
    <Animated.View style={[styles.row, { marginTop: props.gap }, box]}>
      <View ref={content} collapsable={false}>
        {props.children}
      </View>
    </Animated.View>
  );
}

/** Any other row of the stage: its height moves with the slide, over content already rewrapped. */
export function StageSlideRow(props: {
  readonly slide: ChatSlide;
  readonly content: AnimatedRef<View>;
  readonly children: ReactNode;
}) {
  const size = useSlideSize(props.slide, props.content);
  const box = useAnimatedStyle(() => ({ height: size.get()?.height ?? ("auto" as const) }));
  return <Animated.View style={[styles.row, box]}>{props.children}</Animated.View>;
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
  sent: { alignSelf: "flex-end", justifyContent: "flex-end" },
  inset: { position: "absolute", top: 0, bottom: 0, right: 0, width: BOT_BUBBLE_INSET_X },
  // Likewise a column that scrolls, for the height.
  row: { overflow: "scroll" },
});
