import type { ReactNode } from "react";
import { StyleSheet, useColorScheme, View, type StyleProp, type ViewStyle } from "react-native";

import { GlassSurface } from "../ui/GlassSurface";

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
 * The composer's card material, shared by the card and the panels that float above it: Liquid
 * Glass (the chrome blur before iOS 26) on its own layer behind the content, so the content never
 * sits inside the effect view and the shadow stays outside the clip.
 */
export function ComposerSurface(props: {
  readonly children?: ReactNode;
  readonly radius: number;
  /** Clips the content to the corners; the shadow stays outside. */
  readonly clip?: boolean;
  readonly style?: StyleProp<ViewStyle>;
}) {
  const edge = useColorScheme() === "dark" ? EDGE.dark : EDGE.light;
  const shape = { borderRadius: props.radius, borderCurve: "continuous" } as const;
  return (
    <View style={[shape, { boxShadow: edge.shadow }, props.style]}>
      <View pointerEvents="none" style={StyleSheet.absoluteFill}>
        <GlassSurface style={[StyleSheet.absoluteFill, shape]} />
        <View
          style={[
            StyleSheet.absoluteFill,
            shape,
            { boxShadow: edge.glow, borderWidth: RIM_WIDTH, borderColor: edge.rim },
          ]}
        />
      </View>
      {props.clip ? (
        <View style={[shape, { overflow: "hidden" }]}>{props.children}</View>
      ) : (
        props.children
      )}
    </View>
  );
}
