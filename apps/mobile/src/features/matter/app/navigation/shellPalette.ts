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
  secondaryInk: "#6E6E73",
  disc: "#FFFFFF",
  discGradient: "linear-gradient(180deg, #FFFFFF 0%, #F7F7F7 100%)",
  discShadow:
    "0px 1px 2px rgba(0,0,0,0.06), 0px 4px 12px rgba(0,0,0,0.06), inset 0px 0px 0px 0.5px rgba(0,0,0,0.10)",
  navFill: "#FAFAFA",
  navGradient: "linear-gradient(180deg, #FFFFFF 0%, #F5F5F5 100%)",
  navShadow:
    "0px 8px 24px rgba(0,0,0,0.08), 0px 1px 3px rgba(0,0,0,0.06), inset 0px 0px 0px 0.5px rgba(0,0,0,0.10), inset 0px 1px 0px rgba(255,255,255,1)",
  pill: "#E4E4E4",
  iconSelected: "#000000",
  iconIdle: "#8E8E93",
  capsule: "#E9E9EE",
  composer: "#F8F8F8",
  composerGradient: "linear-gradient(180deg, #FFFFFF 0%, #F6F6F6 100%)",
  composerShadow:
    "0px 6px 20px rgba(0,0,0,0.07), 0px 1px 2px rgba(0,0,0,0.05), inset 0px 0px 0px 0.5px rgba(0,0,0,0.12), inset 0px 1px 0px rgba(255,255,255,1)",
  voice: "#4F74A8",
  /** The scenes' band under the nav fades their content out above it. */
  sceneFade: "linear-gradient(180deg, rgba(242,242,247,0) 0%, rgba(242,242,247,1) 100%)",
} as const;

const DARK: { readonly [Key in keyof typeof LIGHT]: string } = {
  ground: "#0B0B0C",
  drawer: "#161618",
  pageEdge: "rgba(255,255,255,0.10)",
  pageShadow: "-10px 0px 30px rgba(0,0,0,0.55)",
  ink: "#FFFFFF",
  secondaryInk: "#98989F",
  disc: "#1C1C1E",
  discGradient: "linear-gradient(180deg, #242426 0%, #1C1C1E 100%)",
  discShadow:
    "0px 1px 2px rgba(0,0,0,0.5), 0px 4px 12px rgba(0,0,0,0.35), inset 0px 0px 0px 0.5px rgba(255,255,255,0.14)",
  navFill: "#1C1C1E",
  navGradient: "linear-gradient(180deg, #232325 0%, #1C1C1E 100%)",
  navShadow:
    "0px 8px 24px rgba(0,0,0,0.5), 0px 1px 3px rgba(0,0,0,0.4), inset 0px 0px 0px 0.5px rgba(255,255,255,0.14), inset 0px 1px 0px rgba(255,255,255,0.06)",
  pill: "#3A3A3C",
  iconSelected: "#FFFFFF",
  iconIdle: "#8E8E93",
  capsule: "#232326",
  composer: "#1C1C1E",
  composerGradient: "linear-gradient(180deg, #222224 0%, #1C1C1E 100%)",
  composerShadow:
    "0px 6px 20px rgba(0,0,0,0.5), inset 0px 0px 0px 0.5px rgba(255,255,255,0.14), inset 0px 1px 0px rgba(255,255,255,0.05)",
  voice: "#4F74A8",
  sceneFade: "linear-gradient(180deg, rgba(0,0,0,0) 0%, rgba(0,0,0,1) 100%)",
};

export type ShellPalette = typeof DARK;

export function useShellPalette(): ShellPalette {
  return useColorScheme() === "dark" ? DARK : LIGHT;
}
