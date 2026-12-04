import { createContext, use, useEffect, useLayoutEffect, useState, type ReactNode } from "react";
import { StyleSheet, View, type LayoutChangeEvent } from "react-native";
import Animated, {
  FadeIn,
  FadeOut,
  makeMutable,
  measure,
  ReduceMotion,
  runOnJS,
  runOnUI,
  useAnimatedReaction,
  useAnimatedRef,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withSpring,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";

import { withSteadyClock, type SteadyFollower } from "../ui/steadyClock";
import { MATTER_REDUCED_FADE_MS, MATTER_SPRING, useMatterMotion } from "./chatMotion";

const NOT_MEASURED = -1;
/** How long a leaving shell's content takes to fade while its height springs shut. */
const FADE_OUT_MS = 160;
const FADE_IN_MS = 240;
/** The fastest the transcript moves, in points per second: a long height change glides at it. */
const SHELL_MAX_SPEED = 1100;
const SPRING_MAX_MS = 1200;
/** How long the room below the rows waits for the turn's next row to grow into it. */
const ROOM_PAUSE_MS = 1200;

/**
 * The spring for height changes of `distance` in all. A critically damped spring peaks near
 * 3 × distance / duration, so a longer change takes longer and none moves faster than
 * SHELL_MAX_SPEED, up to a cap so following the end never trails far behind.
 */
function shellSpring(distance: number) {
  "worklet";
  const glide = (3000 * Math.abs(distance)) / SHELL_MAX_SPEED;
  return {
    duration: Math.min(SPRING_MAX_MS, Math.max(MATTER_SPRING.duration, glide)),
    dampingRatio: MATTER_SPRING.dampingRatio,
    reduceMotion: ReduceMotion.Never,
  };
}

type ShellSpring = ReturnType<typeof shellSpring>;

const commitStarts: Array<() => void> = [];

/**
 * Runs `start` in the task after the current one, once React Native has handed this commit's
 * views to UIKit, so a spring it starts doesn't share its first frames with their mount. One
 * commit's starts run together, so their springs still begin in the same frame.
 */
export function afterCommitMount(start: () => void) {
  if (commitStarts.push(start) > 1) return;
  setTimeout(() => {
    for (const run of commitStarts.splice(0)) run();
  }, 0);
}

/**
 * The room below the rows, taking `share` of every step of a spring heading to `to`: it moves by
 * the spring's own steps in the same frame, so however their springs overlap, the rows above stay
 * exactly still.
 */
function roomFollower(end: ChatEndState, share: number, to: number): SteadyFollower {
  "worklet";
  return {
    step: (delta) => {
      end.room.value -= share * delta;
    },
    // Cut short, the rest of its change never reaches the room.
    cut: (current) => {
      end.roomGoal.value -= share * (current - to);
    },
  };
}

/**
 * Where the reader is, kept on the UI thread by the transcript's scroll handler. A shell reads it
 * the moment it starts to shrink, in the same worklet that starts the spring.
 */
export interface ChatEndState {
  /** The reader follows the end: rows above it move, the end holds still. */
  readonly pinned: SharedValue<boolean>;
  readonly dragging: SharedValue<boolean>;
  readonly scrollY: SharedValue<number>;
  readonly insetBottom: SharedValue<number>;
  /** Bumped to drop every hold at once (a drag begins, a jump to the end). */
  readonly epoch: SharedValue<number>;
  /** Room below the end the running holds have claimed, so two never claim the same room. */
  readonly holding: SharedValue<number>;
  /** False while a chat opens: its rows lay out free, following their content as it settles. */
  readonly settled: SharedValue<boolean>;
  /** Room below the rows that cards shut while the turn ran (`ChatRoom`); moved by linked springs. */
  readonly room: SharedValue<number>;
  /** What `room` comes to once the springs moving it land. */
  readonly roomGoal: SharedValue<number>;
  /** The room's release, springing from the room it shuts to nothing; its hold keeps the end still. */
  readonly release: ChatShellMotion;
  /** Height changes made this frame, which start together next frame (`inFrame`). */
  readonly frameDistance: SharedValue<number>;
  readonly framePending: SharedValue<number>;
}

export function makeChatEndState(): ChatEndState {
  return {
    pinned: makeMutable(true),
    dragging: makeMutable(false),
    scrollY: makeMutable(0),
    insetBottom: makeMutable(0),
    epoch: makeMutable(0),
    holding: makeMutable(0),
    settled: makeMutable(false),
    room: makeMutable(0),
    roomGoal: makeMutable(0),
    release: makeShellMotion(0),
    frameDistance: makeMutable(0),
    framePending: makeMutable(0),
  };
}

export const ChatEndContext = createContext<ChatEndState | null>(null);

/**
 * Lists a shell's hold with the transcript, which draws every hold after its end marker; returns
 * the unlisting.
 */
export const ChatTailsContext = createContext<((motion: ChatShellMotion) => () => void) | null>(
  null,
);

/**
 * One shell's height and the hold that keeps the end still while it shrinks. A shell's own view
 * and its tail (after the end, `ChatShellTail`) read only these, which one worklet writes
 * together, so both land in the same commit.
 */
export interface ChatShellMotion {
  readonly height: SharedValue<number>;
  /** Height plus tail while a shrink at the pinned end holds the content's size; 0 when free. */
  readonly held: SharedValue<number>;
  /** How much of the hold may sit below the end before the content no longer scrolls. */
  readonly budget: SharedValue<number>;
  /** The part of the transcript's room below the end (`holding`) this hold took. */
  readonly claim: SharedValue<number>;
  readonly epoch: SharedValue<number>;
}

/** A shell's motion starting at `height`; unmeasured by default, following its content. */
export function makeShellMotion(height = NOT_MEASURED): ChatShellMotion {
  return {
    height: makeMutable(height),
    held: makeMutable(0),
    budget: makeMutable(0),
    claim: makeMutable(0),
    epoch: makeMutable(0),
  };
}

/**
 * Starts a hold as `motion` shrinks from `from` while the reader is pinned to the end. UIKit
 * clamps the offset as the content shrinks and the list's anchor moves it again, so a shrink at
 * the end would scroll twice its size; the tail keeps the content's size while the anchor moves
 * the rows, and leaves once the shrink is done, below the end where nobody sees it go.
 */
function holdForShrink(motion: ChatShellMotion, end: ChatEndState, from: number, to: number) {
  "worklet";
  if (to >= from || !end.pinned.value || end.dragging.value) return;
  if (motion.held.value > 0 && motion.epoch.value === end.epoch.value) return;
  const budget = end.scrollY.value - end.insetBottom.value - end.holding.value;
  if (budget <= 0) return;
  motion.budget.value = budget;
  motion.claim.value = Math.min(budget, from - to);
  motion.epoch.value = end.epoch.value;
  motion.held.value = from;
  end.holding.value += motion.claim.value;
}

/** Drops a hold a frame after its last step, once the anchor has moved the rows for that step. */
function releaseHold(motion: ChatShellMotion, end: ChatEndState) {
  "worklet";
  if (motion.held.value <= 0) return;
  requestAnimationFrame(() => {
    if (motion.held.value <= 0) return;
    if (motion.epoch.value === end.epoch.value) {
      end.holding.value = Math.max(0, end.holding.value - motion.claim.value);
    }
    motion.held.value = 0;
  });
}

/**
 * Starts a height change next frame, on one spring sized by every change made this frame: a turn's
 * folds, its status row and the room shutting together move as one, no faster than one alone.
 */
function inFrame(end: ChatEndState, distance: number, start: (spring: ShellSpring) => void) {
  "worklet";
  end.frameDistance.value += Math.abs(distance);
  end.framePending.value += 1;
  requestAnimationFrame(() => {
    const spring = shellSpring(end.frameDistance.value);
    end.framePending.value -= 1;
    if (end.framePending.value === 0) end.frameDistance.value = 0;
    start(spring);
  });
}

/** Sets a height at once; a shrink at the pinned end holds for one frame. */
export function snapShell(motion: ChatShellMotion, end: ChatEndState, to: number) {
  "worklet";
  const from = motion.height.value;
  if (from !== NOT_MEASURED) holdForShrink(motion, end, from, to);
  motion.height.value = to;
  releaseHold(motion, end);
}

/**
 * How much of a shell's change the room below the rows takes while the reader is at the end: all
 * of a card's shrink, and as much of a growth as the room holds. Never beside a hold of the shell's
 * own, whose tail counts on the shell alone.
 */
function roomShare(
  end: ChatEndState,
  motion: ChatShellMotion,
  from: number,
  to: number,
  leavesRoom: boolean,
) {
  "worklet";
  const holds = motion.held.value > 0 && motion.epoch.value === end.epoch.value;
  if (!end.pinned.value || end.dragging.value || holds) return 0;
  if (to < from) return leavesRoom ? 1 : 0;
  const room = end.roomGoal.value;
  return room > 0 ? Math.min(1, room / (to - from)) : 0;
}

/** Shuts the room below the rows: the rows above move down into it as one. */
export function releaseRoom(end: ChatEndState) {
  "worklet";
  const room = end.roomGoal.value;
  const motion = end.release;
  if (room <= 0 || motion.height.value > 0) return;
  end.roomGoal.value = 0;
  motion.height.value = room;
  holdForShrink(motion, end, room, 0);
  inFrame(end, room, (spring) => {
    motion.height.value = withSteadyClock(
      withSpring(0, spring, (finished) => {
        if (finished) releaseHold(motion, end);
      }),
      roomFollower(end, -1, 0),
    );
  });
}

/**
 * Below the rows, the room a card left as it shut while the turn ran: the turn's next rows grow
 * into it and the rows above stay put, instead of dropping as the card shuts and climbing back as
 * the reply arrives. Room nothing grows into shuts after a pause, or as the turn ends.
 */
export function ChatRoom(props: { readonly end: ChatEndState }) {
  const { end } = props;
  const register = use(ChatTailsContext);
  const [changes, setChanges] = useState(0);
  const changed = () => setChanges((count) => count + 1);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- lists the release's hold with the transcript, which draws it after the end marker
  useEffect(() => register?.(end.release), [register, end]);
  useAnimatedReaction(
    () => (end.release.height.value > 0 ? 0 : end.roomGoal.value),
    (room, previous) => {
      if (room > 0 && room !== previous) runOnJS(changed)();
    },
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a timer: room nothing grew into shuts once the turn has paused
  useEffect(() => {
    if (changes === 0) return;
    const timer = setTimeout(() => runOnUI(releaseRoom)(end), ROOM_PAUSE_MS);
    return () => clearTimeout(timer);
  }, [changes, end]);
  const style = useAnimatedStyle(() => ({ height: Math.max(0, end.room.value) }));
  return <Animated.View collapsable={false} style={style} />;
}

/**
 * The room a shrinking shell holds below the end. It sits after the transcript's end marker, so
 * the anchor that keeps the end still never sees it.
 */
export function ChatShellTail(props: { readonly motion: ChatShellMotion }) {
  const end = use(ChatEndContext);
  const { motion } = props;
  const style = useAnimatedStyle(() => {
    const shrunk = motion.held.value - Math.max(0, motion.height.value);
    const live =
      motion.held.value > 0 &&
      end !== null &&
      motion.epoch.value === end.epoch.value &&
      shrunk > 0 &&
      shrunk <= motion.budget.value;
    return { height: live ? shrunk : 0 };
  });
  return <Animated.View collapsable={false} style={style} />;
}

/**
 * A transcript row's height, sprung on the UI thread to its content's. Its content lays out free
 * of it, top-aligned, so a growing reply is revealed downward and a leaving row is clipped as it
 * shuts. Closed, it springs to nothing while its content fades; Reduce Motion fades and snaps.
 */
export function ChatShell(props: {
  readonly open?: boolean;
  /** Grows open and fades in: a row that arrived while the chat showed. */
  readonly appear?: boolean;
  /** A card while the turn runs: shutting at the end, it leaves its room for the turn's next rows. */
  readonly leavesRoom?: boolean;
  /** Runs once a closed shell has shut, so the caller can unmount it. */
  readonly onClosed?: () => void;
  readonly children: ReactNode;
}) {
  const { reduced } = useMatterMotion();
  const end = use(ChatEndContext);
  const register = use(ChatTailsContext);
  const { onClosed } = props;
  const leavesRoom = props.leavesRoom === true;
  const open = props.open ?? true;
  const [startsHidden] = useState(() => props.appear === true || !open);
  const [motion] = useState(() => makeShellMotion(startsHidden ? 0 : NOT_MEASURED));
  const content = useSharedValue(NOT_MEASURED);
  const contentRef = useAnimatedRef<Animated.View>();
  const goal = useSharedValue(NOT_MEASURED);
  const shown = useSharedValue(startsHidden ? 0 : 1);
  const target = useSharedValue(open ? 1 : 0);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- lists this shell's hold with the transcript, which draws it after the end marker
  useEffect(() => register?.(motion), [register, motion]);
  // Once the chat has settled, a row that laid out free holds its height, so its changes spring.
  useAnimatedReaction(
    () => end !== null && end.settled.get(),
    (settled) => {
      if (!settled || motion.height.get() !== NOT_MEASURED) return;
      const box = measure(contentRef);
      if (box === null) return;
      const height = Math.ceil(box.height);
      content.set(height);
      goal.set(height);
      motion.height.set(height);
    },
  );

  const settle = (natural: number, isOpen: boolean) => {
    "worklet";
    const to = isOpen ? natural : 0;
    const fade = isOpen ? 1 : 0;
    if (shown.get() !== fade) {
      shown.set(
        withTiming(fade, {
          duration: reduced ? MATTER_REDUCED_FADE_MS : isOpen ? FADE_IN_MS : FADE_OUT_MS,
          reduceMotion: ReduceMotion.Never,
        }),
      );
    }
    if (goal.get() === to) return;
    goal.set(to);
    const from = motion.height.get();
    // While a chat opens, its rows lay out free and follow their content as it settles.
    if (from === NOT_MEASURED && isOpen && end !== null && !end.settled.get()) return;
    if (from === NOT_MEASURED || end === null) {
      if (end === null) motion.height.set(to);
      else snapShell(motion, end, to);
      if (!isOpen && onClosed) runOnJS(onClosed)();
      return;
    }
    if (reduced) {
      holdForShrink(motion, end, from, to);
      // The fade plays first; the height then takes its size in one step.
      motion.height.set(
        withDelay(
          isOpen ? 0 : MATTER_REDUCED_FADE_MS,
          withTiming(to, { duration: 0, reduceMotion: ReduceMotion.Never }, (finished) => {
            if (!finished) return;
            releaseHold(motion, end);
            if (!isOpen && onClosed) runOnJS(onClosed)();
          }),
          ReduceMotion.Never,
        ),
      );
      return;
    }
    inFrame(end, to - from, (spring) => {
      // Read as the spring starts: a spring it takes over from has moved on a frame since.
      const start = motion.height.get();
      const share = roomShare(end, motion, start, to, leavesRoom);
      if (share > 0) end.roomGoal.set(end.roomGoal.get() + share * (start - to));
      else holdForShrink(motion, end, start, to);
      motion.height.set(
        withSteadyClock(
          withSpring(to, spring, (finished) => {
            if (!finished) return;
            releaseHold(motion, end);
            if (!isOpen && onClosed) runOnJS(onClosed)();
          }),
          share > 0 ? roomFollower(end, share, to) : undefined,
        ),
      );
    });
  };

  // Mounting or closing, the shell reads its content's committed layout on the UI thread with the
  // rest of its commit, not a layout event later: rows that change in one commit (a fold shutting
  // as the reply arrives) start their springs in the same frame, so the rows above move one way.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- starts the native height's spring from the commit's layout
  useLayoutEffect(() => {
    afterCommitMount(() =>
      runOnUI((isOpen: boolean) => {
        "worklet";
        const changed = target.get() !== (isOpen ? 1 : 0);
        target.set(isOpen ? 1 : 0);
        if (content.get() === NOT_MEASURED) {
          const box = measure(contentRef);
          if (box === null) return;
          content.set(Math.ceil(box.height));
        } else if (!changed) {
          return;
        }
        settle(content.get(), isOpen);
      })(open),
    );
  }, [open, content, target, contentRef, settle]);

  const handleLayout = (event: LayoutChangeEvent) => {
    const natural = Math.ceil(event.nativeEvent.layout.height);
    runOnUI((measured: number) => {
      "worklet";
      if (measured === content.get()) return;
      content.set(measured);
      settle(measured, target.get() === 1);
    })(natural);
  };

  const clip = useAnimatedStyle(() => {
    const height = motion.height.get();
    return height === NOT_MEASURED
      ? { opacity: shown.get() }
      : { height: Math.max(0, height), opacity: shown.get() };
  });
  // Inside a clip shorter than itself the content would be laid out squashed, so once the clip
  // has a height of its own the content lays out free of it, in the same frame.
  const free = useAnimatedStyle(() =>
    motion.height.get() === NOT_MEASURED
      ? { position: "relative" }
      : { position: "absolute", top: 0, left: 0, right: 0 },
  );
  return (
    <Animated.View collapsable={false} style={[styles.clip, clip]}>
      <Animated.View ref={contentRef} style={free} onLayout={handleLayout}>
        {props.children}
      </Animated.View>
    </Animated.View>
  );
}

/**
 * What a fold shows while open. Opening, it joins the row and fades in as the row's shell springs
 * open over it. Closing, it leaves the row's layout where it stood and fades while the shell
 * springs shut over it, so the fade and the fold play together.
 */
export function ChatFoldBody(props: { readonly open: boolean; readonly children: ReactNode }) {
  const { reduced } = useMatterMotion();
  const { open } = props;
  const [mounted, setMounted] = useState(open);
  const [top, setTop] = useState(0);
  if (open && !mounted) setMounted(true);
  const shown = useSharedValue(open ? 1 : 0);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drives the fold's native fade; it unmounts once faded out
  useEffect(() => {
    if (!mounted) return;
    shown.value = withTiming(
      open ? 1 : 0,
      {
        duration: reduced ? MATTER_REDUCED_FADE_MS : open ? FADE_IN_MS : FADE_OUT_MS,
        reduceMotion: ReduceMotion.Never,
      },
      (finished) => {
        if (finished && !open) runOnJS(setMounted)(false);
      },
    );
  }, [open, mounted, reduced, shown, setMounted]);
  const style = useAnimatedStyle(() => ({ opacity: shown.value }));
  if (!mounted) return null;
  return (
    <Animated.View
      style={[style, open ? null : [styles.leaving, { top }]]}
      onLayout={open ? (event) => setTop(event.nativeEvent.layout.y) : undefined}
    >
      {props.children}
    </Animated.View>
  );
}

const SWAP_IN = FadeIn.delay(60).duration(220).reduceMotion(ReduceMotion.Never);
const SWAP_IN_REDUCED = FadeIn.duration(MATTER_REDUCED_FADE_MS).reduceMotion(ReduceMotion.Never);
const SWAP_OUT = FadeOut.duration(140).reduceMotion(ReduceMotion.Never);
const SWAP_OUT_REDUCED = FadeOut.duration(MATTER_REDUCED_FADE_MS).reduceMotion(ReduceMotion.Never);

/**
 * Cross-fades `children` when `swapKey` changes (a request answered). The leaving content keeps
 * its place while it fades; the row's shell springs to the new content's height around both.
 */
export function ChatSwap(props: { readonly swapKey: string; readonly children: ReactNode }) {
  const { reduced } = useMatterMotion();
  const [first] = useState(props.swapKey);
  const swapped = props.swapKey !== first;
  return (
    <View>
      <Animated.View
        key={props.swapKey}
        {...(swapped ? { entering: reduced ? SWAP_IN_REDUCED : SWAP_IN } : {})}
        exiting={reduced ? SWAP_OUT_REDUCED : SWAP_OUT}
      >
        {props.children}
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  clip: { overflow: "hidden" },
  leaving: { position: "absolute", left: 0, right: 0 },
});
