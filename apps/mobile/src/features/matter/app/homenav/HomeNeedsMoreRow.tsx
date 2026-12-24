import { part, plural, useGT } from "gt-react-native";
import { useEffect, useState, type ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import Animated, {
  FadeIn,
  LinearTransition,
  ReduceMotion,
  useReducedMotion,
  withClamp,
  withSpring,
  type EntryAnimationsValues,
  type ExitAnimationsValues,
} from "react-native-reanimated";

import { DisclosureChevron } from "../chat/DisclosureChevron";
import { chatRowTextInset } from "../chats/ChatRow";
import { selectionHaptic } from "../ui/haptics";
import { MATTER_REDUCED_FADE_MS, MATTER_SPRING } from "../ui/motion";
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
/** Shutting starts once the copy that covers the leaving rows has mounted and drawn its icons. */
const COPY_MS = 50;

const REDUCED_IN = FadeIn.duration(MATTER_REDUCED_FADE_MS).reduceMotion(ReduceMotion.Never);

/*
 * The rows behind the fold stand still and are uncovered by the ones gliding off them, as a table's
 * cells are: a clipping window follows the glide's edge on the glide's own spring, and what it
 * holds moves the other way by as much. Both are layout animations, so they start in the commit
 * that moves the rows below, in the same frame. `-1` moves the window, `1` what is in it.
 */
type Side = -1 | 1;

/** Row `place` of `of`, uncovered from its top as the edge passes it. */
function uncovered(side: Side, place: number, of: number) {
  return ({ targetHeight }: EntryAnimationsValues) => {
    "worklet";
    const from = (place + 1) * targetHeight;
    const to = from - of * targetHeight;
    return {
      initialValues: { transform: [{ translateY: side * from }] },
      animations: {
        transform: [
          {
            translateY: withClamp(
              side === 1 ? { min: 0 } : { max: 0 },
              withSpring(side * to, MATTER_SPRING),
            ),
          },
        ],
      },
    };
  };
}

/** All of them as one block, covered from its foot. */
function covered(side: Side) {
  return ({ currentHeight }: ExitAnimationsValues) => {
    "worklet";
    return {
      initialValues: { transform: [{ translateY: 0 }] },
      animations: {
        transform: [{ translateY: withSpring(side * currentHeight, MATTER_SPRING) }],
      },
    };
  };
}
const WINDOW_OUT = covered(-1);
const ROWS_OUT = covered(1);

type Fold = "shut" | "opening" | "open" | "leaving" | "shutting";

/** Whether Home lists every chat that needs you: shut at launch, and a tap turns back either way. */
export function useHomeNeedsFold() {
  const [fold, setFold] = useState<Fold>("shut");
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the fold's next step is a moment in its motion, which only a timer reaches
  useEffect(() => {
    if (fold === "shut" || fold === "open") return;
    const timer = setTimeout(
      () => setFold(fold === "leaving" ? "shutting" : fold === "opening" ? "open" : "shut"),
      fold === "leaving" ? COPY_MS : GLIDE_MS,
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
    /** The rows are about to go, so the disclosure row draws the copy that is covered instead. */
    leaves: fold === "leaving",
    /**
     * The rows under the fold have to stay mounted: opening sends them past the list's draw
     * distance and shutting brings them back from there, and the list drops what lies beyond it.
     */
    holdsBelow: fold !== "shut",
    toggle: () => setFold(open ? "leaving" : fold === "leaving" ? "open" : "opening"),
  } as const;
}

/** A chat behind the fold, uncovered as the rows below glide off it. */
export function HomeFoldedRow(props: {
  readonly arrives: boolean;
  readonly place: number;
  readonly of: number;
  readonly children: ReactNode;
}) {
  const { arrives, place, of } = props;
  const reduced = useReducedMotion();
  const enters = (side: Side) =>
    !arrives
      ? undefined
      : !reduced
        ? uncovered(side, place, of)
        : side === 1
          ? REDUCED_IN
          : undefined;
  return (
    <Animated.View entering={enters(-1)} style={styles.window}>
      <Animated.View entering={enters(1)}>{props.children}</Animated.View>
    </Animated.View>
  );
}

/**
 * The rest of the chats that need you, behind one disclosure row. It keeps its place under the
 * three that show, so the tap that opened it folds it again.
 */
export function HomeNeedsMoreRow(props: {
  readonly count: number;
  readonly open: boolean;
  readonly margins: PageMargins;
  /** A copy of the rows about to go, over them; it is covered as it leaves. */
  readonly leaving: ReactNode;
  readonly onToggle: () => void;
}) {
  const gt = useGT();
  const reduced = useReducedMotion();
  const { count, open, margins, onToggle } = props;
  return (
    <View>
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
      {props.leaving && !reduced ? (
        <Animated.View
          accessibilityElementsHidden
          pointerEvents="none"
          exiting={WINDOW_OUT}
          style={[styles.window, styles.leaving]}
        >
          <Animated.View exiting={ROWS_OUT}>{props.leaving}</Animated.View>
        </Animated.View>
      ) : null}
    </View>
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
  window: { overflow: "hidden" },
  leaving: { position: "absolute", top: "100%", left: 0, right: 0 },
});
