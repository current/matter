import { requireNativeView, requireOptionalNativeModule } from "expo";
import { useEffect, useLayoutEffect, useMemo, useState, type ReactNode } from "react";
import {
  StyleSheet,
  useColorScheme,
  useWindowDimensions,
  View,
  type ColorValue,
  type ViewProps,
} from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import {
  KeyboardController,
  useReanimatedKeyboardAnimation,
} from "react-native-keyboard-controller";
import Animated, {
  cancelAnimation,
  makeMutable,
  runOnJS,
  runOnUI,
  useAnimatedReaction,
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
  withSpring,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";
import {
  SafeAreaInsetsContext,
  useSafeAreaFrame,
  useSafeAreaInsets,
} from "react-native-safe-area-context";

import {
  NativeColumnSlidingContext,
  useNativeLayoutMetrics,
} from "../../../../native/native-layout-metrics";
import { holdPostureCover, settledUnderPostureCover } from "../../../../native/posture-cover";
import { useChatGround } from "../chat/chatColors";
import { PageContentWidthContext } from "../navigation/shellChrome";
import {
  useSidebarFolded,
  useSidebarFoldStart,
  type SidebarFoldSource,
} from "../navigation/sidebarFold";
import { afterCommitMount } from "../chat/ChatMotionHeight";
import { afterChatPageDrawn, CHAT_DRAW_LIMIT_MS } from "../chat/chatOpening";
import { BarTrailingReserveContext } from "../../../../native/header-shell-items";
import { useShellPalette } from "../navigation/shellPalette";
import { GlassOpaqueContext } from "../ui/GlassSurface";
import { withSteadyClock } from "../ui/steadyClock";
import { MatterColors, MatterSpace, useLayoutMargin } from "../ui/tokens";
import {
  DRAWER_REDUCED_TIMING,
  DRAWER_TAP_SPRING,
  SIDEBAR_OMEGA,
  withTapSpring,
  drawerDragOffset,
  drawerReleaseSpring,
  drawerSettlesOpen,
} from "./drawerMotion";
import { useDrawerRevealed, type DrawerMotion, type useDrawerMotion } from "./useDrawerMotion";

const SidebarTransition = requireOptionalNativeModule<{
  readonly ViewPrototypes?: { readonly T3NativeControls_SidebarTransition?: unknown };
}>("T3NativeControls")?.ViewPrototypes?.T3NativeControls_SidebarTransition
  ? requireNativeView<ViewProps>("T3NativeControls", "SidebarTransition")
  : null;

function SidebarPreviousFrame({
  edge,
  from,
}: {
  readonly edge: SharedValue<number>;
  readonly from: number;
}) {
  const style = useAnimatedStyle(() => ({ opacity: edge.get() === from ? 1 : 0 }));
  return SidebarTransition ? (
    <Animated.View
      pointerEvents="none"
      accessibilityElementsHidden
      style={[StyleSheet.absoluteFill, style]}
    >
      <SidebarTransition style={styles.fill} />
    </Animated.View>
  ) : null;
}

const dismissKeyboard = () => void KeyboardController.dismiss();
/** How far in from the leading edge a section's page starts its drag. */
const EDGE_WIDTH = 24;

/** The sidebar beside the page. */
export interface DrawerSplit {
  /** The sidebar's width unfolded, where the page starts. */
  readonly sidebar: number;
  /** Its width folded: its icon rail, or nothing where it folds away. */
  readonly rest: number;
  /** Its fold, where it folds. Read here, so a fold renders this and its readers, not the shell. */
  readonly folds: SidebarFoldSource | null;
  /**
   * Half a half-open book's crease, which the sidebar ends in the middle of. Its band (UIKit's
   * division region, margins included) stands in for each side's own margin on the crease.
   */
  readonly fold: number;
  /** The shown page's ground, which its half of the crease takes. */
  readonly ground: ColorValue;
  /** A hairline parts the page from the sidebar, where their grounds are the same grey. */
  readonly line: boolean;
  /**
   * Upright, the fold the page's drags and its toggle drive: a drag follows the finger and hands its
   * speed to the fold's spring. Pinned or folding to its rail, none.
   */
  readonly motion: DrawerMotion | null;
  /** Where on the shut page a drag opens it, as the phone's drawer: open, the whole page closes it. */
  readonly drags: "page" | "edge" | "none";
  /** The page's toggle where the page rests, in the page: a second tap there while it slides turns it back. */
  readonly toggle: { readonly left: number; readonly top: number };
}

/**
 * Sleeve's push-reveal: the page slides aside over the drawer, following a drag 1:1 and springing
 * on with its speed. Home opens it with a drag anywhere, a section's first page only from its
 * leading edge (its rows keep their gestures), and never while typing. The strip left on screen
 * and a drag on the drawer close it.
 */
export function PushRevealDrawer(props: {
  readonly motion: ReturnType<typeof useDrawerMotion>;
  readonly drawer: ReactNode;
  readonly children: ReactNode;
  readonly closeLabel: string;
  readonly dragOpens: "page" | "edge" | "none";
  /**
   * The sidebar beside the page, in the same tree, so unfolding or turning never remounts the page.
   * A width change slides the page's edge. Its rows rewrap once, as an unfold starts or a fold
   * settles, at the narrower width (`PageSlideLayout`), so none ever reaches the bar.
   */
  readonly split: DrawerSplit | null;
  /** Where the page starts beside the sidebar; the shell's menu glyph follows it. */
  readonly edge: SharedValue<number>;
  /** The page's corners as it slides aside: the display's own. */
  readonly radius: number;
  /**
   * The Duo's vertical bar beside the shell. UIKit moves a page's bar items into it only when the
   * page's view meets that window edge, so the page reaches under it. On the right the sliding
   * page passes under a cover of its ground; on the left it slides the bar's width further.
   */
  readonly rail: {
    readonly side: "left" | "right";
    readonly width: number;
    readonly color: ColorValue;
  } | null;
  /**
   * The full sidebar sliding over the page, which stays put: folded beside the Duo's vertical bar,
   * which keeps the page's bar items only while the page meets its edge. `motion` drives it in
   * place of the page.
   */
  readonly overlay: ReactNode | null;
  /** Opens or shuts the upright sidebar: the same function every render, as the drags are made once. */
  readonly foldUpright: (open: boolean, start: "tap" | "gesture") => void;
  readonly noteSidebarDrag: (dragged: boolean) => void;
}) {
  const { offset, width, reducedMotion, close } = props.motion;
  const revealed = useDrawerRevealed(props.motion);
  const { edge } = props;
  const palette = useShellPalette();
  const ground = useChatGround().hex;
  const insets = useSafeAreaInsets();
  const shellFrame = useSafeAreaFrame();
  const shellWidth = shellFrame.width;
  const split = props.split;
  const splitting = split !== null;
  // Without a drawer (Tab Bar), beside the sidebar or under one sliding over it the page never
  // moves, so it needs no corners or shadow of its own.
  const overlaying = props.overlay !== null;
  const slides = props.drawer !== null && !splitting && !overlaying;
  const radius = slides ? props.radius : 0;
  const under = props.rail?.side === "right" ? props.rail.width : 0;
  const before = props.rail?.side === "left" ? props.rail.width : 0;
  // The travel includes the left bar the page starts under; the drawer is the rest.
  const lead = slides ? before : 0;
  const drawerWidth = width - lead;
  // The pan is made once; what it reads that can change (rotation, Reduce Motion) it reads here.
  const travel = useDerivedValue(() => width);
  const reduced = useDerivedValue(() => reducedMotion);
  const opensOnDrag = props.dragOpens;
  const dragOpens = useDerivedValue(() => opensOnDrag);
  // Where the shell starts in the window, beside a rail or a landscape notch: drags are measured
  // from there.
  const leading = shellFrame.x + insets.left;
  const leadingInset = useDerivedValue(() => leading);
  const keyboard = useReanimatedKeyboardAnimation();
  const taps = props.motion.taps;
  const [pans] = useState(() => {
    const start = makeMutable(0);
    const caught = makeMutable(false);
    const caughtAfter = makeMutable(0);
    const settle = (open: boolean, velocity: number) => {
      "worklet";
      const target = open ? travel.get() : 0;
      offset.set(
        reduced.get()
          ? withTiming(target, DRAWER_REDUCED_TIMING)
          : withSpring(target, drawerReleaseSpring(open, velocity)),
      );
    };
    // The page's pan both opens and closes; the drawer's only closes, so it waits for a leftward
    // drag and leaves vertical ones to its list.
    const make = (onDrawer: boolean) =>
      Gesture.Pan()
        .activeOffsetX(onDrawer ? -24 : [-10, 10])
        .failOffsetY([-14, 14])
        .onTouchesDown((event, manager) => {
          if (offset.get() > 0) return;
          const from = dragOpens.get();
          const x = (event.allTouches[0]?.absoluteX ?? 0) - leadingInset.get();
          if (
            onDrawer ||
            from === "none" ||
            (from === "edge" && x > EDGE_WIDTH) ||
            keyboard.progress.get() > 0
          ) {
            manager.fail();
          }
        })
        .onBegin(() => {
          const at = offset.get();
          caught.set(at > 0 && at < travel.get());
          caughtAfter.set(taps?.get() ?? 0);
          cancelAnimation(offset);
        })
        .onStart(() => {
          start.set(offset.get());
          runOnJS(dismissKeyboard)();
        })
        .onUpdate((event) => {
          offset.set(drawerDragOffset(start.get() + event.translationX, travel.get()));
        })
        .onEnd((event) => {
          settle(drawerSettlesOpen(offset.get(), event.velocityX, travel.get()), event.velocityX);
        })
        .onFinalize((_event, success) => {
          // A touch that caught the drawer mid-way but never dragged lets it finish settling. A tap
          // on a settled drawer leaves it to the tap, which may have started closing it, as does a
          // touch on the bar's toggle that sent it back meanwhile.
          if (!success && caught.get() && (taps?.get() ?? 0) === caughtAfter.get()) {
            settle(drawerSettlesOpen(offset.get(), 0, travel.get()), 0);
          }
        });
    // The strip's tap closes on the UI thread, once its pan has let go of the touch: a JS press
    // waited out the work the drawer's opening started, so a second tap landed after it settled.
    const tapClose = Gesture.Tap().onEnd(() => {
      settle(false, 0);
    });
    return {
      make,
      strip: Gesture.Exclusive(make(false), tapClose),
      drawer: make(true),
    };
  });

  // Both extremes of the slide determine the page's stack and content widths.
  const folded = useSidebarFolded(split?.folds ?? null);
  const target = split === null ? 0 : folded ? split.rest : split.sidebar;
  const fold = split?.fold ?? 0;
  const pageMargin = useLayoutMargin();
  // The crease's band stands in for the page's leading margin: its content starts at the band's end.
  const pageFold = Math.max(0, fold - pageMargin);
  const [held, setHeld] = useState({
    split: splitting,
    target,
    shell: shellWidth,
    fold,
    widest: target,
    narrowest: target,
    moving: false,
    from: null as number | null,
    // Counts the slides, so each mounts the probe that starts it (below).
    slide: 0,
    // Whether the page's width is known in render: since the sidebar last folded or unfolded in
    // place. A turn or a fold of the device sizes the shell and its sidebar a render or two apart.
    known: false,
  });
  if (
    held.split !== splitting ||
    held.target !== target ||
    held.shell !== shellWidth ||
    held.fold !== fold
  ) {
    // A collapse or an expand in place slides the edge. A turn, an unfold or a fold puts it there
    // at once: UIKit re-places the bar items with the posture, and a page edge moving under it
    // then flips them between the vertical bar and the page's own bars every few frames.
    // Under Reduce Motion the edge moves at once, and the page takes its width with it.
    const inPlace = splitting && held.split && held.shell === shellWidth && held.fold === fold;
    const moving = inPlace && !reducedMotion;
    setHeld({
      split: splitting,
      target,
      shell: shellWidth,
      fold,
      widest: moving ? Math.max(held.widest, held.target) : target,
      narrowest: moving ? Math.min(held.narrowest, held.target) : target,
      moving,
      from: moving && !held.moving ? held.target : null,
      slide: moving ? held.slide + 1 : held.slide,
      known: inPlace,
    });
  }
  const known = held.known;
  const widest = Math.max(held.widest, target);
  const narrowest = Math.min(held.narrowest, target);
  const moving = held.moving;
  const splitMotion = split?.motion ?? null;
  const dragsOn = splitMotion !== null && splitting;
  // A shut that a chat taking Home's place asked for waits for that chat's rows before it slides.
  const foldStart = useSidebarFoldStart(split?.folds ?? null);
  const waitOn = typeof foldStart === "object" ? foldStart.chat : null;
  const waits = moving && waitOn !== null && folded;
  const stage =
    SidebarTransition !== null &&
    moving &&
    dragsOn &&
    props.rail === null &&
    foldStart === "tap" &&
    held.from !== null;
  const shut = useDerivedValue(() => folded);
  const restAt = useDerivedValue(() => split?.rest ?? 0);
  const openAt = useDerivedValue(() => split?.sidebar ?? 0);
  const splitDragFrom = split?.drags ?? "none";
  const splitDrags = useDerivedValue(() => splitDragFrom);
  const [slider] = useState(() => {
    const dragging = makeMutable(false);
    // Where the edge's motion heads, and where it last settled: the first of a slide's starts wins.
    const heading = makeMutable(Number.NaN);
    const settledAt = makeMutable(Number.NaN);
    // Where the edge last rested before the motion under way: the toggle a second tap turns back.
    const origin = makeMutable(Number.NaN);
    // A slide that waits for the chat taking Home's place to draw its rows.
    const pending = makeMutable(Number.NaN);
    const requested = makeMutable(false);
    const start = makeMutable(0);
    const settle = (at: number) =>
      setHeld((now) =>
        now.target === at ? { ...now, widest: at, narrowest: at, moving: false } : now,
      );
    const requestFold = props.foldUpright;
    const noteSidebarDrag = props.noteSidebarDrag;
    const slideTo = (to: number, velocity: number) => {
      "worklet";
      if (!Number.isNaN(settledAt.get())) origin.set(settledAt.get());
      heading.set(to);
      settledAt.set(Number.NaN);
      pending.set(Number.NaN);
      // A fold turned back on its way keeps its momentum.
      edge.set(
        withSteadyClock(
          withTapSpring(
            to,
            (finished) => {
              "worklet";
              if (!finished) return;
              settledAt.set(to);
              runOnJS(settle)(to);
            },
            SIDEBAR_OMEGA,
            velocity,
          ),
        ),
      );
    };
    const startSlide = (to: number, wait: boolean, stage = false) => {
      "worklet";
      if (dragging.get()) return;
      if (heading.get() === to) {
        pending.set(Number.NaN);
        // A released drag already heads there, or this commit's other start began it. A spring
        // that settled before the commit landed settles it now.
        if (settledAt.get() === to) runOnJS(settle)(to);
        return;
      }
      if (wait) {
        pending.set(to);
        return;
      }
      const from = settledAt.get();
      if (!stage || Number.isNaN(from)) {
        slideTo(to, 0);
        return;
      }
      // UIKit delivers a late display link during the rewrap, then one as it commits the
      // new layers. Start on the next refresh, unless a gesture or posture took over.
      origin.set(from);
      heading.set(to);
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          if (heading.get() === to && settledAt.get() === from) slideTo(to, 0);
        });
      });
    };
    /** The chat the slide waited for has drawn its rows, and UIKit has mounted them. */
    const release = (to: number) => {
      "worklet";
      // Let UIKit finish the row and bar mounts before the first spring tick.
      requestAnimationFrame(() => {
        if (pending.get() !== to) return;
        pending.set(Number.NaN);
        startSlide(to, false);
      });
    };
    const placeAt = (to: number, settled: boolean, posture: boolean) => {
      "worklet";
      // A turn or a fold of the device takes the edge from a drag under way.
      if (posture) dragging.set(false);
      if (settled) runOnJS(settle)(to);
      if (dragging.get() || (heading.get() === to && !settled && !posture)) return;
      heading.set(to);
      settledAt.set(to);
      pending.set(Number.NaN);
      cancelAnimation(edge);
      edge.set(to);
    };
    // Where a released or cancelled drag settles, and the fold it asks for if it changed its mind.
    const releaseDrag = (velocity: number) => {
      "worklet";
      const rest = restAt.get();
      const open = drawerSettlesOpen(edge.get() - rest, velocity, openAt.get() - rest);
      const to = open ? openAt.get() : rest;
      dragging.set(false);
      if (reduced.get()) {
        heading.set(to);
        settledAt.set(to);
        edge.set(withTiming(to, DRAWER_REDUCED_TIMING));
      } else {
        slideTo(to, velocity);
      }
      if (open !== requested.get()) runOnJS(requestFold)(open, "gesture");
    };
    // Upright the page's edge follows a drag 1:1. The fold is asked for as it starts, so the page
    // rewraps while the finger moves, and asked back if the release settles the other way. Every
    // way a drag ends (release, cancel, a detector going away) lets go of the edge.
    const pan = (on: "page" | "strip" | "sidebar") =>
      Gesture.Pan()
        .activeOffsetX(on === "sidebar" ? -12 : [-10, 10])
        .failOffsetY([-14, 14])
        .onTouchesDown((event, manager) => {
          const from = splitDrags.get();
          const x = (event.allTouches[0]?.absoluteX ?? 0) - leadingInset.get();
          if (
            (on === "page" &&
              (from === "none" || !shut.get() || (from === "edge" && x > EDGE_WIDTH))) ||
            (on === "sidebar" && shut.get()) ||
            keyboard.progress.get() > 0
          ) {
            manager.fail();
          }
          if (on === "sidebar") runOnJS(noteSidebarDrag)(false);
        })
        .onStart((event) => {
          if (on === "sidebar") runOnJS(noteSidebarDrag)(true);
          dragging.set(true);
          cancelAnimation(edge);
          if (!Number.isNaN(settledAt.get())) origin.set(settledAt.get());
          heading.set(Number.NaN);
          settledAt.set(Number.NaN);
          pending.set(Number.NaN);
          start.set(edge.get() - event.translationX);
          const open = event.translationX > 0;
          requested.set(open);
          runOnJS(requestFold)(open, "gesture");
          runOnJS(dismissKeyboard)();
        })
        .onUpdate((event) => {
          if (!dragging.get()) return;
          const rest = restAt.get();
          edge.set(
            rest + drawerDragOffset(start.get() + event.translationX - rest, openAt.get() - rest),
          );
        })
        .onEnd((event) => {
          if (dragging.get()) releaseDrag(event.velocityX);
        })
        .onFinalize(() => {
          // Cancelled (the system took the touch, or its detector went away): it settles where
          // it is nearer.
          if (dragging.get()) releaseDrag(0);
        });
    // The second tap of a double tap on the toggle turns the slide back on the UI thread, as the
    // tap lifts: a JS press waited out the commit the first tap's fold set off.
    const turnBack = Gesture.Tap()
      .maxDuration(400)
      .onEnd(() => {
        const to = heading.get();
        if (dragging.get() || Number.isNaN(to) || settledAt.get() === to) return;
        const open = to === restAt.get();
        slideTo(open ? openAt.get() : restAt.get(), 0);
        runOnJS(requestFold)(open, "gesture");
      });
    const tapClose = Gesture.Tap().onEnd(() => {
      runOnJS(requestFold)(false, "tap");
    });
    return {
      startSlide,
      release,
      placeAt,
      dragging,
      heading,
      settledAt,
      origin,
      turnBack,
      pan,
      strip: Gesture.Exclusive(pan("strip"), tapClose),
      stripBar: Gesture.Exclusive(
        pan("strip"),
        Gesture.Tap().onEnd(() => runOnJS(requestFold)(false, "tap")),
      ),
    };
  });
  // Gesture Handler copies a replacement pan's callbacks onto the previously attached pan.
  // Reusing that object after a fold would leave the upright page with the outer drawer's pan.
  const gestures = useMemo(
    () =>
      dragsOn
        ? { page: slider.pan("page"), sidebar: slider.pan("sidebar") }
        : { page: pans.make(false), sidebar: pans.make(true) },
    [dragsOn, pans, slider],
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the page's edge lives on the UI thread: the sidebar collapsing or expanding slides it to the sidebar's new width, a turn or the device folding puts it there at once
  useLayoutEffect(() => {
    // Under Reduce Motion the edge moves at once and the sidebar cross-fades in place.
    const slide = moving && !reducedMotion;
    const settled = moving && reducedMotion;
    const posture = !known;
    const { startSlide, placeAt } = slider;
    // The probe this commit mounts starts the slide as the UI thread mounts it (below); this is
    // the fallback, which a busy JS thread holds back past that mount.
    runOnUI(() => {
      "worklet";
      if (slide) startSlide(target, waits, stage);
      else placeAt(target, settled, posture);
    })();
  }, [slider, target, moving, reducedMotion, known, waits, stage]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a slide that waits for the chat taking Home's place starts on the UI thread once UIKit has mounted its rows
  useEffect(() => {
    if (!waits || waitOn === null) return;
    const to = target;
    return afterChatPageDrawn(
      waitOn,
      () => afterCommitMount(() => runOnUI(slider.release)(to)),
      CHAT_DRAW_LIMIT_MS,
      true,
    );
  }, [slider, waits, waitOn, target]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a drag whose detector goes away (the page pinned, the posture changed) lets go of the edge on the UI thread
  useLayoutEffect(() => {
    if (!dragsOn) return;
    const { dragging } = slider;
    return () => {
      runOnUI(() => {
        "worklet";
        dragging.set(false);
      })();
    };
  }, [slider, dragsOn]);
  // Mounted with the commit that gives the page its new width, it starts the slide from inside that
  // mount on the UI thread, so the page's first rewrapped frame is the slide's first moving one: a
  // start sent from the layout effect reached the UI thread after the mount whenever the JS thread
  // had more to do in that task (a chat mounting).
  const slideTarget = target;
  const startSlideOnMount = () => {
    "worklet";
    slider.startSlide(slideTarget, waits, stage);
    return {
      initialValues: { opacity: 0 },
      animations: { opacity: withTiming(0, { duration: 0 }) },
    };
  };
  // Upright the strip of page the sidebar pushed aside closes it: placed wherever the edge stands
  // aside or a drag holds it, so the detector a drag starts on stays for the whole drag (a fold
  // asked for as it starts would otherwise unmount it under the finger), and off the page at rest.
  const { dragging, heading, settledAt, origin } = slider;
  const stripLive = () => {
    "worklet";
    return dragging.get() || edge.get() > restAt.get() + 0.5;
  };
  const stripStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: stripLive() ? edge.get() : shellWidth + under }],
  }));
  const toggleEnd = split ? split.toggle.left + MatterSpace.hit : 0;
  const stripBarStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: stripLive() ? edge.get() + toggleEnd : shellWidth + under }],
  }));
  // While the edge slides, where the toggle was as it began: a second tap there turns it back.
  const toggleLeft = split?.toggle.left ?? 0;
  const toggleSpotStyle = useAnimatedStyle(() => {
    const to = heading.get();
    const sliding = !dragging.get() && !Number.isNaN(to) && settledAt.get() !== to;
    const from = origin.get();
    return {
      transform: [
        { translateX: sliding && !Number.isNaN(from) ? from + toggleLeft : -2 * MatterSpace.hit },
      ],
    };
  });

  // How far the sidebar has come in since the shell split (0 → 1). A shell that starts split
  // starts with it in.
  const sidebarIn = useSharedValue(splitting ? 1 : 0);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the Duo unfolding (or an iPad window widening) splits the shell: the drawer the page covered becomes the sidebar, sliding in on the UI thread; the page under it shuts its drawer
  useLayoutEffect(() => {
    if (!splitting) {
      sidebarIn.set(0);
      return;
    }
    cancelAnimation(offset);
    offset.set(0);
    sidebarIn.set(
      reducedMotion ? withTiming(1, DRAWER_REDUCED_TIMING) : withSpring(1, DRAWER_TAP_SPRING),
    );
  }, [splitting, offset, sidebarIn, reducedMotion]);

  const paneWidth = splitting ? split.sidebar : drawerWidth;
  // Under Reduce Motion the panes fade in, and glass installed under a fade never draws: each
  // pane's glass waits until it is whole (bit 1 the sidebar or drawer, bit 2 the overlay).
  const wholeAtRest = reducedMotion ? (splitting ? 1 : 0) : 3;
  const [whole, setWhole] = useState(wholeAtRest);
  useAnimatedReaction(
    () => {
      if (!reducedMotion) return 3;
      const pane = splitting ? sidebarIn.get() >= 1 : offset.get() >= width;
      return (pane ? 1 : 0) + (offset.get() >= width ? 2 : 0);
    },
    (now, before) => {
      if (now !== before) runOnJS(setWhole)(now);
    },
  );
  // The drawer lies still beneath the page; under Reduce Motion it fades in as the page slides.
  // Shut, it waits off screen rather than at no opacity: glass in a view that sat at no opacity
  // while the device unfolded never draws, even mounted again. Beside the page, the sidebar slides
  // in from the leading edge, or fades in.
  const away = -(paneWidth + leading);
  const drawerStyle = useAnimatedStyle(() => {
    if (splitting) {
      const shown = sidebarIn.get();
      return reducedMotion
        ? { opacity: shown, transform: [{ translateX: 0 }] }
        : { opacity: 1, transform: [{ translateX: -(1 - shown) * paneWidth }] };
    }
    const open = offset.get() > 0;
    return {
      opacity: reducedMotion && open ? Math.min(1, offset.get() / width) : 1,
      transform: [{ translateX: open ? 0 : away }],
    };
  });
  // Upright the page can move without layout. Beside a vertical bar UIKit needs the
  // untransformed frame of the stack to keep its items in the bar.
  const push = dragsOn && props.rail === null;
  const pageStyle = useAnimatedStyle(() =>
    push
      ? { left: 0, transform: [{ translateX: edge.get() }] }
      : splitting
        ? { left: edge.get(), transform: [{ translateX: 0 }] }
        : { left: -before, transform: [{ translateX: slides ? offset.get() : 0 }] },
  );
  const edgeStyle = useAnimatedStyle(() => ({ opacity: slides && offset.get() > 0 ? 1 : 0 }));
  // Beside the sidebar the page's screens keep the width the narrowest sidebar leaves them while
  // the edge slides, so they only move: the Duo's bar keeps the page's items only while nothing
  // clips, covers or falls short of its edge, and a width changing every frame lays every row out.
  const stackWidth = shellWidth - narrowest - pageFold + under;
  const visible = useDerivedValue(() => shellWidth - edge.get() - pageFold);
  const pageContent =
    splitting && held.known
      ? {
          width: shellWidth - target - pageFold,
          sliding: moving,
          narrowest: shellWidth - widest - pageFold,
          visible,
          push,
          pickEdge: waits ? edge : null,
          reflow:
            dragsOn && !reducedMotion && !waits
              ? { edge, width: split.sidebar, open: !folded }
              : null,
        }
      : null;
  // The sidebar over the page slides in from the leading edge, or fades in under Reduce Motion.
  // Shut, it waits off screen past the leading bar and its own shadow, never at no opacity: glass
  // under a view that sat at no opacity never draws, even mounted again.
  const overlayAway = -(width + leading + OVERLAY_SHADOW);
  const overlayStyle = useAnimatedStyle(() => {
    const at = offset.get();
    if (reducedMotion) {
      return {
        opacity: Math.min(1, at / width),
        transform: [{ translateX: at > 0 ? 0 : overlayAway }],
      };
    }
    return { opacity: 1, transform: [{ translateX: at > 0 ? at - width : overlayAway }] };
  });
  // Until the page moves, the ground behind it is its own, so its corners show nothing at rest
  // where they don't meet the display's (the Duo's rail). The page's ground lies over the
  // drawer's and fades: an animated color on the shell's root hides the app from accessibility.
  const restStyle = useAnimatedStyle(() => ({
    opacity: splitting || offset.get() > 0 ? 0 : 1,
  }));
  // The page dims as it slides aside, so its cut-off edge reads as set back behind the drawer.
  const scheme = useColorScheme();
  const dim = scheme === "dark" ? 0.3 : 0.14;

  // A trait change (light or dark, text size) lays the page out where it lies. Aside, its screens
  // take the safe area of the edge it slid over (the Duo's rail) and keep it once back, so in place
  // the page lays out again: a hairline shorter for a frame.
  const window = useWindowDimensions();
  const traits = `${scheme}/${window.fontScale}`;
  // Each request to lay out again is numbered, so one landing in the batch that ends the last still
  // runs: a flag set again in that batch would never change, and its hold would stay.
  const [placed, setPlaced] = useState({ traits, stale: 0, laid: 0 });
  // A turn or a fold can leave them on the last pose's safe area too (the Duo's bar on its other
  // side): UIKit doesn't always tell them when it moves the bar. So once a new pose has kept still
  // a moment, the page lays out again the same way.
  const pose = [window.width, window.height, props.rail?.side, props.rail?.width, shellWidth].join(
    " ",
  );
  const [settledPose, setSettledPose] = useState(pose);
  // Under the settled posture cover UIKit has finished, so the pose need not keep still long.
  const nativeMetrics = useNativeLayoutMetrics();
  const poseSettleMs =
    settledUnderPostureCover(nativeMetrics) &&
    nativeMetrics?.width === window.width &&
    nativeMetrics.height === window.height
      ? COVERED_POSE_SETTLE_MS
      : POSE_SETTLE_MS;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a timer: the pose counts as settled once it has kept still a moment, as glass waits for (`GlassSizeSettle`)
  useEffect(() => {
    if (settledPose === pose) return;
    const release = holdPostureCover();
    const timer = setTimeout(() => {
      setSettledPose(pose);
      setPlaced((now) => ({ ...now, stale: now.stale + 1 }));
    }, poseSettleMs);
    return () => {
      clearTimeout(timer);
      release();
    };
  }, [pose, settledPose, poseSettleMs]);
  const [inPlace, setInPlace] = useState(true);
  useAnimatedReaction(
    () => offset.get() === 0,
    (now, before) => {
      if (now !== before) runOnJS(setInPlace)(now);
    },
  );
  if (placed.traits !== traits) {
    setPlaced({ ...placed, traits, stale: inPlace ? placed.stale : placed.stale + 1 });
  }
  const relayout = placed.stale !== placed.laid && inPlace;
  const relayoutRequest = relayout ? placed.stale : null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the page takes its height back a frame after the native layout pass its shorter height starts
  useEffect(() => {
    if (relayoutRequest === null) return;
    const release = holdPostureCover();
    const frame = requestAnimationFrame(() =>
      setPlaced((now) => ({ ...now, laid: relayoutRequest })),
    );
    return () => {
      cancelAnimationFrame(frame);
      release();
    };
  }, [relayoutRequest]);
  const scrimStyle = useAnimatedStyle(() => ({
    opacity: (Math.min(offset.get(), width) / width) * dim,
  }));

  // The drawer never reaches the trailing edge; half-open as a book, the sidebar keeps its content
  // off the crease it reaches across.
  const drawerInsets = useMemo(() => ({ ...insets, right: fold }), [insets, fold]);
  const overlayInsets = { ...insets, right: 0 };
  const cover = slides && props.rail?.side === "right" ? props.rail : null;

  const drawerHidden = overlaying ? revealed : splitting ? dragsOn && folded : !revealed;
  const splitStrip = dragsOn && !folded;
  const pageCovered = revealed || splitStrip;

  // Every view between the window and a chat's text counts against the 64 levels XCTest reads
  // before it loses the window, so the page is one view: it clips its own content, its shadow lies
  // beside it, and the close strip lies over it. The root paints nothing, so it stays flat.
  return (
    <View style={styles.fill}>
      <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.sidebarGround]} />
      <Animated.View
        pointerEvents="none"
        style={[StyleSheet.absoluteFill, { backgroundColor: ground }, restStyle]}
      />
      {lead > 0 ? (
        // Under the left bar, the sidebar's ground once the page moves: at rest the page's corners
        // meet the display's, over the ground the screen around the shell paints.
        <Animated.View
          pointerEvents="none"
          style={[styles.leadGround, { left: -lead, width: lead }, edgeStyle]}
        />
      ) : null}
      <GestureDetector gesture={gestures.sidebar}>
        <Animated.View
          style={[styles.drawer, { width: paneWidth }, drawerStyle]}
          accessibilityElementsHidden={drawerHidden}
          importantForAccessibility={drawerHidden ? "no-hide-descendants" : "auto"}
          onAccessibilityEscape={splitting || overlaying ? undefined : close}
        >
          <SafeAreaInsetsContext value={drawerInsets}>
            <GlassOpaqueContext value={(whole & 1) !== 0}>{props.drawer}</GlassOpaqueContext>
          </SafeAreaInsetsContext>
        </Animated.View>
      </GestureDetector>
      {slides ? (
        <Animated.View
          pointerEvents="none"
          style={[
            styles.page,
            styles.continuous,
            { right: -under, borderRadius: radius, boxShadow: palette.pageShadow },
            pageStyle,
          ]}
        />
      ) : null}
      <GestureDetector gesture={gestures.page}>
        <Animated.View
          style={[
            styles.page,
            styles.clip,
            styles.continuous,
            {
              right: -under,
              bottom: relayout ? StyleSheet.hairlineWidth : 0,
              borderRadius: radius,
              backgroundColor: split ? split.ground : ground,
            },
            pageStyle,
          ]}
          accessibilityElementsHidden={pageCovered}
          importantForAccessibility={pageCovered ? "no-hide-descendants" : "auto"}
        >
          {/* Beside the vertical bar the page must reach the window's edge by layout. */}
          <View
            style={splitting ? [styles.pinned, { left: pageFold, width: stackWidth }] : styles.fill}
          >
            <NativeColumnSlidingContext value={moving}>
              <PageContentWidthContext value={pageContent}>
                {/* The bar lays out for the content's width in the slide's first frame: closing,
                    its trailing items ride in with the page's edge. Beside a vertical bar UIKit
                    folds the bar's empty item row into it, and an item added mid-slide brings
                    that row back, a bar's height off the transcript's end. */}
                <BarTrailingReserveContext
                  value={pageContent?.sliding && props.rail === null ? target - narrowest : 0}
                >
                  {props.children}
                </BarTrailingReserveContext>
              </PageContentWidthContext>
            </NativeColumnSlidingContext>
          </View>
          {split?.line ? (
            // Over the content, which would cover a border.
            <View
              pointerEvents="none"
              style={[styles.splitLine, { backgroundColor: MatterColors.separator }]}
            />
          ) : null}
          {slides ? (
            <Animated.View pointerEvents="none" style={[styles.scrim, scrimStyle]} />
          ) : null}
          {/* The rim follows the page's rounded corners, so it never stops short of them. */}
          <Animated.View
            pointerEvents="none"
            style={[
              StyleSheet.absoluteFill,
              styles.continuous,
              styles.rim,
              { borderRadius: radius, borderColor: palette.pageEdge },
              edgeStyle,
            ]}
          />
        </Animated.View>
      </GestureDetector>
      {overlaying ? (
        <>
          {/* Over the Duo's bar's ground too, so the page and the bar beside it dim as one; the
              bar's glass controls draw over it and stay live. */}
          <Animated.View
            pointerEvents="none"
            style={[styles.scrim, { left: -before, right: -under }, scrimStyle]}
          />
          <GestureDetector gesture={pans.drawer}>
            <Animated.View
              style={[
                styles.drawer,
                styles.overlay,
                { width, boxShadow: palette.pageShadow, borderRightColor: MatterColors.separator },
                overlayStyle,
              ]}
              // Not modal, so VoiceOver reaches the close strip beside it: the page and rail are
              // hidden while it shows. The Duo's bar keeps its items for touch, its toggle included.
              accessibilityElementsHidden={!revealed}
              importantForAccessibility={revealed ? "auto" : "no-hide-descendants"}
              onAccessibilityEscape={close}
            >
              <SafeAreaInsetsContext value={overlayInsets}>
                <GlassOpaqueContext value={(whole & 2) !== 0}>{props.overlay}</GlassOpaqueContext>
              </SafeAreaInsetsContext>
            </Animated.View>
          </GestureDetector>
        </>
      ) : null}
      {revealed ? (
        // The strip of page left on screen, which takes its touches: a drag becomes the pan and a
        // tap closes. VoiceOver activates it at its centre, so it stays on screen.
        <GestureDetector gesture={pans.strip}>
          <View
            style={[styles.strip, { width: Math.max(MatterSpace.hit, shellWidth - drawerWidth) }]}
            accessible
            accessibilityRole="button"
            accessibilityLabel={props.closeLabel}
            onAccessibilityTap={close}
          />
        </GestureDetector>
      ) : null}
      {dragsOn && splitMotion ? (
        // Upright, the page the sidebar pushed aside takes its touches as the drawer's strip does:
        // a drag closes it following the finger, and a tap closes it.
        // The toggle stays out of it, so it shows its own press as it closes the sidebar.
        <>
          <GestureDetector gesture={slider.strip}>
            <Animated.View
              style={[
                styles.strip,
                { left: 0, right: -under, top: split ? split.toggle.top + MatterSpace.hit : 0 },
                stripStyle,
              ]}
              accessible={splitStrip}
              accessibilityElementsHidden={!splitStrip}
              importantForAccessibility={splitStrip ? "auto" : "no-hide-descendants"}
              accessibilityRole="button"
              accessibilityLabel={props.closeLabel}
              onAccessibilityTap={splitMotion.close}
            />
          </GestureDetector>
          <GestureDetector gesture={slider.stripBar}>
            <Animated.View
              style={[
                styles.strip,
                {
                  right: -under,
                  left: 0,
                  bottom: undefined,
                  height: split ? split.toggle.top + MatterSpace.hit : 0,
                },
                stripBarStyle,
              ]}
              accessibilityElementsHidden
              importantForAccessibility="no-hide-descendants"
            />
          </GestureDetector>
        </>
      ) : null}
      {dragsOn && split ? (
        // A second tap where the toggle was as the slide began turns the fold back, as the toggle
        // would, rather than landing on what slid under it (the sidebar's Search).
        <GestureDetector gesture={slider.turnBack}>
          <Animated.View
            hitSlop={8}
            style={[styles.toggleSpot, { top: split.toggle.top }, toggleSpotStyle]}
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
          />
        </GestureDetector>
      ) : null}
      {stage && held.from !== null ? (
        <SidebarPreviousFrame key={`previous-${held.slide}`} edge={edge} from={held.from} />
      ) : null}
      {splitting && moving && !reducedMotion ? (
        <Animated.View
          key={held.slide}
          pointerEvents="none"
          entering={startSlideOnMount}
          style={styles.probe}
        />
      ) : null}
      {cover ? (
        // The page leaves the shell under the rail, as off a display's edge, rather than
        // running under the camera and clock.
        <Animated.View
          pointerEvents="none"
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          style={[
            styles.railCover,
            { left: shellWidth, width: cover.width, backgroundColor: cover.color },
            edgeStyle,
          ]}
        >
          {/* Dims with the page it covers, so the two never part at the shell's edge. */}
          <Animated.View style={[styles.scrim, scrimStyle]} />
        </Animated.View>
      ) : null}
    </View>
  );
}

