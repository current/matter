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
  ReduceMotion,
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
import { MenuDisc } from "../home/MenuDisc";
import { useChatGround } from "../chat/chatColors";
import { usePageBack } from "../navigation/pageBackStore";
import { PageSlideContext, PageContentWidthContext } from "../navigation/shellChrome";
import {
  useSidebarFolded,
  useSidebarFoldMeta,
  type SidebarFoldSource,
} from "../navigation/sidebarFold";
import { afterCommitMount } from "../chat/ChatMotionHeight";
import { afterChatPageDrawn, CHAT_DRAW_LIMIT_MS } from "../chat/chatOpening";
import {
  BarAnchoredLeadingContext,
  BarAvailableWidthContext,
  BarTrailingReserveContext,
} from "../../../../native/header-shell-items";
import { useShellPalette, useSidebarSurface } from "../navigation/shellPalette";
import { GlassOpaqueContext } from "../ui/GlassSurface";
import { tapHaptic } from "../ui/haptics";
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

const nativeSidebarControls = requireOptionalNativeModule<{
  readonly ViewPrototypes?: { readonly T3NativeControls_SidebarTransition?: unknown };
  readonly prepareSidebarTransition?: () => Promise<void>;
}>("T3NativeControls");

const SidebarTransition = nativeSidebarControls?.ViewPrototypes?.T3NativeControls_SidebarTransition
  ? requireNativeView<ViewProps>("T3NativeControls", "SidebarTransition")
  : null;

/**
 * Captures the current window frame on the main thread before a sidebar fold triggers React/Fabric
 * relayout, so `SidebarPreviousFrame` mounts with the exact unshifted pre-tap frame.
 */
export function prepareSidebarTransition(): void {
  void nativeSidebarControls?.prepareSidebarTransition?.();
}

