import { BlurView } from "expo-blur";
import { GlassView, type GlassViewProps } from "expo-glass-effect";
import { createContext, use, useEffect, useState, type ReactNode } from "react";
import { StyleSheet, useColorScheme, useWindowDimensions, View } from "react-native";
import { useSafeAreaFrame } from "react-native-safe-area-context";

import { NATIVE_LIQUID_GLASS_SUPPORTED } from "../../../../native/native-glass";
import { useNativeLayoutMetrics } from "../../../../native/native-layout-metrics";
import { holdPostureCover, settledUnderPostureCover } from "../../../../native/posture-cover";
import { glassAppearance } from "./glassAppearance";
import { useGlassStyle } from "./glassStyleStore";

/**
 * Whether every view above the glass is fully opaque. UIKit skips a glass effect installed under a
 * fading parent and never draws it again, so a container that fades says so here, and its glass
 * materializes once the container is whole.
 */
export const GlassOpaqueContext = createContext(true);

/** UIKit's own rim and light whatever the Glass Style setting: the flat Duo's landscape shell. */
export const PlainGlassContext = createContext(false);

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
    ready: opaque && !waiting,
    key: waiting ? "mid-fold" : "settled",
  };
}

type GlassSurfaceProps = Omit<GlassViewProps, "glassEffectStyle" | "tintColor"> & {
  readonly radius: number;
  /** A merging control keeps its position while UIKit removes its material. */
  readonly materialized?: boolean;
};

/** UIKit draws beyond its bounds. Only clip the fallback blur or a separate content layer. */
export function GlassSurface({
  radius,
  materialized = true,
  isInteractive = true,
  colorScheme,
  style,
  children,
  ...props
}: GlassSurfaceProps) {
  const glass = useGlassEffect();
  const setting = useGlassStyle().value;
  const preference = use(PlainGlassContext) ? "regular" : setting;
  const system = useColorScheme();
  const dark = (colorScheme && colorScheme !== "auto" ? colorScheme : system) === "dark";
  const appearance = glassAppearance({
    radius,
    preference,
    dark,
    native: NATIVE_LIQUID_GLASS_SUPPORTED,
    materialized: materialized && glass.ready,
  });
  const surface = [appearance.surface, style];
  const rim = appearance.rim ? (
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, appearance.rim]} />
  ) : null;
  if (NATIVE_LIQUID_GLASS_SUPPORTED) {
    return (
      <GlassView
        {...props}
        glassEffectStyle={appearance.glassEffectStyle}
        colorScheme={colorScheme}
        isInteractive={isInteractive}
        style={surface}
      >
        {rim}
        {children}
      </GlassView>
    );
  }
  return (
    <View {...props} style={surface}>
      <BlurView
        tint="systemChromeMaterial"
        pointerEvents="none"
        style={[
          StyleSheet.absoluteFill,
          { borderRadius: radius, borderCurve: "continuous", overflow: "hidden" },
        ]}
      />
      {rim}
      {children}
    </View>
  );
}
