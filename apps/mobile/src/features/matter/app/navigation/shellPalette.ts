import { useColorScheme, type ColorValue } from "react-native";

import { MatterColors } from "../ui/tokens";

/**
 * The shell's own surfaces, taken from Chris's references (Sleeve's Home and drawer, Dockside's
 * nav) rather than UIKit's semantic colors, which they don't use. Shadows and gradients need
 * literal colors, so every value here is one per scheme.
 */
const LIGHT = {
  /** The page's leading edge while it slides. */
  pageEdge: "rgba(0,0,0,0.06)",
  pageShadow: "-10px 0px 30px rgba(0,0,0,0.1), -1px 0px 3px rgba(0,0,0,0.06)",
  ink: "#000000",
  secondaryInk: "#626262",
  iconSelected: "#000000",
  iconIdle: "#8E8E93",
  /** Dockside's search field: a step off the ground, lit along both edges, over a soft shadow. */
  field: "#F6F6F8",
  fieldShadow:
    "0px 6px 14px rgba(0,0,0,0.06), 0px 1px 2px rgba(0,0,0,0.04), inset 0px 0px 0px 0.75px rgba(0,0,0,0.14), inset 0px 1px 0px rgba(255,255,255,1), inset 0px -1.5px 0px rgba(255,255,255,1)",
  /** The scenes' band under the nav fades their content out above it. */
  sceneFade: "linear-gradient(180deg, rgba(242,242,247,0) 0%, rgba(242,242,247,1) 100%)",
} as const;

const DARK: { readonly [Key in keyof typeof LIGHT]: string } = {
  pageEdge: "rgba(255,255,255,0.18)",
  pageShadow: "-10px 0px 30px rgba(0,0,0,0.55)",
  ink: "#FFFFFF",
  secondaryInk: "#98989F",
  iconSelected: "#FFFFFF",
  iconIdle: "#8E8E93",
  field: "#1F1F22",
  fieldShadow:
    "0px 6px 14px rgba(0,0,0,0.45), inset 0px 0px 0px 0.75px rgba(255,255,255,0.12), inset 0px 1px 0px rgba(255,255,255,0.06)",
  sceneFade: "linear-gradient(180deg, rgba(0,0,0,0) 0%, rgba(0,0,0,1) 100%)",
};

export type ShellPalette = typeof DARK;

export function useShellPalette(): ShellPalette {
  return useColorScheme() === "dark" ? DARK : LIGHT;
}

/** The sidebar's ground and the fades that dissolve its rows into it. */
function sidebarSurface(rgb: string, ground: ColorValue) {
  return {
    ground,
    /** Where its list ends above the tabletop crease or a floating capsule. */
    end: `linear-gradient(180deg, rgba(${rgb},0) 0%, rgba(${rgb},1) 100%)`,
    /** Smooth bottom dissolve above the floating Liquid Glass filter capsule. */
    foot: `linear-gradient(180deg, rgba(${rgb},0) 0%, rgba(${rgb},0.52) 26%, rgba(${rgb},0.95) 46%, rgba(${rgb},1) 60%)`,
    /** Rows scrolling up under the sidebar's header fade out there. */
    top: `linear-gradient(0deg, rgba(${rgb},0) 0%, rgba(${rgb},1) 75%)`,
  };
}

const SIDEBAR_LIGHT = sidebarSurface("242,242,247", MatterColors.sidebar);
const SIDEBAR_DARK = sidebarSurface("28,28,30", MatterColors.sidebar);
/** Beside the flat Duo's page in landscape, a cooler step off the page's near white. */
const SIDEBAR_LANDSCAPE = sidebarSurface("230,233,239", "#E6E9EF");

export function useSidebarSurface(landscape: boolean) {
  if (useColorScheme() === "dark") return SIDEBAR_DARK;
  return landscape ? SIDEBAR_LANDSCAPE : SIDEBAR_LIGHT;
}