function SidebarPreviousFrame({
  edge,
  from,
  stageToken,
  token,
}: {
  readonly edge: SharedValue<number>;
  readonly from: number;
  readonly stageToken: SharedValue<number>;
  readonly token: number;
}) {
  const style = useAnimatedStyle(() => ({
    opacity:
      (token === 0 ? stageToken.get() > 0 : stageToken.get() === token) &&
      Math.abs(edge.get() - from) < 0.01
        ? 1
        : 0,
  }));
  return SidebarTransition ? (
    <Animated.View
      pointerEvents="none"
      accessibilityElementsHidden
      style={[StyleSheet.absoluteFill, { zIndex: 3 }, style]}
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
   * On the flat Duo, the fold the page's drags and its toggle drive: a drag follows the finger and hands its
   * speed to the fold's spring. Pinned, none.
   */
  readonly motion: DrawerMotion | null;
  /** Where on the shut page a drag opens it, as the phone's drawer: open, the whole page closes it. */
  readonly drags: "page" | "edge" | "none";
  /** The page's toggle where the page rests, in the page: a second tap there while it slides turns it back. */
  readonly toggle: { readonly left: number; readonly top: number };
  /** Whether the focused tab has pushed a child route whose native bar owns `< Back`. */
  readonly hasBack?: boolean;
  /** Hides the fixed toggle while closed so native `< Back` or search chrome stays unobstructed. */
  readonly hideToggle?: boolean;
  /** A chat's own Back (a subagent's) stands where the toggle rests, so it counts as the page's. */
  readonly chatBack?: boolean;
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
  /** Opens or shuts the flat Duo sidebar: the same function every render, as the drags are made once. */
  readonly requestFold: (open: boolean, start: "tap" | "gesture", uiToken?: number) => void;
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
  const pageBack = usePageBack();
  const chatBack = split?.chatBack === true && pageBack;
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
  const target = folded ? 0 : (split?.sidebar ?? 0);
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
  // A transform on the stack detaches UIKit's right bar. Keep its full frame even
  // at rest: rebasing the transform after the stack shrinks takes a second frame.
  const anchored = dragsOn && props.rail !== null;
  const rewraps = useDerivedValue(() => anchored);
  // A shut that a chat taking Home's place asked for waits for that chat's rows before it slides.
  const foldMeta = useSidebarFoldMeta(split?.folds ?? null);
  const foldStart = foldMeta.start;
  const foldUiToken = foldMeta.uiToken;
  const foldJsVersion = foldMeta.jsVersion;
  const waitOn = typeof foldStart === "object" ? foldStart.chat : null;
  const waits = moving && waitOn !== null && folded;
  const hasSidebarTransition = SidebarTransition !== null;
  const stage = hasSidebarTransition && moving && dragsOn && waits && held.from !== null;
  const shut = useDerivedValue(() => folded);
  const openAt = useDerivedValue(() => split?.sidebar ?? 0);
  const splitDragFrom = split?.drags ?? "none";
  const splitDrags = useDerivedValue(() => splitDragFrom);
  const [slider] = useState(() => {
    const dragging = makeMutable(false);
    // Where the edge's motion heads, and where it last settled: UI-thread tokens prevent stale
    // JS commits from ever clobbering a newer tap or mid-flight reversal.
    const heading = makeMutable(Number.NaN);
    const settledAt = makeMutable(Number.NaN);
    const uiToken = makeMutable(0);
    const startedToken = makeMutable(0);
    const stageToken = makeMutable(0);
    const lastJsVersion = makeMutable(0);
    // A slide that waits for the chat taking Home's place to draw its rows.
    const pending = makeMutable(Number.NaN);
    const pendingToken = makeMutable(0);
    const commitClock = makeMutable(0);
    const requested = makeMutable(false);
    const start = makeMutable(0);
    const settle = (at: number) =>
      setHeld((now) =>
        now.target === at ? { ...now, widest: at, narrowest: at, moving: false } : now,
      );
    const requestFold = props.requestFold;
    const noteSidebarDrag = props.noteSidebarDrag;
    const slideTo = (to: number, velocity: number) => {
      "worklet";

      heading.set(to);
      settledAt.set(Number.NaN);
      pending.set(Number.NaN);
      pendingToken.set(0);
      stageToken.set(0);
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
    const toggleTo = (nextOpen: boolean) => {
      "worklet";
      if (dragging.get()) return;
      const width = openAt.get();
      if (width <= 0) return;
      const to = nextOpen ? width : 0;
      const token = uiToken.get() + 1;
      uiToken.set(token);
      pending.set(Number.NaN);
      pendingToken.set(0);
      if (reduced.get()) {
        stageToken.set(0);
        if (rewraps.get() && settledAt.get() === edge.get()) {
          // The commit that rewraps the chat puts the edge there with it (`placeAt`).
          pending.set(to);
          pendingToken.set(token);
        } else {
          heading.set(to);
          settledAt.set(to);
          cancelAnimation(edge);
          edge.set(to);
        }
        runOnJS(requestFold)(nextOpen, "tap", token);
        return;
      }
      if (rewraps.get() && settledAt.get() === edge.get()) {
        // Beside the rail the chat rewraps to the width the slide ends at, so a slide from rest
        // starts with the commit that rewraps it (`startSlide`), or without a late one.
        if (edge.get() !== to) {
          pending.set(to);
          pendingToken.set(token);
          commitClock.set(0);
          commitClock.set(
            withTiming(
              1,
              { duration: REWRAP_WAIT_MS, reduceMotion: ReduceMotion.Never },
              (finished) => {
                "worklet";
                if (finished && pending.get() === to && pendingToken.get() === token) {
                  slideTo(to, 0);
                }
              },
            ),
          );
        }
        runOnJS(requestFold)(nextOpen, "gesture", token);
        return;
      }
      // Start on release, before JS commits the fold, including on a reversal.
      slideTo(to, 0);
      runOnJS(requestFold)(nextOpen, "gesture", token);
    };
    const startSlide = (
      to: number,
      wait: boolean,
      stage = false,
      commitUiToken = 0,
      commitJsVersion = 0,
    ) => {
      "worklet";
      if (dragging.get()) return;
      if (commitUiToken > 0) {
        // Ignore any stale React commit superseded by a newer UI-thread tap or drag.
        if (uiToken.get() !== commitUiToken) return;
        if (heading.get() === to && settledAt.get() === to) {
          runOnJS(settle)(to);
          return;
        }
        if (startedToken.get() === commitUiToken) return;
        startedToken.set(commitUiToken);
        if (heading.get() !== to) slideTo(to, 0);
        return;
      }
      if (commitJsVersion > 0 && commitJsVersion <= lastJsVersion.get()) {
        if (heading.get() === to && settledAt.get() === to) runOnJS(settle)(to);
        return;
      }
      if (commitJsVersion > 0) lastJsVersion.set(commitJsVersion);
      if (heading.get() === to) {
        pending.set(Number.NaN);
        pendingToken.set(0);
        if (settledAt.get() === to) runOnJS(settle)(to);
        return;
      }
      const token = uiToken.get() + 1;
      uiToken.set(token);
      startedToken.set(token);
      if (wait) {
        heading.set(to);
        stageToken.set(stage ? token : 0);
        pending.set(to);
        pendingToken.set(token);
        return;
      }
      slideTo(to, 0);
    };
    /** The chat the slide waited for has drawn its rows, and UIKit has mounted them. */
    const release = (to: number) => {
      "worklet";
      // Let UIKit finish the row and bar mounts before the first spring tick.
      requestAnimationFrame(() => {
        if (pending.get() !== to || pendingToken.get() !== uiToken.get()) return;
        pending.set(Number.NaN);
        pendingToken.set(0);
        slideTo(to, 0);
      });
    };
    const placeAt = (
      to: number,
      settled: boolean,
      posture: boolean,
      commitUiToken = 0,
      commitJsVersion = 0,
    ) => {
      "worklet";
      // A turn or a fold of the device takes the edge from a drag under way.
      if (posture) {
        dragging.set(false);
        uiToken.set(uiToken.get() + 1);
        stageToken.set(0);
      } else if (commitUiToken > 0 && uiToken.get() !== commitUiToken) {
        // Ignore stale commits superseded by a newer UI-thread tap or drag.
        return;
      } else if (
        commitUiToken === 0 &&
        uiToken.get() > 0 &&
        (commitJsVersion === 0 || commitJsVersion <= lastJsVersion.get())
      ) {
        return;
      }
      if (commitUiToken === 0 && commitJsVersion > 0) {
        lastJsVersion.set(commitJsVersion);
      }
      if (settled) runOnJS(settle)(to);
      if (dragging.get() || (heading.get() === to && !settled && !posture)) return;
      heading.set(to);
      settledAt.set(to);
      pending.set(Number.NaN);
      pendingToken.set(0);
      stageToken.set(0);
      cancelAnimation(edge);
      edge.set(to);
    };
    // Where a released or cancelled drag settles, and the fold it asks for if it changed its mind.
    const releaseDrag = (velocity: number) => {
      "worklet";
      const open = drawerSettlesOpen(edge.get(), velocity, openAt.get());
      const to = open ? openAt.get() : 0;
      const changed = open !== requested.get();
      const token = changed ? uiToken.get() + 1 : uiToken.get();
      if (changed) uiToken.set(token);
      dragging.set(false);
      if (reduced.get()) {
        stageToken.set(0);
        heading.set(to);
        settledAt.set(to);
        edge.set(withTiming(to, DRAWER_REDUCED_TIMING));
      } else {
        slideTo(to, velocity);
      }
      if (changed) runOnJS(requestFold)(open, "gesture", token);
    };
    // On the flat Duo the page's edge follows a drag 1:1. The fold is asked for as it starts, so the page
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
          const token = uiToken.get() + 1;
          uiToken.set(token);
          dragging.set(true);
          cancelAnimation(edge);
          heading.set(Number.NaN);
          settledAt.set(Number.NaN);
          pending.set(Number.NaN);
          pendingToken.set(0);
          stageToken.set(0);
          start.set(edge.get() - event.translationX);
          const open = event.translationX > 0;
          requested.set(open);
          runOnJS(requestFold)(open, "gesture", token);
          runOnJS(dismissKeyboard)();
        })
        .onUpdate((event) => {
          if (!dragging.get()) return;
          edge.set(drawerDragOffset(start.get() + event.translationX, openAt.get()));
        })
        .onEnd((event) => {
          if (dragging.get()) releaseDrag(event.velocityX);
        })
        .onFinalize(() => {
          // Cancelled (the system took the touch, or its detector went away): it settles where
          // it is nearer.
          if (dragging.get()) releaseDrag(0);
        });
    // Single authoritative UI-thread tap handler on the toggle: handles both first taps and rapid
    // mid-flight reversals without competing with a JS Pressable or a teleporting overlay.
    const toggleTap = Gesture.Tap()
      .maxDuration(500)
      .maxDeltaX(24)
      .maxDeltaY(24)
      .shouldCancelWhenOutside(false)
      .onEnd(() => {
        if (dragging.get()) return;
        const width = openAt.get();
        if (width <= 0) return;
        const currentHeading = Number.isNaN(pending.get()) ? heading.get() : pending.get();
        const currentlyOpen = Number.isNaN(currentHeading)
          ? edge.get() >= width / 2
          : currentHeading > 0.5;
        runOnJS(tapHaptic)();
        toggleTo(!currentlyOpen);
      });
    const tapClose = Gesture.Tap()
      .maxDuration(500)
      .onEnd(() => {
        if (dragging.get()) return;
        if (heading.get() === 0 && settledAt.get() === 0) return;
        toggleTo(false);
      });
    return {
      startSlide,
      release,
      placeAt,
      dragging,
      heading,
      settledAt,
      stageToken,
      toggleTap,
      pan,
      strip: Gesture.Exclusive(pan("strip"), tapClose),
    };
  });
  // Gesture Handler copies a replacement pan's callbacks onto the previously attached pan.
  // Reusing that object after a fold would leave the unfolded page with the outer drawer's pan.
  const gestures = useMemo(
    () =>
      dragsOn
        ? { page: slider.pan("page"), sidebar: slider.pan("sidebar") }
        : { page: pans.make(false), sidebar: pans.make(true) },
    [dragsOn, pans, slider],
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the page's edge lives on the UI thread: the sidebar collapsing or expanding slides it to the sidebar's new width, a turn or the device folding puts it there at once
  useLayoutEffect(() => {
    // Under Reduce Motion the page and sidebar move into place together.
    const slide = moving && !reducedMotion;
    const settled = moving && reducedMotion;
    const posture = !known;
    const { startSlide, placeAt } = slider;
    // The probe this commit mounts starts the slide as the UI thread mounts it (below); this is
    // the fallback, which a busy JS thread holds back past that mount.
    runOnUI(() => {
      "worklet";
      if (slide) startSlide(target, waits, stage, foldUiToken, foldJsVersion);
      else placeAt(target, settled, posture, foldUiToken, foldJsVersion);
    })();
  }, [slider, target, moving, reducedMotion, known, waits, stage, foldUiToken, foldJsVersion]);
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
    if (reducedMotion) slider.placeAt(slideTarget, true, false, foldUiToken, foldJsVersion);
    else slider.startSlide(slideTarget, waits, stage, foldUiToken, foldJsVersion);
    return {
      initialValues: { opacity: 0 },
      animations: { opacity: withTiming(0, { duration: 0 }) },
    };
  };
  // Upright the strip of page the sidebar pushed aside is too narrow to use, so it closes it: placed
  // wherever the edge stands aside or a drag holds it, so the detector a drag starts on stays for the whole drag (a fold
  // asked for as it starts would otherwise unmount it under the finger), and off the page at rest.
  const { dragging, stageToken } = slider;
  const stripLive = () => {
    "worklet";
    return dragging.get() || edge.get() > 0.5;
  };
  const stripStyle = useAnimatedStyle(() => {
    const live = stripLive();
    const x = live ? edge.get() : shellWidth + under;
    return {
      width: live ? Math.max(0, shellWidth - x) : 0,
      transform: [{ translateX: x }],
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
    if (dragsOn) {
      return { opacity: 1, transform: [{ translateX: edge.get() - paneWidth }] };
    }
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
  const pushStack = dragsOn && !anchored;
  const sidebarGround = useSidebarSurface(dragsOn && anchored).ground;
  const pageLeft = splitting ? (dragsOn ? 0 : narrowest) : -before;
  const pageStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: pushStack ? edge.get() : slides ? offset.get() : 0 }],
  }));
  const edgeStyle = useAnimatedStyle(() => ({ opacity: slides && offset.get() > 0 ? 1 : 0 }));
  // Beside the sidebar the page's screens keep the width the narrowest sidebar leaves them while
  // the edge slides, so they only move: the Duo's bar keeps the page's items only while nothing
  // clips, covers or falls short of its edge, and a width changing every frame lays every row out.
  const stackWidth = shellWidth - (anchored ? 0 : narrowest) - pageFold + under;
  const visible = useDerivedValue(() => shellWidth - edge.get() - pageFold);
  const contentEdge = anchored ? edge : null;
  const pageContent =
    splitting && (held.known || dragsOn)
      ? {
          width: shellWidth - target - pageFold,
          shellWidth: shellWidth - pageFold,
          openPaneWidth: dragsOn ? Math.max(0, shellWidth - split.sidebar - pageFold) : null,
          sliding: moving,
          narrowest: shellWidth - widest - pageFold,
          visible,
          contentEdge,
          pickEdge: waits ? edge : null,
        }
      : null;
  const pinned = pageContent !== null;
  const pageSlide = useMemo(
    () => (pinned ? { visible, contentEdge } : null),
    [pinned, visible, contentEdge],
  );
  const barTrailingReserve = pageContent?.sliding && props.rail === null ? target - narrowest : 0;
  const barAvailableWidth =
    splitting && shellWidth > 0 ? Math.max(0, stackWidth - barTrailingReserve - under) : null;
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
  // In landscape the page beside the open sidebar is a whole column, which keeps its own touches.
  const stripCloses = pushStack && splitMotion !== null;
  const splitStrip = stripCloses && !folded;
  const pageCovered = revealed || splitStrip;

  // Every view between the window and a chat's text counts against the 64 levels XCTest reads
  // before it loses the window, so the page is one view: it clips its own content, its shadow lies
  // beside it, and the close strip lies over it. The root paints nothing, so it stays flat.
  return (
    <View style={styles.fill}>
      <View
        pointerEvents="none"
        style={[StyleSheet.absoluteFill, { backgroundColor: sidebarGround }]}
      />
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
          style={[styles.drawer, { width: paneWidth, zIndex: dragsOn ? 1 : 0 }, drawerStyle]}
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
            { left: pageLeft, right: -under, borderRadius: radius, boxShadow: palette.pageShadow },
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
              left: pageLeft,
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
              <PageSlideContext value={pageSlide}>
                <PageContentWidthContext value={pageContent}>
                  {/* The bar lays out for the content's width in the slide's first frame: closing,
                    its trailing items ride in with the page's edge. Beside a vertical bar UIKit
                    folds the bar's empty item row into it, and an item added mid-slide brings
                    that row back, a bar's height off the transcript's end. */}
                  <BarTrailingReserveContext value={barTrailingReserve}>
                    <BarAnchoredLeadingContext value={anchored ? target : 0}>
                      <BarAvailableWidthContext value={barAvailableWidth}>
                        {props.children}
                      </BarAvailableWidthContext>
                    </BarAnchoredLeadingContext>
                  </BarTrailingReserveContext>
                </PageContentWidthContext>
              </PageSlideContext>
            </NativeColumnSlidingContext>
          </View>
          {split?.line && !dragsOn ? (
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
      {stripCloses && splitMotion ? (
        // The pushed-aside strip closes the sidebar on drag or tap while leaving the toggle and
        // the page's `< Back` unobstructed on the first tap.
        <GestureDetector gesture={slider.strip}>
          <Animated.View
            style={[
              styles.splitStrip,
              {
                top: split?.hasBack || chatBack ? split.toggle.top + MatterSpace.hit + 8 : 0,
              },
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
      ) : null}
      {splitMotion && split && !(folded && (split.hideToggle || chatBack)) ? (
        dragsOn ? (
          <GestureDetector gesture={slider.toggleTap}>
            <View
              hitSlop={8}
              style={[styles.toggleSpot, { left: split.toggle.left, top: split.toggle.top }]}
            >
              <MenuDisc drawer={splitMotion} shown sidebar touchHandledByParent />
            </View>
          </GestureDetector>
        ) : (
          <View style={[styles.toggleSpot, { left: split.toggle.left, top: split.toggle.top }]}>
            <MenuDisc drawer={splitMotion} shown sidebar />
          </View>
        )
      ) : null}
      {stage && held.from !== null ? (
        <SidebarPreviousFrame
          key={`previous-${held.slide}`}
          edge={edge}
          from={held.from}
          stageToken={stageToken}
          token={foldUiToken}
        />
      ) : null}
      {splitting && moving ? (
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

/** How long a tap's slide waits for the chat to rewrap before it starts without it. */
const REWRAP_WAIT_MS = 200;

/** How far the overlay's shadow reaches past its edge, which waits off screen with it. */
const OVERLAY_SHADOW = 48;

/** How long a new pose keeps still before the page lays out again in it. */
const POSE_SETTLE_MS = 600;
const COVERED_POSE_SETTLE_MS = 50;

const styles = StyleSheet.create({
  fill: { flex: 1 },
  drawer: { position: "absolute", top: 0, bottom: 0, left: 0 },
  page: { position: "absolute", top: 0, bottom: 0, right: 0 },
  pinned: { position: "absolute", top: 0, bottom: 0 },
  splitLine: { position: "absolute", top: 0, bottom: 0, left: 0, width: StyleSheet.hairlineWidth },
  clip: { overflow: "hidden" },
  continuous: { borderCurve: "continuous" },
  rim: { borderWidth: StyleSheet.hairlineWidth },
  strip: { position: "absolute", top: 0, bottom: 0, right: 0 },
  splitStrip: { position: "absolute", top: 0, bottom: 0, left: 0 },
  scrim: { ...StyleSheet.absoluteFill, backgroundColor: "black" },
  overlay: { borderRightWidth: StyleSheet.hairlineWidth },
  railCover: { position: "absolute", top: 0, bottom: 0 },
  toggleSpot: {
    position: "absolute",
    zIndex: 2,
    left: 0,
    width: MatterSpace.hit,
    height: MatterSpace.hit,
  },
  probe: { position: "absolute", top: 0, left: 0, width: 1, height: 1, opacity: 0 },
  leadGround: {
    position: "absolute",
    top: 0,
    bottom: 0,
    backgroundColor: MatterColors.sidebar,
  },
});
