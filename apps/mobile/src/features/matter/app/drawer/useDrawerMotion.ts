import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { KeyboardController } from "react-native-keyboard-controller";
import {
  runOnJS,
  useAnimatedReaction,
  useReducedMotion,
  useSharedValue,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";
import { runOnUISync } from "react-native-worklets";

import { withSteadyClock } from "../ui/steadyClock";

import { createDrawerReveal, DRAWER_REDUCED_TIMING, withTapSpring } from "./drawerMotion";

/** The tap's spring to `target`, on a steady clock: a page mounting as it starts waits it out. */
function tapSettle(target: number, reducedMotion: boolean, done?: () => void): number {
  "worklet";
  return withSteadyClock(
    reducedMotion ? withTiming(target, DRAWER_REDUCED_TIMING, done) : withTapSpring(target, done),
  );
}

/** Whether any part of the drawer shows, on the JS thread. */
export interface DrawerReveal {
  readonly get: () => boolean;
  readonly subscribe: (listener: () => void) => () => void;
  /** A commit that shows the drawer has mounted: a tap's open may start moving. */
  readonly mounted: () => void;
}

export interface DrawerMotion {
  /** The phone's drawer under the page, or the pinned sidebar folding to its icon rail. */
  readonly kind: "drawer" | "sidebar";
  readonly offset: SharedValue<number>;
  readonly width: number;
  readonly reducedMotion: boolean;
  readonly open: () => void;
  readonly close: () => void;
  /**
   * Closes once the commit in progress has mounted, so the page that slides back is the one it
   * drew. For layout effects: Reanimated's own queue would wait out the JS work after the commit.
   */
  readonly closeAfterMount: () => void;
  readonly toggle: () => void;
  /** Counts the taps that send it, so a touch that caught it mid-way yields to one since. */
  readonly taps?: SharedValue<number>;
  /** The drawer's, which a tap shows before it moves; without one, readers follow `offset`. */
  readonly reveal?: DrawerReveal;
}

const noReveal = () => false;
const noSubscribe = () => () => undefined;

/**
 * Whether any part of the drawer shows: the page stops taking touches and VoiceOver moves to it.
 * Readers subscribe themselves: the shell around every page never renders for it.
 */
export function useDrawerRevealed(motion: DrawerMotion | null): boolean {
  const reveal = motion?.reveal ?? null;
  const offset = reveal === null ? (motion?.offset ?? null) : null;
  const [moved, setMoved] = useState(false);
  useAnimatedReaction(
    () => offset !== null && offset.get() > 0.5,
    (now, before) => {
      if (now !== before) runOnJS(setMoved)(now);
    },
    [offset],
  );
  const shown = useSyncExternalStore(reveal?.subscribe ?? noSubscribe, reveal?.get ?? noReveal);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- starts a tap's slide on the UI thread once the commit that shows the drawer has mounted
  useLayoutEffect(() => {
    if (shown) reveal?.mounted();
  }, [shown, reveal]);
  return reveal === null ? moved : shown;
}

/** Opens and closes the drawer from buttons; drags drive `offset` directly. */
export function useDrawerMotion(offset: SharedValue<number>, width: number): DrawerMotion {
  const reducedMotion = useReducedMotion();
  const openWidth = useRef(width);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- holds an open drawer at its new width (rotation, text size); the offset lives on the UI thread
  useEffect(() => {
    if (Math.abs(offset.get() - openWidth.current) < 0.5) offset.set(width);
    openWidth.current = width;
  }, [offset, width]);
  const [reveal] = useState(createDrawerReveal);
  const setMoved = reveal.setMoved;
  useAnimatedReaction(
    () => offset.get() > 0.5,
    (now, before) => {
      if (now !== before) runOnJS(setMoved)(now);
    },
  );
  // Where the last tap sent the drawer, until it gets there or a drag takes it over: a second tap
  // turns it back on its way, on whichever side of halfway it is.
  const heading = useRef<{ readonly open: boolean } | null>(null);
  const taps = useSharedValue(0);
  const tapCount = useRef(0);
  const settle = (open: boolean) => {
    tapCount.current += 1;
    taps.set(tapCount.current);
    const sent = { open };
    heading.current = sent;
    const ended = () => {
      if (heading.current === sent) heading.current = null;
    };
    const target = open ? width : 0;
    const done = () => {
      "worklet";
      runOnJS(ended)();
    };
    if (open) void KeyboardController.dismiss();
    if (open && !reveal.get()) {
      reveal.open(() =>
        runOnUISync(() => {
          "worklet";
          requestAnimationFrame(() => offset.set(tapSettle(target, reducedMotion, done)));
        }),
      );
      return;
    }
    reveal.cancel();
    offset.set(tapSettle(target, reducedMotion, done));
  };
  return {
    kind: "drawer",
    offset,
    width,
    reducedMotion,
    open: () => settle(true),
    close: () => settle(false),
    closeAfterMount: () => {
      reveal.cancel();
      runOnUISync(() => {
        "worklet";
        requestAnimationFrame(() => offset.set(tapSettle(0, reducedMotion)));
      });
    },
    toggle: () => settle(!(heading.current?.open ?? offset.get() >= width / 2)),
    taps,
    reveal,
  };
}
