import type { ReactNode } from "react";
import { StyleSheet, useColorScheme, View, type StyleProp, type ViewStyle } from "react-native";

import { GlassSurface, useGlassEffect } from "./GlassSurface";

/**
 * The selected item's platter inside a glass capsule, measured at 3x on UIKit's tab capsule: a
 * capsule about 44pt across, inset 2pt from the glass's edge; recessed in dark.
 */
export const GLASS_PLATTER = {
  light: "rgba(0, 0, 0, 0.075)",
  dark: "rgba(0, 0, 0, 0.69)",
  inset: 2,
} as const;

export function useGlassPlatter(): string {
  return useColorScheme() === "dark" ? GLASS_PLATTER.dark : GLASS_PLATTER.light;
}

/**
 * The composer card's material, for surfaces that hold content: Liquid Glass (the chrome blur
 * before iOS 26) on its own layer behind the content, so the content never sits inside the effect
 * view and the shadow stays outside the clip.
 */
export function GlassLayer(props: {
  readonly children?: ReactNode;
  readonly radius: number;
  readonly lightTint?: number;
  /** The page's ground, where it floats over the page's words and has words of its own. */
  readonly ground?: string | undefined;
  /** Clips the content to the corners; the shadow stays outside. */
  readonly clip?: boolean;
  readonly style?: StyleProp<ViewStyle>;
}) {
  const glass = useGlassEffect();
  const light = useColorScheme() === "light";
  return (
    <View style={props.style}>
      <View
        key={glass.key}
        collapsable={false}
        pointerEvents="none"
        style={StyleSheet.absoluteFill}
      >
        {props.ground ? <GlassBacking radius={props.radius} ground={props.ground} /> : null}
        <GlassSurface radius={props.radius} style={StyleSheet.absoluteFill} />
        {light && (props.lightTint ?? 0) > 0 && glass.ready ? (
          <View
            style={[
              StyleSheet.absoluteFill,
              {
                borderRadius: props.radius,
                borderCurve: "continuous",
                backgroundColor: `rgba(255, 255, 255, ${props.lightTint})`,
              },
            ]}
          />
        ) : null}
      </View>
      {props.clip ? (
        // Shrinks with a layer given less height than its content, so a list inside scrolls.
        <View
          style={{
            borderRadius: props.radius,
            borderCurve: "continuous",
            overflow: "hidden",
            flexShrink: 1,
          }}
        >
          {props.children}
        </View>
      ) : (
        props.children
      )}
    </View>
  );
}

/** Under the glass's own edge, so it never shows past the rim. */
const BACKING_INSET = 1;

/**
 * Behind glass that floats over a page's words: the page's own ground, for the glass to sample and
 * light as it does over the bare page. Painted on the glass, it would hide the rim and highlights.
 */
function GlassBacking(props: { readonly radius: number; readonly ground: string }) {
  return (
    <View
      pointerEvents="none"
      style={{
        position: "absolute",
        top: BACKING_INSET,
        bottom: BACKING_INSET,
        left: BACKING_INSET,
        right: BACKING_INSET,
        borderRadius: props.radius - BACKING_INSET,
        borderCurve: "continuous",
        backgroundColor: props.ground,
      }}
    />
  );
}

/**
 * The same material for controls: the content sits inside interactive glass, which answers the
 * touch itself as UIKit's bar buttons do. The overlay can overhang the glass.
 */
export function GlassControl(props: {
  readonly children?: ReactNode;
  readonly radius: number;
  readonly style?: StyleProp<ViewStyle>;
  /**
   * Laid out like the content over the glass, never clipped and never touched: badges that
   * overhang the capsule's rounded ends, as UIKit's do.
   */
  readonly overlay?: ReactNode;
  /** The page's ground, where it floats over the page's words and has words of its own. */
  readonly ground?: string | undefined;
}) {
  const glass = useGlassEffect();
  return (
    <View key={glass.key} collapsable={false}>
      {props.ground ? <GlassBacking radius={props.radius} ground={props.ground} /> : null}
      <GlassSurface radius={props.radius} style={props.style}>
        {props.children}
      </GlassSurface>
      {props.overlay ? (
        <View pointerEvents="none" style={[props.style, StyleSheet.absoluteFill]}>
          {props.overlay}
        </View>
      ) : null}
    </View>
  );
}
