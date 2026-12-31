import type {
  DesignFrame,
  DesignFrameBreakpoint,
  DesignLayerTree,
} from "@t3tools/contracts/matterDesign/designCanvas";
import {
  designBreakpointWidthOfAttribute,
  designFrameHeightAt,
} from "@t3tools/shared/matterDesign/designCanvasBreakpoints";
import { isDesignMotionProperty, type DesignStyleSanitizer } from "./designMotion";

/**
 * Marks the elements breakpoint rules select: a layer with overrides holds its ID, the frame root
 * an empty value. Renderer-owned, so exports and previews without layer IDs select by it too.
 */
export const DESIGN_BREAKPOINT_TARGET_ATTRIBUTE = "data-matter-bp";

/** What the breakpoint rules depend on, to rebuild them only when it changes (null: none). */
export function designBreakpointKey(
  layers: DesignLayerTree,
  frameBreakpoints: readonly DesignFrameBreakpoint[] | undefined,
): string | null {
  const parts: string[] = [];
  for (const breakpoint of frameBreakpoints ?? [])
    if (breakpoint.style?.trim()) parts.push("", String(breakpoint.width), breakpoint.style);
  for (const node of layers.nodes) {
    if (node.type !== "element") continue;
    for (const name in node.attributes) {
      const value = node.attributes[name]!;
      if (designBreakpointWidthOfAttribute(name) !== null && value.trim())
        parts.push(node.id, name, value);
    }
  }
  return parts.length ? JSON.stringify(parts) : null;
}

/**
 * The frame's breakpoint stylesheet: per width, widest first so narrower ones win, an
 * `@container (max-width)` rule over the frame host (a size container) restyling the frame root
 * and each layer with overrides. Declarations are `!important` so they beat inline styles; motion
 * properties are left out, as for hover styles. Built through the CSSOM, like the motion sheet.
 */
export function designBreakpointCss(
  input: {
    layers: DesignLayerTree;
    frameBreakpoints: readonly DesignFrameBreakpoint[] | undefined;
  },
  sanitize: DesignStyleSanitizer,
): string {
  const byWidth = new Map<number, Array<[target: string, style: string]>>();
  const add = (width: number, target: string, style: string) => {
    if (!style.trim()) return;
    const rules = byWidth.get(width) ?? [];
    rules.push([target, style]);
    byWidth.set(width, rules);
  };
  for (const breakpoint of input.frameBreakpoints ?? [])
    add(breakpoint.width, "", breakpoint.style ?? "");
  for (const node of input.layers.nodes) {
    if (node.type !== "element") continue;
    for (const [name, value] of Object.entries(node.attributes)) {
      const width = designBreakpointWidthOfAttribute(name);
      if (width !== null) add(width, node.id, value);
    }
  }
  if (byWidth.size === 0) return "";
  const sheet = new CSSStyleSheet();
  for (const width of [...byWidth.keys()].toSorted((a, b) => b - a)) {
    const group = sheet.cssRules[
      sheet.insertRule(`@container (max-width: ${width}px){}`, sheet.cssRules.length)
    ] as CSSContainerRule;
    for (const [target, style] of byWidth.get(width)!) {
      const rule = group.cssRules[
        group.insertRule(
          `[${DESIGN_BREAKPOINT_TARGET_ATTRIBUTE}="${CSS.escape(target)}"]{}`,
          group.cssRules.length,
        )
      ] as CSSStyleRule;
      for (const [property, value] of sanitize(style))
        if (!isDesignMotionProperty(property)) rule.style.setProperty(property, value, "important");
    }
  }
  return [...sheet.cssRules].map((rule) => rule.cssText).join("\n");
}

/** The frame laid out at `width` (one of its breakpoints): that width and the height it shows there. */
export const designFrameAtWidth = <F extends Pick<DesignFrame, "width" | "height" | "breakpoints">>(
  frame: F,
  width: number,
): F =>
  width === frame.width ? frame : { ...frame, width, height: designFrameHeightAt(frame, width) };
