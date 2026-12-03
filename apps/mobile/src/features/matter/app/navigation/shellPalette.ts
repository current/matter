import { useColorScheme } from "react-native";

/**
 * The shell's own surfaces, taken from Chris's references (Sleeve's Home and drawer, Dockside's
 * nav) rather than UIKit's semantic colors, which they don't use. Shadows and gradients need
 * literal colors, so every value here is one per scheme.
 */
const LIGHT = {
  ground: "#F4F4F4",
  drawer: "#F0F0F5",
  /** The page's leading edge while it slides; light mode relies on the shadow alone. */
  pageEdge: "rgba(0,0,0,0)",
  pageShadow: "-10px 0px 30px rgba(0,0,0,0.10), -1px 0px 3px rgba(0,0,0,0.05)",
  ink: "#000000",
  secondaryInk: "#626262",
  /** Sleeve's header disc is the ground's grey, shaded under its top and lit along its bottom. */
  disc: "#F3F3F3",
  discGradient:
    "linear-gradient(180deg, #EEEEEE 0%, #ECECEC 22%, #F3F3F3 50%, #F5F5F5 80%, #FCFCFC 100%)",
  discShadow:
    "0px 2px 6px rgba(0,0,0,0.035), inset 0px 0px 0px 0.75px rgba(0,0,0,0.12), inset 0px -1.5px 1px rgba(255,255,255,1)",
  /**
   * Dockside's capsule is pressed into the ground rather than raised off it: the ground's grey
   * inside a crisp rim, shaded under its top edge and lit along its bottom, with barely a shadow.
   * It only sits on sections, so it takes their grouped ground.
   */
  navFill: "#F2F2F7",
  navGradient: "linear-gradient(180deg, #EDEDF2 0%, #F2F2F7 30%, #F2F2F7 100%)",
  navShadow:
    "inset 0px 0px 0px 0.75px rgba(0,0,0,0.13), inset 0px -5px 4px -2px rgba(255,255,255,0.95), inset 0px 5px 6px -4px rgba(0,0,0,0.05), 0px 1px 2px rgba(0,0,0,0.04)",
  pill: "#E0E0E5",
  iconSelected: "#000000",
  iconIdle: "#8E8E93",
  /** Dockside's search field: a step off the ground, lit along both edges, over a soft shadow. */
  field: "#F6F6F8",
  fieldShadow:
    "0px 6px 14px rgba(0,0,0,0.06), 0px 1px 2px rgba(0,0,0,0.04), inset 0px 0px 0px 0.75px rgba(0,0,0,0.14), inset 0px 1px 0px rgba(255,255,255,1), inset 0px -1.5px 0px rgba(255,255,255,1)",
  /** Sleeve's composer: flat near-white, lit along its top few points, in a crisp rim. */
  composer: "#F9F9F9",
  composerGradient: "linear-gradient(180deg, #FFFFFF 0%, #F9F9F9 5%, #F9F9F9 100%)",
  composerShadow:
    "0px 4px 14px rgba(0,0,0,0.05), inset 0px 0px 0px 0.75px rgba(0,0,0,0.20), inset 0px -1.5px 0px rgba(255,255,255,1)",
  voice: "#4F74A8",
  /** The scenes' band under the nav fades their content out above it. */
  sceneFade: "linear-gradient(180deg, rgba(242,242,247,0) 0%, rgba(242,242,247,1) 100%)",
} as const;

const DARK: { readonly [Key in keyof typeof LIGHT]: string } = {
  ground: "#0B0B0C",
  drawer: "#000000",
  pageEdge: "rgba(255,255,255,0.14)",
  pageShadow: "-10px 0px 30px rgba(0,0,0,0.55)",
  ink: "#FFFFFF",
  secondaryInk: "#98989F",
  disc: "#1C1C1E",
  discGradient: "linear-gradient(180deg, #19191B 0%, #1C1C1E 50%, #242426 100%)",
  discShadow:
    "0px 1px 2px rgba(0,0,0,0.5), 0px 4px 12px rgba(0,0,0,0.35), inset 0px 0px 0px 0.5px rgba(255,255,255,0.14), inset 0px -1px 1px rgba(255,255,255,0.06)",
  navFill: "#1C1C1E",
  navGradient: "linear-gradient(180deg, #161618 0%, #1C1C1E 30%, #1C1C1E 100%)",
  navShadow:
    "inset 0px 0px 0px 0.75px rgba(255,255,255,0.13), inset 0px -5px 4px -2px rgba(255,255,255,0.05), inset 0px 5px 6px -4px rgba(0,0,0,0.45), 0px 1px 2px rgba(0,0,0,0.4)",
  pill: "#3A3A3C",
  iconSelected: "#FFFFFF",
  iconIdle: "#8E8E93",
  field: "#1F1F22",
  fieldShadow:
    "0px 6px 14px rgba(0,0,0,0.45), inset 0px 0px 0px 0.75px rgba(255,255,255,0.12), inset 0px 1px 0px rgba(255,255,255,0.06)",
  composer: "#1C1C1E",
  composerGradient: "linear-gradient(180deg, #232325 0%, #1C1C1E 5%, #1C1C1E 100%)",
  composerShadow:
    "0px 6px 20px rgba(0,0,0,0.5), inset 0px 0px 0px 0.5px rgba(255,255,255,0.14), inset 0px 1px 0px rgba(255,255,255,0.05)",
  voice: "#4F74A8",
  sceneFade: "linear-gradient(180deg, rgba(0,0,0,0) 0%, rgba(0,0,0,1) 100%)",
};

export type ShellPalette = typeof DARK;

export function useShellPalette(): ShellPalette {
  return useColorScheme() === "dark" ? DARK : LIGHT;
}
