import type { ReactNode } from "react";
import { StyleSheet, useColorScheme, View, type StyleProp, type ViewStyle } from "react-native";

import { GlassSurface } from "../ui/GlassSurface";

// Sleeve's glass edge, measured on its reference: a grey hairline outside, a white glow inside
// that runs about 3pt deep at the top and 5pt at the foot, and a short shadow under the card.
const EDGE = {
  light: {
    rim: "rgba(0, 0, 0, 0.13)",
    glow: "inset 0px 2px 3px rgba(255, 255, 255, 0.95), inset 0px -4px 5px rgba(255, 255, 255, 0.95)",
    shadow: "0px 4px 12px rgba(0, 0, 0, 0.06)",
    veil: "rgba(255, 255, 255, 0.72)",
  },
  dark: {
    rim: "rgba(255, 255, 255, 0.12)",
    glow: "inset 0px 1px 1px rgba(255, 255, 255, 0.08)",
    shadow: "0px 4px 14px rgba(0, 0, 0, 0.4)",
    veil: "rgba(28, 28, 30, 0.72)",
  },
} as const;
// Two device pixels at 3x, as the reference draws its rim.
const RIM_WIDTH = 2 / 3;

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
        {/* A frost over the glass, so text scrolled behind the card stays a faint tint, not smudges. */}
        <View style={[StyleSheet.absoluteFill, shape, { backgroundColor: edge.veil }]} />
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