/** How far the overlay's shadow reaches past its edge, which waits off screen with it. */
const OVERLAY_SHADOW = 48;

/** How long a new pose keeps still before the page lays out again in it. */
const POSE_SETTLE_MS = 600;
const COVERED_POSE_SETTLE_MS = 50;

const styles = StyleSheet.create({
  fill: { flex: 1 },
  sidebarGround: { backgroundColor: MatterColors.sidebar },
  drawer: { position: "absolute", top: 0, bottom: 0, left: 0 },
  page: { position: "absolute", top: 0, bottom: 0, right: 0 },
  pinned: { position: "absolute", top: 0, bottom: 0 },
  splitLine: { position: "absolute", top: 0, bottom: 0, left: 0, width: StyleSheet.hairlineWidth },
  clip: { overflow: "hidden" },
  continuous: { borderCurve: "continuous" },
  rim: { borderWidth: StyleSheet.hairlineWidth },
  strip: { position: "absolute", top: 0, bottom: 0, right: 0 },
  scrim: { ...StyleSheet.absoluteFill, backgroundColor: "black" },
  overlay: { borderRightWidth: StyleSheet.hairlineWidth },
  railCover: { position: "absolute", top: 0, bottom: 0 },
  toggleSpot: { position: "absolute", left: 0, width: MatterSpace.hit, height: MatterSpace.hit },
  probe: { position: "absolute", top: 0, left: 0, width: 1, height: 1, opacity: 0 },
  leadGround: {
    position: "absolute",
    top: 0,
    bottom: 0,
    backgroundColor: MatterColors.sidebar,
  },
});
