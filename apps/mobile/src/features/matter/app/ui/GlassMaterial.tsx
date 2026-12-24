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
  /** It floats over the words of a page and has words of its own. */
  readonly washed?: boolean;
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
        <GlassSurface radius={props.radius} style={StyleSheet.absoluteFill} />
        {props.washed && glass.ready ? (
          <GlassWash radius={props.radius} />
        ) : light && (props.lightTint ?? 0) > 0 && glass.ready ? (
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

/** The quiet ink keeps 4.5:1 on it over a black picture in light and a white one in dark. */
const GLASS_WASH = { light: "rgba(255, 255, 255, 0.78)", dark: "rgba(32, 32, 34, 0.9)" } as const;

/** Laid in glass that floats over words, so those under it don't read through its own. */
function GlassWash(props: { readonly radius: number }) {
  const dark = useColorScheme() === "dark";
  return (
    <View
      pointerEvents="none"
      style={[
        StyleSheet.absoluteFill,
        {
          borderRadius: props.radius,
          borderCurve: "continuous",
          backgroundColor: dark ? GLASS_WASH.dark : GLASS_WASH.light,
        },
      ]}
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
  /** It floats over the words of a page and has words of its own. */
  readonly washed?: boolean;
}) {
  const glass = useGlassEffect();
  return (
    <View key={glass.key} collapsable={false}>
      <GlassSurface radius={props.radius} style={props.style}>
        {props.washed && glass.ready ? <GlassWash radius={props.radius} /> : null}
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
