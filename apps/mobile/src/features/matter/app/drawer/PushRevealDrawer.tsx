import { useEffect, useLayoutEffect, useState, type ReactNode } from "react";
import {
  StyleSheet,
  useColorScheme,
  useWindowDimensions,
  View,
  type ColorValue,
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
import { useShellPalette } from "../navigation/shellPalette";
import { GlassOpaqueContext } from "../ui/GlassSurface";
import { withSteadyClock } from "../ui/steadyClock";
import { MatterColors, MatterSpace, useLayoutMargin } from "../ui/tokens";
import {
  DRAWER_REDUCED_TIMING,
  DRAWER_TAP_SPRING,
  withTapSpring,
  drawerDragOffset,
  drawerReleaseSpring,
  drawerSettlesOpen,
} from "./drawerMotion";
import { useDrawerRevealed, type DrawerMotion } from "./useDrawerMotion";

const dismissKeyboard = () => void KeyboardController.dismiss();
/** How far in from the leading edge a section's page starts its drag. */
const EDGE_WIDTH = 24;

/** The sidebar beside the page. */
export interface DrawerSplit {
  /** The sidebar's width, where the page starts. */
  readonly sidebar: number;
  /**
   * Half a half-open book's crease, which the sidebar ends in the middle of. Its band (UIKit's
   * division region, margins included) stands in for each side's own margin on the crease.
   */
  readonly fold: number;
  /** The shown page's ground, which its half of the crease takes. */
  readonly ground: ColorValue;
  /** A hairline parts the page from the sidebar, where their grounds are the same grey. */
  readonly line: boolean;
}

/**
 * Sleeve's push-reveal: the page slides aside over the drawer, following a drag 1:1 and springing
 * on with its speed. Home opens it with a drag anywhere, a section's first page only from its
 * leading edge (its rows keep their gestures), and never while typing. The strip left on screen
 * and a drag on the drawer close it.
 */
export function PushRevealDrawer(props: {
  readonly motion: DrawerMotion;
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
   * The full sidebar sliding over the page, which stays put, and over the pinned rail beside it:
   * upright on the Duo's inner display, and folded beside its vertical bar, which keeps the page's
   * bar items only while the page meets its edge. `motion` drives it in place of the page.
   */
  readonly overlay: ReactNode | null;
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
      page: make(false),
      strip: Gesture.Exclusive(make(false), tapClose),
      drawer: make(true),
    };
  });

  // The sidebar's width as the page's edge slides: the widest it has been since it last settled,
  // so its rows stay laid out under the page sliding over them.
  const target = split?.sidebar ?? 0;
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
      known: inPlace,
    });
  }
  const widest = Math.max(held.widest, target);
  const narrowest = Math.min(held.narrowest, target);
  const moving = held.moving;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the page's edge lives on the UI thread: the sidebar collapsing or expanding slides it to the sidebar's new width, a turn or the device folding puts it there at once
  useLayoutEffect(() => {
    const settleAt = (at: number) =>
      setHeld((now) =>
        now.target === at ? { ...now, widest: at, narrowest: at, moving: false } : now,
      );
    const done = (finished?: boolean) => {
      "worklet";
      if (finished) runOnJS(settleAt)(target);
    };
    // Under Reduce Motion the edge moves at once and the sidebar cross-fades in place.
    const slide = moving && !reducedMotion;
    const settled = moving && reducedMotion;
    // The commit that folds lays the page out at its new width and reaches the UI thread first, so
    // the slide starts in the frame that shows it, on a clock that waits out frames its views take.
    runOnUI(() => {
      "worklet";
      if (!slide) {
        cancelAnimation(edge);
        edge.set(target);
        if (settled) runOnJS(settleAt)(target);
        return;
      }
      // A fold turned back on its way keeps its momentum.
      edge.set(withSteadyClock(withTapSpring(target, done)));
    })();
  }, [edge, target, moving, reducedMotion]);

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

  const paneWidth = splitting ? widest : drawerWidth;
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
  const pageStyle = useAnimatedStyle(() =>
    splitting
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
      ? { width: shellWidth - target - pageFold, sliding: moving, visible }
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
  const drawerInsets = { ...insets, right: split?.fold ?? 0 };
  const overlayInsets = { ...insets, right: 0 };
  const cover = slides && props.rail?.side === "right" ? props.rail : null;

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
      <GestureDetector gesture={pans.drawer}>
        <Animated.View
          style={[styles.drawer, { width: paneWidth }, drawerStyle]}
          accessibilityElementsHidden={overlaying ? revealed : !revealed && !splitting}
          importantForAccessibility={
            (overlaying ? !revealed : revealed || splitting) ? "auto" : "no-hide-descendants"
          }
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
      <GestureDetector gesture={pans.page}>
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
          accessibilityElementsHidden={revealed}
          importantForAccessibility={revealed ? "no-hide-descendants" : "auto"}
        >
          {/* The Duo's bar takes the page's items only while the page reaches the window's edge,
              and a transform loses them, so the content moves by its layout. */}
          <View
            style={splitting ? [styles.pinned, { left: pageFold, width: stackWidth }] : styles.fill}
          >
            <NativeColumnSlidingContext value={moving}>
              <PageContentWidthContext value={pageContent}>
                {props.children}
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
  leadGround: {
    position: "absolute",
    top: 0,
    bottom: 0,
    backgroundColor: MatterColors.sidebar,
  },
});
