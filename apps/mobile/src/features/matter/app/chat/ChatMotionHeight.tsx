import { useEffect, useState, type ReactNode } from "react";
import { StyleSheet, type LayoutChangeEvent, type StyleProp, type ViewStyle } from "react-native";
import Animated, {
  Easing,
  FadeIn,
  FadeOut,
  ReduceMotion,
  runOnJS,
  runOnUI,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withDelay,
  withTiming,
  type EntryExitAnimationFunction,
} from "react-native-reanimated";

import { CHAT_FOLLOW_MS, useChatFollow } from "./ChatFollowEnd";
import { MATTER_REDUCED_FADE_MS, MATTER_SPRING, useMatterMotion } from "./chatMotion";

const NOT_MEASURED = -1;
/**
 * How long a new row or an opening fold waits before it fades in: the list first glides the rows
 * below clear of it, or scrolls it up out from under the status line.
 */
const FOLD_IN_DELAY_MS = 90;

/**
 * Springs its own height to its content's on the UI thread; closed, it springs to nothing and
 * fades (Reduce Motion: the height snaps, the fade plays). Only for views outside the list (the
 * status lane): the list places its rows from JS, a frame behind a height animated here.
 */
export function ChatMotionHeight(props: {
  readonly open?: boolean;
  readonly appear?: boolean;
  /** Runs once a fold has finished, so the caller can unmount what it hid. */
  readonly onClosed?: () => void;
  readonly style?: StyleProp<ViewStyle>;
  readonly children: ReactNode;
}) {
  const { reduced } = useMatterMotion();
  const open = props.open ?? true;
  const [startsHidden] = useState(() => props.appear === true || !open);
  const content = useSharedValue(NOT_MEASURED);
  const height = useSharedValue(startsHidden ? 0 : NOT_MEASURED);
  const shown = useSharedValue(startsHidden ? 0 : 1);
  const target = useSharedValue(open ? 1 : 0);
  /** Where the height is headed, so a repeated layout or render never restarts its spring. */
  const goal = useSharedValue(NOT_MEASURED);
  const fadeGoal = useSharedValue(startsHidden ? 0 : 1);
  const { onClosed } = props;

  const settle = (natural: number, isOpen: boolean) => {
    "worklet";
    const to = isOpen ? natural : 0;
    if (height.value === NOT_MEASURED || reduced) {
      goal.value = to;
      height.value = to;
    } else if (goal.value !== to) {
      goal.value = to;
      height.value = withSpring(
        to,
        { ...MATTER_SPRING, reduceMotion: ReduceMotion.Never },
        (finished) => {
          if (finished && !isOpen && onClosed) runOnJS(onClosed)();
        },
      );
    }
    const fade = isOpen ? 1 : 0;
    if (fadeGoal.value !== fade) {
      fadeGoal.value = fade;
      shown.value = withTiming(
        fade,
        {
          duration: reduced ? MATTER_REDUCED_FADE_MS : isOpen ? 260 : 160,
          reduceMotion: ReduceMotion.Never,
        },
        // Under Reduce Motion the height snaps, so the fold ends with its fade.
        (finished) => {
          if (finished && reduced && !isOpen && onClosed) runOnJS(onClosed)();
        },
      );
    }
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a fold changes the native height's target without a new layout
  useEffect(() => {
    if (target.get() === (open ? 1 : 0)) return;
    runOnUI((isOpen: boolean) => {
      "worklet";
      target.value = isOpen ? 1 : 0;
      if (content.value !== NOT_MEASURED) settle(content.value, isOpen);
    })(open);
  }, [open, content, target, settle]);

  const handleLayout = (event: LayoutChangeEvent) => {
    const natural = Math.ceil(event.nativeEvent.layout.height);
    runOnUI((measured: number) => {
      "worklet";
      if (measured === content.value) return;
      content.value = measured;
      settle(measured, target.value === 1);
    })(natural);
  };

  const style = useAnimatedStyle(() =>
    height.value === NOT_MEASURED
      ? { opacity: shown.value }
      : { height: height.value, opacity: shown.value },
  );
  // Inside a clip shorter than itself the content would be laid out squashed, so once the clip
  // has a height of its own the content lays out free of it, in the same frame.
  const free = useAnimatedStyle(() =>
    height.value === NOT_MEASURED
      ? { position: "relative" }
      : { position: "absolute", top: 0, left: 0, right: 0 },
  );

  return (
    <Animated.View style={[styles.clip, props.style, style]}>
      <Animated.View style={free} onLayout={handleLayout}>
        {props.children}
      </Animated.View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  clip: { overflow: "hidden" },
});

/**
 * A list row that is new when it mounts rises a few points into place as it fades in; one
 * scrolled back into view draws plain. Rows keep their real height from the first frame: the
 * list glides the rows around them on the UI thread (`itemLayoutAnimation`), which a height
 * animated inside a row would outrun.
 */
export function ChatEnterRow(props: { readonly enter: boolean; readonly children: ReactNode }) {
  const { reduced } = useMatterMotion();
  const [enter] = useState(props.enter);
  if (!enter) return props.children;
  return <Animated.View entering={reduced ? ENTER_REDUCED : ENTER}>{props.children}</Animated.View>;
}

/**
 * A row that leaves the list once it has faded out (a folding group's steps): it keeps its
 * height while it fades, then the list glides the rows below it up.
 */
export function ChatFadeRow(props: {
  readonly enter: boolean;
  readonly open: boolean;
  readonly children: ReactNode;
}) {
  const { reduced } = useMatterMotion();
  const shown = useSharedValue(1);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drives the native fade as the row is told it is leaving
  useEffect(() => {
    shown.value = withTiming(props.open ? 1 : 0, {
      duration: reduced ? MATTER_REDUCED_FADE_MS : props.open ? 200 : ROW_FADE_OUT_MS,
      reduceMotion: ReduceMotion.Never,
    });
  }, [props.open, reduced, shown]);
  const style = useAnimatedStyle(() => ({ opacity: shown.value }));
  return (
    <Animated.View style={style}>
      <ChatEnterRow enter={props.enter}>{props.children}</ChatEnterRow>
    </Animated.View>
  );
}

/** How long a leaving row takes to fade before the list closes the gap. */
export const ROW_FADE_OUT_MS = 140;

const ENTER: EntryExitAnimationFunction = () => {
  "worklet";
  const fade = { duration: 220, easing: Easing.out(Easing.quad), reduceMotion: ReduceMotion.Never };
  return {
    initialValues: { opacity: 0, transform: [{ translateY: 8 }] },
    animations: {
      opacity: withDelay(FOLD_IN_DELAY_MS, withTiming(1, fade)),
      transform: [
        {
          translateY: withDelay(
            FOLD_IN_DELAY_MS,
            withSpring(0, { ...MATTER_SPRING, reduceMotion: ReduceMotion.Never }),
          ),
        },
      ],
    },
  };
};
const ENTER_REDUCED = FadeIn.duration(MATTER_REDUCED_FADE_MS).reduceMotion(ReduceMotion.Never);

/**
 * What a fold shows while open: it fades in at its full height (the list glides the rows below
 * down), and on closing fades out before it leaves, so the rows below glide up into its place.
 */
export function ChatFoldBody(props: { readonly open: boolean; readonly children: ReactNode }) {
  const { reduced } = useMatterMotion();
  const { open } = props;
  const [mounted, setMounted] = useState(open);
  if (open && !mounted) setMounted(true);
  const shown = useSharedValue(open ? 1 : 0);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drives the fold's native fade; it unmounts once faded out
  useEffect(() => {
    if (!mounted) return;
    const fade = withTiming(
      open ? 1 : 0,
      {
        duration: reduced ? MATTER_REDUCED_FADE_MS : open ? 220 : ROW_FADE_OUT_MS,
        reduceMotion: ReduceMotion.Never,
      },
      (finished) => {
        if (finished && !open) runOnJS(setMounted)(false);
      },
    );
    // Opening, it waits for the rows below to glide clear, so it never draws over them.
    shown.value = open && !reduced ? withDelay(FOLD_IN_DELAY_MS, fade) : fade;
  }, [open, mounted, reduced, shown, setMounted]);
  const style = useAnimatedStyle(() => ({ opacity: shown.value }));
  if (!mounted) return null;
  return <Animated.View style={style}>{props.children}</Animated.View>;
}

// The new content waits for the old to have mostly faded, so the two never read as one.
const SWAP_IN = FadeIn.delay(100).duration(200).reduceMotion(ReduceMotion.Never);
const SWAP_IN_REDUCED = FadeIn.duration(MATTER_REDUCED_FADE_MS).reduceMotion(ReduceMotion.Never);
const SWAP_OUT = FadeOut.duration(130).reduceMotion(ReduceMotion.Never);
const SWAP_OUT_REDUCED = FadeOut.duration(MATTER_REDUCED_FADE_MS).reduceMotion(ReduceMotion.Never);

/**
 * Cross-fades `children` when `swapKey` changes (a request answered). A shrinking card keeps its
 * height while the list glides back over the room it gives up, then drops it unseen: shrinking
 * at the end at once would have UIKit clamp the scroll in one jump.
 */
export function ChatSwap(props: { readonly swapKey: string; readonly children: ReactNode }) {
  const { reduced } = useMatterMotion();
  const releaseEnd = useChatFollow()?.releaseEnd ?? null;
  const [first] = useState(props.swapKey);
  const swapped = props.swapKey !== first;
  const height = useSharedValue(NOT_MEASURED);

  const handleLayout = (event: LayoutChangeEvent) => {
    runOnUI((next: number) => {
      "worklet";
      const current = height.get();
      if (current === NOT_MEASURED || next >= current || releaseEnd === null) {
        height.set(next);
      } else if (releaseEnd(current - next)) {
        height.set(withDelay(CHAT_FOLLOW_MS, withTiming(next, { duration: 0 })));
      } else {
        height.set(next);
      }
    })(Math.ceil(event.nativeEvent.layout.height));
  };
  const clip = useAnimatedStyle(() =>
    height.get() === NOT_MEASURED ? {} : { height: height.get() },
  );
  const free = useAnimatedStyle(() =>
    height.get() === NOT_MEASURED
      ? { position: "relative" }
      : { position: "absolute", top: 0, left: 0, right: 0 },
  );

  return (
    <Animated.View style={[styles.clip, clip]}>
      <Animated.View style={free} onLayout={handleLayout}>
        <Animated.View
          key={props.swapKey}
          {...(swapped ? { entering: reduced ? SWAP_IN_REDUCED : SWAP_IN } : {})}
          exiting={reduced ? SWAP_OUT_REDUCED : SWAP_OUT}
        >
          {props.children}
        </Animated.View>
      </Animated.View>
    </Animated.View>
  );
}
