import { GlassView } from "expo-glass-effect";
import type { ReactNode } from "react";
import { StyleSheet, useColorScheme, View, type StyleProp, type ViewStyle } from "react-native";
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  type SharedValue,
} from "react-native-reanimated";

import { NATIVE_LIQUID_GLASS_SUPPORTED } from "../../../../native/native-glass";
import { useGlassStyle } from "./glassStyleStore";
import { GlassSurface, useGlassEffect } from "./GlassSurface";

// Sleeve's glass card, measured on its reference at 2x: the glass alone gives its #F9F9F9 face,
// lit by a white band ~3.5pt deep along the top and ~4.5pt along the foot, each fading over ~3pt;
// a hairline rim that reads darker down the sides, where no band covers it; and a short shadow
// under the card, none above.
const EDGE = {
  light: {
    rim: "rgba(0, 0, 0, 0.2)",
    glow:
      "inset 0px 5px 3px rgba(255, 255, 255, 1), inset 0px -6px 3px rgba(255, 255, 255, 1), " +
      "inset 0.5px 0px 0px rgba(0, 0, 0, 0.08), inset -0.5px 0px 0px rgba(0, 0, 0, 0.08)",
    // The glass draws a soft shadow of its own; this only tightens it under the card.
    shadow: "0px 4px 8px rgba(0, 0, 0, 0.035)",
  },
  dark: {
    rim: "rgba(255, 255, 255, 0.12)",
    glow: "inset 0px 1.5px 1px rgba(255, 255, 255, 0.1), inset 0px -2px 2px rgba(255, 255, 255, 0.04)",
    shadow: "0px 6px 16px rgba(0, 0, 0, 0.45), 0px 1px 2px rgba(0, 0, 0, 0.3)",
  },
} as const;
// The reference's one-pixel rim at 2x.
const RIM_WIDTH = 0.5;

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

function useEdge() {
  return useColorScheme() === "dark" ? EDGE.dark : EDGE.light;
}

function shapeOf(radius: number) {
  return { borderRadius: radius, borderCurve: "continuous" } as const;
}

function GlassRim(props: { readonly radius: number }) {
  const edge = useEdge();
  return (
    <View
      pointerEvents="none"
      style={[
        StyleSheet.absoluteFill,
        shapeOf(props.radius),
        { boxShadow: edge.glow, borderWidth: RIM_WIDTH, borderColor: edge.rim },
      ]}
    />
  );
}

/**
 * The composer card's material, for surfaces that hold content: Liquid Glass (the chrome blur
 * before iOS 26) on its own layer behind the content, so the content never sits inside the effect
 * view and the shadow stays outside the clip.
 */
export function GlassLayer(props: {
  readonly children?: ReactNode;
  readonly radius: number;
  /** Clips the content to the corners; the shadow stays outside. */
  readonly clip?: boolean;
  readonly style?: StyleProp<ViewStyle>;
  /**
   * How far the material reaches past the layer's trailing end (negative: short of it), while the
   * content stays where it is laid out: the composer stretching as the sidebar's edge slides.
   */
  readonly stretch?: SharedValue<number>;
}) {
  const edge = useEdge();
  const shape = shapeOf(props.radius);
  const glass = useGlassEffect();
  const glassStyle = useGlassStyle().value;
  const customRim = !NATIVE_LIQUID_GLASS_SUPPORTED || glassStyle === "custom";
  const stretch = props.stretch;
  const width = useSharedValue(0);
  const reach = useAnimatedStyle(() => {
    const delta = stretch?.get() ?? 0;
    const base = width.get();
    return {
      transform: [
        { translateX: delta / 2 },
        { scaleX: base > 0 ? Math.max(0, 1 + delta / base) : 1 },
      ],
    };
  });
  return (
    <View
      onLayout={stretch ? (event) => width.set(event.nativeEvent.layout.width) : undefined}
      style={[shape, !stretch && customRim ? { boxShadow: edge.shadow } : null, props.style]}
    >
      <Animated.View
        key={glass.key}
        pointerEvents="none"
        style={[
          StyleSheet.absoluteFill,
          stretch ? [shape, customRim ? { boxShadow: edge.shadow } : null] : null,
          reach,
        ]}
      >
        <GlassSurface style={[StyleSheet.absoluteFill, shape]} />
        {customRim ? <GlassRim radius={props.radius} /> : null}
      </Animated.View>
      {props.clip ? (
        // Shrinks with a layer given less height than its content, so a list inside scrolls.
        <View style={[shape, { overflow: "hidden", flexShrink: 1 }]}>{props.children}</View>
      ) : (
        props.children
      )}
    </View>
  );
}

/**
 * The same material for controls: the content sits inside interactive glass, which answers the
 * touch itself as UIKit's bar buttons do. `style` lays out the glass and what it holds; the
 * shadow's box takes no layout of its own, so it hugs the glass.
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
}) {
  const edge = useEdge();
  const shape = shapeOf(props.radius);
  const glass = useGlassEffect();
  const glassStyle = useGlassStyle().value;
  const customRim = !NATIVE_LIQUID_GLASS_SUPPORTED || glassStyle === "custom";
  return (
    <View key={glass.key} style={[shape, customRim ? { boxShadow: edge.shadow } : null]}>
      {NATIVE_LIQUID_GLASS_SUPPORTED ? (
        <GlassView glassEffectStyle={glass.style} isInteractive style={[shape, props.style]}>
          {customRim ? <GlassRim radius={props.radius} /> : null}
          {props.children}
        </GlassView>
      ) : (
        <View style={[shape, props.style]}>
          <GlassSurface style={[StyleSheet.absoluteFill, shape]} />
          <GlassRim radius={props.radius} />
          {props.children}
        </View>
      )}
      {props.overlay ? (
        <View pointerEvents="none" style={[props.style, StyleSheet.absoluteFill]}>
          {props.overlay}
        </View>
      ) : null}
    </View>
  );
}
