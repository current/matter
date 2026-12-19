import type { GlassStyle } from "./glassStyleStore";

const MATERIALIZED = {
  style: "regular",
  animate: true,
  animationDuration: 0.25,
} as const;
const DEMATERIALIZED = {
  style: "none",
  animate: true,
  animationDuration: 0.25,
} as const;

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

/** Both layered cards and interactive controls leave the native effect's outer edge visible. */
export function glassAppearance(input: {
  readonly radius: number;
  readonly preference: GlassStyle;
  readonly dark: boolean;
  readonly native: boolean;
  readonly materialized: boolean;
}) {
  const shape = { borderRadius: input.radius, borderCurve: "continuous" } as const;
  const custom = !input.native || (input.materialized && input.preference === "custom");
  const edge = input.dark ? EDGE.dark : EDGE.light;
  return {
    glassEffectStyle: input.materialized ? MATERIALIZED : DEMATERIALIZED,
    surface: custom ? { ...shape, boxShadow: edge.shadow } : shape,
    rim: custom
      ? { ...shape, boxShadow: edge.glow, borderWidth: RIM_WIDTH, borderColor: edge.rim }
      : null,
  };
}
