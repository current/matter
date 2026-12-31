import type { DesignFrame } from "@t3tools/contracts/matterDesign/designCanvas";
import {
  DESIGN_SHADER_TAG,
  readDesignShaderLayer,
} from "@t3tools/shared/matterDesign/designCanvasShaders";

import { parseDeclarations } from "../../../matter/design/designCanvasInline.ts";

/** How many values of each kind the summary keeps, most used first. */
const SUMMARY_LIMITS = { fonts: 6, colors: 10, fontSizes: 8, radii: 5, spacing: 8 } as const;

const GENERIC_FAMILIES = new Set([
  "serif",
  "sans-serif",
  "monospace",
  "cursive",
  "fantasy",
  "system-ui",
  "-apple-system",
  "blinkmacsystemfont",
  "ui-sans-serif",
  "ui-serif",
  "ui-monospace",
  "ui-rounded",
  "inherit",
]);

const firstFamily = (list: string) => {
  for (const part of list.split(",")) {
    const family = part.trim().replace(/^["']|["']$/g, "");
    if (family !== "" && !GENERIC_FAMILIES.has(family.toLowerCase())) return family;
  }
  return undefined;
};

type Tally = Map<string, { uses: number; roles: Map<string, number> }>;

const count = (tally: Tally, value: string, role = "") => {
  const entry = tally.get(value) ?? { uses: 0, roles: new Map<string, number>() };
  entry.uses += 1;
  if (role !== "") entry.roles.set(role, (entry.roles.get(role) ?? 0) + 1);
  tally.set(value, entry);
};

const top = (tally: Tally, limit: number) =>
  [...tally.entries()]
    .toSorted((a, b) => b[1].uses - a[1].uses)
    .slice(0, limit)
    .map(([value, entry]) =>
      entry.roles.size === 0
        ? `${value} ×${entry.uses}`
        : `${value} (${[...entry.roles.entries()].map(([role, uses]) => `${role} ${uses}`).join(", ")})`,
    );

const COLOR = /#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?|oklch|oklab)\([^()]*\)/gi;
const LENGTH = /^-?\d*\.?\d+px$/;
/** A shader's colours, written by `designFrameStyles` as one declaration of its own. */
const SHADER_COLORS = "--matter-shader-colors";

const colorRole = (property: string) =>
  property === SHADER_COLORS
    ? "shader"
    : property === "color"
      ? "text"
      : property === "background" || property === "background-color"
        ? "fill"
        : property.startsWith("border") || property.startsWith("outline")
          ? "line"
          : property === "box-shadow"
            ? "shadow"
            : undefined;

/**
 * The fonts, colours, type sizes, radii and spacing a set of inline styles uses, most used
 * first: what a new frame reuses to match the canvas. Values are kept as written.
 */
export const summarizeDesignStyles = (styles: Iterable<string>) => {
  const fonts: Tally = new Map();
  const colors: Tally = new Map();
  const fontSizes: Tally = new Map();
  const radii: Tally = new Map();
  const spacing: Tally = new Map();
  for (const style of styles) {
    let declarations: ReturnType<typeof parseDeclarations>;
    try {
      declarations = parseDeclarations(style);
    } catch {
      continue;
    }
    for (const { prop, value } of declarations) {
      const property = prop.toLowerCase();
      if (property === "font-family") {
        const family = firstFamily(value);
        if (family !== undefined) count(fonts, family);
      } else if (property === "font") {
        const shorthand = /(\d*\.?\d+px)(?:\s*\/\s*\S+)?\s+(.+)$/.exec(value);
        const family = shorthand === null ? undefined : firstFamily(shorthand[2]!);
        if (family !== undefined) count(fonts, family);
        if (shorthand !== null) count(fontSizes, shorthand[1]!);
      } else if (property === "font-size") count(fontSizes, value.trim());
      else if (property.endsWith("radius")) {
        for (const token of value.split(/[\s/]+/)) if (token !== "") count(radii, token);
      } else if (
        property === "gap" ||
        property.endsWith("-gap") ||
        property.startsWith("padding")
      ) {
        for (const token of value.split(/\s+/))
          if (LENGTH.test(token) && Number.parseFloat(token) > 0) count(spacing, token);
      }
      const role = colorRole(property);
      if (role !== undefined)
        for (const [match] of value.matchAll(COLOR)) count(colors, match.toLowerCase(), role);
    }
  }
  return {
    fonts: top(fonts, SUMMARY_LIMITS.fonts),
    colors: top(colors, SUMMARY_LIMITS.colors),
    fontSizes: top(fontSizes, SUMMARY_LIMITS.fontSizes),
    radii: top(radii, SUMMARY_LIMITS.radii),
    spacing: top(spacing, SUMMARY_LIMITS.spacing),
  };
};

/** A frame's own style and every element's inline style, leaving out the insides of SVG icons. */
export const designFrameStyles = (frame: Pick<DesignFrame, "style" | "layers">) => {
  const nodes = new Map(frame.layers.nodes.map((node) => [node.id, node]));
  const styles: Array<string> = frame.style ? [frame.style] : [];
  const visit = (id: string) => {
    const node = nodes.get(id);
    if (node?.type !== "element") return;
    const style = node.attributes.style;
    if (style) styles.push(style);
    if (node.tag === DESIGN_SHADER_TAG) {
      const params = readDesignShaderLayer(node.attributes)?.params ?? {};
      const colors = Object.values(params).flatMap((value) =>
        Array.isArray(value)
          ? value
          : typeof value === "string" && value.startsWith("#")
            ? [value]
            : [],
      );
      if (colors.length > 0) styles.push(`${SHADER_COLORS}:${colors.join(" ")}`);
    }
    if (node.tag !== "svg") for (const child of node.children) visit(child);
  };
  for (const root of frame.layers.roots) visit(root);
  return styles;
};
