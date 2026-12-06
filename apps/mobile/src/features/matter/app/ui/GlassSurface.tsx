import { BlurView } from "expo-blur";
import { GlassView, type GlassViewProps } from "expo-glass-effect";
import { createContext, use, useEffect, useState, type ReactNode } from "react";
import { useWindowDimensions, type StyleProp, type ViewStyle } from "react-native";
import { useSafeAreaFrame } from "react-native-safe-area-context";

import { NATIVE_LIQUID_GLASS_SUPPORTED } from "../../../../native/native-glass";
import { useNativeLayoutMetrics } from "../../../../native/native-layout-metrics";
import { holdPostureCover, settledUnderPostureCover } from "../../../../native/posture-cover";

/**
 * Whether every view above the glass is fully opaque. UIKit skips a glass effect installed under a
 * fading parent and never draws it again, so a container that fades says so here, and its glass
 * materializes once the container is whole.
 */
export const GlassOpaqueContext = createContext(true);

const MATERIALIZED: GlassViewProps["glassEffectStyle"] = {
  style: "regular",
  animate: true,
  animationDuration: 0.25,
};
const DEMATERIALIZED: GlassViewProps["glassEffectStyle"] = {
  style: "none",
  animate: true,
  animationDuration: 0.25,
};

// UIKit also skips glass installed while the device folds or unfolds, so glass that mounts while
// the window changes size waits until it has kept its size a moment.
const SETTLE_MS = 600;
/** Under the settled posture cover UIKit has finished, so the size need only agree everywhere. */
const COVERED_SETTLE_MS = 50;
const GlassSizeSettledContext = createContext(true);

/** Tells the glass below whether the window has kept its size since it last changed. */
export function GlassSizeSettle(props: { readonly children: ReactNode }) {
  const window = useWindowDimensions();
  const frame = useSafeAreaFrame();
  const metrics = useNativeLayoutMetrics();
  // The safe area and UIKit's metrics trail the window by up to a second on a fold; the first
  // metrics, at launch, are no resize.
  const native = metrics ?? window;
  const size = `${window.width}x${window.height} ${frame.width}x${frame.height} ${native.width}x${native.height}`;
  const [settledSize, setSettledSize] = useState(size);
  const agreed =
    metrics !== null &&
    settledUnderPostureCover(metrics) &&
    metrics.width === window.width &&
    metrics.height === window.height &&
    frame.width === window.width &&
    frame.height === window.height;
  const delay = agreed ? COVERED_SETTLE_MS : SETTLE_MS;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a timer: the size counts as settled once it has kept still a moment
  useEffect(() => {
    if (settledSize === size) return;
    const release = holdPostureCover();
    const timer = setTimeout(() => setSettledSize(size), delay);
    return () => {
      clearTimeout(timer);
      release();
    };
  }, [size, settledSize, delay]);
  return (
    <GlassSizeSettledContext value={settledSize === size}>{props.children}</GlassSizeSettledContext>
  );
}

/**
 * The glass's style (regular once its container is whole, appearing as UIKit's glass does) and
 * the key for the view holding it. Glass already on screen keeps its effect through a fold. Glass
 * born during one gets a fresh view and a fresh holder once the fold ends: UIKit never draws a
 * view installed mid-fold, whatever style it takes later, and keeps that state on its superview.
 */
export function useGlassEffect() {
  const opaque = use(GlassOpaqueContext);
  const sizeSettled = use(GlassSizeSettledContext);
  const [waiting, setWaiting] = useState(!sizeSettled);
  if (waiting && sizeSettled) setWaiting(false);
  return {
    style: opaque && !waiting ? MATERIALIZED : DEMATERIALIZED,
    key: waiting ? "mid-fold" : "settled",
  };
}

/**
 * Liquid Glass for chrome that floats over content (never for content itself). UIKit's glass
 * already answers Reduce Transparency and Increase Contrast; before iOS 26 it is the chrome blur.
 * The view holding it takes `useGlassEffect().key`.
 */
export function GlassSurface(props: {
  readonly children?: ReactNode;
  readonly style?: StyleProp<ViewStyle>;
  /** Tappable chrome: the glass reacts to touch. */
  readonly interactive?: boolean;
}) {
  const glass = useGlassEffect();
  if (NATIVE_LIQUID_GLASS_SUPPORTED) {
    return (
      <GlassView
        glassEffectStyle={glass.style}
        isInteractive={props.interactive}
        style={[{ overflow: "hidden" }, props.style]}
      >
        {props.children}
      </GlassView>
    );
  }
  return (
    <BlurView tint="systemChromeMaterial" style={[{ overflow: "hidden" }, props.style]}>
      {props.children}
    </BlurView>
  );
}
