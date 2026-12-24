import { part, plural, useGT } from "gt-react-native";
import { useEffect, useState, type ReactNode } from "react";
import { Pressable, StyleSheet } from "react-native";
import Animated, {
  LinearTransition,
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";

import { DisclosureChevron } from "../chat/DisclosureChevron";
import { chatRowTextInset } from "../chats/ChatRow";
import { selectionHaptic } from "../ui/haptics";
import { MATTER_FADE, MATTER_SPRING } from "../ui/motion";
import { MATTER_STATE_INK } from "../ui/MStateMark";
import { MText } from "../ui/MText";
import { MatterSpace, type PageMargins } from "../ui/tokens";

/**
 * The rows under the fold glide to their new places as it opens or shuts. The list takes a
 * transition for good, so at rest it holds one that builds none and every other change lands at once.
 */
const GLIDE = LinearTransition.springify()
  .duration(MATTER_SPRING.duration)
  .dampingRatio(MATTER_SPRING.dampingRatio)
  .reduceMotion(ReduceMotion.System);
const AT_REST = { build: () => undefined } as unknown as typeof GLIDE;
/** The spring settles in one and a half times its duration. */
const GLIDE_MS = MATTER_SPRING.duration * 1.5 + 75;
/** Shutting, the rows below follow once the leaving ones are nearly gone. */
const LEAVE_MS = 100;

type Fold = "shut" | "opening" | "open" | "leaving" | "shutting";

/** Whether Home lists every chat that needs you: shut at launch, and a tap turns back either way. */
export function useHomeNeedsFold() {
  const [fold, setFold] = useState<Fold>("shut");
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the fold's next step is a moment in its motion, which only a timer reaches
  useEffect(() => {
    if (fold === "shut" || fold === "open") return;
    const timer = setTimeout(
      () => setFold(fold === "leaving" ? "shutting" : fold === "opening" ? "open" : "shut"),
      fold === "leaving" ? LEAVE_MS : GLIDE_MS,
    );
    return () => clearTimeout(timer);
  }, [fold]);
  const open = fold === "opening" || fold === "open";
  return {
    /** What the row says. */
    open,
    /** Whether the rows behind it are in the list. */
    lists: open || fold === "leaving",
    layout: fold === "opening" || fold === "shutting" ? GLIDE : AT_REST,
    arrives: fold === "opening",
    toggle: () => setFold(open ? "leaving" : fold === "leaving" ? "open" : "opening"),
  } as const;
}

/** A chat behind the fold: it fades in as the rows below make room, and out before they close it. */
export function HomeFoldedRow(props: {
  readonly arrives: boolean;
  readonly leaves: boolean;
  readonly children: ReactNode;
}) {
  const { leaves } = props;
  const [arrives] = useState(props.arrives);
  const shown = useSharedValue(arrives ? 0 : 1);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- starts a native fade
  useEffect(() => {
    shown.set(withTiming(leaves ? 0 : 1, MATTER_FADE));
  }, [leaves, shown]);
  const style = useAnimatedStyle(() => ({ opacity: shown.get() }));
  return <Animated.View style={style}>{props.children}</Animated.View>;
}

/**
 * The rest of the chats that need you, behind one disclosure row. It keeps its place under the
 * three that show, so the tap that opened it folds it again.
 */
export function HomeNeedsMoreRow(props: {
  readonly count: number;
  readonly open: boolean;
  readonly margins: PageMargins;
  readonly onToggle: () => void;
}) {
  const gt = useGT();
  const { count, open, margins, onToggle } = props;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ expanded: open }}
      onPress={() => {
        selectionHaptic();
        onToggle();
      }}
      style={({ pressed }) => [
        styles.row,
        {
          paddingLeft: chatRowTextInset(margins.left),
          paddingRight: margins.right,
          opacity: pressed ? 0.6 : 1,
        },
      ]}
    >
      <MText
        variant="subheadline"
        weight="500"
        color={open ? "secondaryInk" : MATTER_STATE_INK.needs}
        style={styles.words}
      >
        {open
          ? gt`Show less`
          : gt`${plural(
              { count },
              {
                one: part`${{ count }} more needs you`,
                other: part`${{ count }} more need you`,
              },
            )}`}
      </MText>
      <DisclosureChevron open={open} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    minHeight: MatterSpace.hit,
    paddingVertical: 11,
  },
  words: { flex: 1 },
});
