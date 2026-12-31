// Desktop-first breakpoints: a frame's width is the base, and a layer's override at a width
// applies at that width or narrower, narrower winning. Keyed by width, not name, so instances
// carry their main's overrides into any frame and renaming touches no layer.

import {
  DESIGN_FRAME_MAX_BREAKPOINTS,
  type DesignFrame,
  type DesignFrameBreakpoint,
} from "@t3tools/contracts/matterDesign/designCanvas";
import { declaredStyles } from "./designCanvasLayers.ts";

const PREFIX = "data-bp-style-";

/** The layer attribute holding a layer's declarations at `width` and narrower. */
export const designBreakpointStyleAttribute = (width: number) => `${PREFIX}${width}`;

/** The width an override attribute applies at, or null for any other attribute. */
export function designBreakpointWidthOfAttribute(name: string): number | null {
  if (!name.startsWith(PREFIX)) return null;
  const rest = name.slice(PREFIX.length);
  return /^[1-9]\d{1,3}$/.test(rest) ? Number(rest) : null;
}

/** Breakpoints the editor offers first, for a desktop frame. */
export const DESIGN_BREAKPOINT_PRESETS = [
  { name: "Tablet", width: 768 },
  { name: "Phone", width: 390 },
] as const;

/** Why a frame of `frameWidth` cannot hold these breakpoints, or null when it can. */
export function designBreakpointsProblem(
  frameWidth: number,
  breakpoints: ReadonlyArray<Pick<DesignFrameBreakpoint, "name" | "width">>,
): string | null {
  if (breakpoints.length > DESIGN_FRAME_MAX_BREAKPOINTS)
    return `A frame holds at most ${DESIGN_FRAME_MAX_BREAKPOINTS} breakpoints.`;
  const widths = new Set<number>();
  const names = new Set<string>();
  for (const breakpoint of breakpoints) {
    if (breakpoint.width >= frameWidth)
      return `Breakpoint "${breakpoint.name}" (${breakpoint.width}px) must be narrower than the frame (${frameWidth}px).`;
    if (widths.has(breakpoint.width)) return `Two breakpoints share ${breakpoint.width}px.`;
    const name = breakpoint.name.trim().toLowerCase();
    if (names.has(name)) return `Two breakpoints are named "${breakpoint.name}".`;
    widths.add(breakpoint.width);
    names.add(name);
  }
  return null;
}

/** Widest first, the order frames store them in and the cascade applies them. */
export const sortDesignBreakpoints = <B extends Pick<DesignFrameBreakpoint, "width">>(
  breakpoints: readonly B[],
): B[] => [...breakpoints].sort((a, b) => b.width - a.width);

/**
 * The override attributes that apply when the frame renders at `width`, in cascade order
 * (widest first, so later ones win).
 */
export function designBreakpointOverridesAt(
  attributes: Readonly<Record<string, string>>,
  width: number,
): Array<{ width: number; style: string }> {
  const found: Array<{ width: number; style: string }> = [];
  for (const [name, style] of Object.entries(attributes)) {
    const at = designBreakpointWidthOfAttribute(name);
    if (at !== null && width <= at) found.push({ width: at, style });
  }
  return found.sort((a, b) => b.width - a.width);
}

/** A layer's declarations as they apply at `width`: its style, then each matching override. */
export function designLayerStylesAt(
  attributes: Readonly<Record<string, string>>,
  width: number,
): Map<string, string> {
  const styles = declaredStyles(attributes.style ?? "");
  for (const override of designBreakpointOverridesAt(attributes, width))
    for (const [property, value] of declaredStyles(override.style)) styles.set(property, value);
  return styles;
}

/** The frame root's declarations at `width`: its style, then each matching breakpoint's. */
export function designFrameStylesAt(
  frame: Pick<DesignFrame, "style" | "breakpoints">,
  width: number,
): Map<string, string> {
  const styles = declaredStyles(frame.style ?? "");
  for (const breakpoint of sortDesignBreakpoints(frame.breakpoints ?? []))
    if (width <= breakpoint.width && breakpoint.style)
      for (const [property, value] of declaredStyles(breakpoint.style)) styles.set(property, value);
  return styles;
}

/** Declarations back to one `style` string. */
export const designStyleText = (styles: ReadonlyMap<string, string>) =>
  [...styles].map(([property, value]) => `${property}:${value}`).join(";");

/** The height the frame shows at `width`: a breakpoint's own, else the frame's. */
export function designFrameHeightAt(
  frame: Pick<DesignFrame, "width" | "height" | "breakpoints">,
  width: number,
): number {
  if (width >= frame.width) return frame.height;
  return (
    frame.breakpoints?.find((breakpoint) => breakpoint.width === width)?.height ?? frame.height
  );
}
