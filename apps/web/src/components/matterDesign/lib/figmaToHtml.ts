// Figma's node changes as canvas HTML: frames and groups become divs (auto layout as flex),
// shapes divs with their fills, strokes, radii and effects, text paragraphs with styled runs,
// vectors inline SVG from their geometry. The data is untrusted: every field is read through a
// type check, every string is escaped, and the canvas's own sanitizer still checks the result.

import type { KiwiValue } from "./kiwi";

type Rec = { [field: string]: KiwiValue };
type Vec = { x: number; y: number };
/** Figma's 2×3 matrix in CSS order: x' = a·x + c·y + tx, y' = b·x + d·y + ty. */
type Matrix = { a: number; b: number; c: number; d: number; tx: number; ty: number };
type Color = { r: number; g: number; b: number; a: number };
type Box = { x: number; y: number; width: number; height: number };
type Style = [property: string, value: string][];

/** What a paste could not carry over, by kind, with how many times it happened. */
export type FigmaNoteKind =
  | "image"
  | "vector"
  | "mask"
  | "gradient"
  | "text-paint"
  | "instance"
  | "unsupported"
  | "too-many";

export type FigmaPasteRoot = {
  name: string;
  /** Its box, relative to the top left of all pasted roots. */
  box: Box;
  /** The whole root as one absolutely placed layer. */
  html: string;
  /** For a frame, component or section: its own styles and its children, to become a frame. */
  frame: { style: Record<string, string>; children: string[] } | null;
};

export type FigmaPaste = {
  roots: FigmaPasteRoot[];
  /** The size of all roots together. */
  width: number;
  height: number;
  /** All roots as layers, placed relative to each other. */
  html: string;
  /** Font families the text uses. */
  fonts: string[];
  notes: Partial<Record<FigmaNoteKind, number>>;
};

const MAX_LAYERS = 2500;
const PLACEHOLDER = "#e5e5e5";
const IDENTITY: Matrix = { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 };
const FRAME_TYPES = new Set(["FRAME", "SYMBOL", "INSTANCE", "SECTION"]);
const VECTOR_TYPES = new Set(["VECTOR", "STAR", "REGULAR_POLYGON", "BOOLEAN_OPERATION"]);
const BOX_TYPES = new Set(["RECTANGLE", "ROUNDED_RECTANGLE", "ELLIPSE"]);
const SILENT_TYPES = new Set(["SLICE", "NONE", "DOCUMENT", "CANVAS", "VARIABLE_SET", "VARIABLE"]);
const BLEND_MODES: Record<string, string> = {
  DARKEN: "darken",
  MULTIPLY: "multiply",
  LINEAR_BURN: "plus-darker",
  COLOR_BURN: "color-burn",
  LIGHTEN: "lighten",
  SCREEN: "screen",
  LINEAR_DODGE: "plus-lighter",
  COLOR_DODGE: "color-dodge",
  OVERLAY: "overlay",
  SOFT_LIGHT: "soft-light",
  HARD_LIGHT: "hard-light",
  DIFFERENCE: "difference",
  EXCLUSION: "exclusion",
  HUE: "hue",
  SATURATION: "saturation",
  COLOR: "color",
  LUMINOSITY: "luminosity",
};
const JUSTIFY: Record<string, string> = {
  CENTER: "center",
  MAX: "flex-end",
  SPACE_BETWEEN: "space-between",
  SPACE_EVENLY: "space-evenly",
};
const ALIGN: Record<string, string> = { CENTER: "center", MAX: "flex-end", BASELINE: "baseline" };
const WEIGHTS: [RegExp, number][] = [
  [/thin|hairline/, 100],
  [/extra\s*light|ultra\s*light/, 200],
  [/semi\s*bold|demi\s*bold/, 600],
  [/extra\s*bold|ultra\s*bold/, 800],
  [/black|heavy/, 900],
  [/light/, 300],
  [/medium/, 500],
  [/bold/, 700],
];

const isRec = (value: unknown): value is Rec =>
  typeof value === "object" &&
  value !== null &&
  !Array.isArray(value) &&
  !(value instanceof Uint8Array);
const num = (value: unknown, fallback = 0) =>
  typeof value === "number" && Number.isFinite(value) ? value : fallback;
const optNum = (value: unknown) =>
  typeof value === "number" && Number.isFinite(value) ? value : undefined;
const str = (value: unknown) => (typeof value === "string" ? value : undefined);
const recs = (value: unknown): Rec[] => (Array.isArray(value) ? value.filter(isRec) : []);
const clamp01 = (value: number) => Math.min(1, Math.max(0, value));

/** A number for CSS: at most two decimals, no `-0`. */
const fmt = (value: number) => {
  const rounded = Math.round(value * 100) / 100;
  return String(rounded === 0 ? 0 : rounded);
};
const px = (value: number) => (Math.abs(value) < 0.005 ? "0" : `${fmt(value)}px`);
const pct = (value: number) => `${fmt(value * 100)}%`;
const escapeText = (value: string) =>
  value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
const escapeAttribute = (value: string) => escapeText(value).replaceAll('"', "&quot;");
const css = (style: Style) => style.map(([property, value]) => `${property}:${value}`).join(";");

const guidKey = (value: unknown) =>
  isRec(value) ? `${num(value.sessionID)}:${num(value.localID)}` : null;
const vec = (value: unknown, fallback: Vec = { x: 0, y: 0 }): Vec =>
  isRec(value) ? { x: num(value.x), y: num(value.y) } : fallback;
const matrix = (value: unknown): Matrix =>
  isRec(value)
    ? {
        a: num(value.m00, 1),
        b: num(value.m10),
        c: num(value.m01),
        d: num(value.m11, 1),
        tx: num(value.m02),
        ty: num(value.m12),
      }
    : IDENTITY;
const color = (value: unknown): Color =>
  isRec(value)
    ? {
        r: clamp01(num(value.r)),
        g: clamp01(num(value.g)),
        b: clamp01(num(value.b)),
        a: clamp01(num(value.a, 1)),
      }
    : { r: 0, g: 0, b: 0, a: 1 };

function cssColor({ r, g, b, a }: Color, opacity = 1): string {
  const channels = [r, g, b].map((channel) => Math.round(channel * 255));
  const alpha = Math.round(a * opacity * 1000) / 1000;
  if (alpha >= 1)
    return `#${channels.map((channel) => channel.toString(16).padStart(2, "0")).join("")}`;
  return `rgba(${channels.join(",")},${alpha})`;
}

const round4 = (value: number) => String(Math.round(value * 10000) / 10000 || 0);
/** The rotation, scale or flip of a matrix, applied from the top left (no translation). */
const linearCss = (m: Matrix) => `matrix(${[m.a, m.b, m.c, m.d].map(round4).join(",")},0,0)`;
const hasLinearPart = (m: Matrix) =>
  Math.abs(m.a - 1) > 1e-4 ||
  Math.abs(m.b) > 1e-4 ||
  Math.abs(m.c) > 1e-4 ||
  Math.abs(m.d - 1) > 1e-4;
const apply = (m: Matrix, x: number, y: number): Vec => ({
  x: m.a * x + m.c * y + m.tx,
  y: m.b * x + m.d * y + m.ty,
});
function invert(m: Matrix): Matrix | null {
  const det = m.a * m.d - m.b * m.c;
  if (Math.abs(det) < 1e-12) return null;
  return {
    a: m.d / det,
    b: -m.b / det,
    c: -m.c / det,
    d: m.a / det,
    tx: (m.c * m.ty - m.d * m.tx) / det,
    ty: (m.b * m.tx - m.a * m.ty) / det,
  };
}
const multiply = (left: Matrix, right: Matrix): Matrix => ({
  a: left.a * right.a + left.c * right.b,
  b: left.b * right.a + left.d * right.b,
  c: left.a * right.c + left.c * right.d,
  d: left.b * right.c + left.d * right.d,
  tx: left.a * right.tx + left.c * right.ty + left.tx,
  ty: left.b * right.tx + left.d * right.ty + left.ty,
});

const sizeOf = (node: Rec) => vec(node.size);
/** The axis-aligned box of a node in its parent's space. */
function boundsOf(node: Rec): Box {
  const size = sizeOf(node);
  const m = matrix(node.transform);
  const corners = [
    apply(m, 0, 0),
    apply(m, size.x, 0),
    apply(m, 0, size.y),
    apply(m, size.x, size.y),
  ];
  const xs = corners.map((point) => point.x);
  const ys = corners.map((point) => point.y);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
}
const union = (boxes: readonly Box[]): Box | null => {
  if (boxes.length === 0) return null;
  const x = Math.min(...boxes.map((box) => box.x));
  const y = Math.min(...boxes.map((box) => box.y));
  const right = Math.max(...boxes.map((box) => box.x + box.width));
  const bottom = Math.max(...boxes.map((box) => box.y + box.height));
  return { x, y, width: right - x, height: bottom - y };
};

type Paint = {
  type: string;
  color: Color;
  opacity: number;
  stops: { color: Color; position: number }[];
  transform: Matrix;
};

function paintsOf(value: unknown): Paint[] {
  return recs(value)
    .filter((paint) => paint.visible !== false)
    .map((paint) => ({
      type: str(paint.type) ?? "SOLID",
      color: color(paint.color),
      opacity: clamp01(num(paint.opacity, 1)),
      stops: recs(paint.stops ?? paint.stopsVar).map((stop) => ({
        color: color(stop.color),
        position: clamp01(num(stop.position)),
      })),
      transform: matrix(paint.transform),
    }))
    .filter((paint) => paint.opacity > 0);
}

/** Override entries for the nodes below an instance: a path of node keys and fields to merge. */
type Override = { path: string[]; fields: Rec };

type Context = {
  nodes: Map<string, Rec>;
  children: Map<string, Rec[]>;
  blobs: Uint8Array[];
  notes: Partial<Record<FigmaNoteKind, number>>;
  fonts: Map<string, string>;
  layers: number;
  /** Component keys being expanded, so a component that holds itself stops. */
  expanding: Set<string>;
};

const note = (context: Context, kind: FigmaNoteKind, count = 1) => {
  context.notes[kind] = (context.notes[kind] ?? 0) + count;
};

/** The key an instance override names a node by. */
const overrideKeyOf = (node: Rec) => guidKey(node.overrideKey) ?? guidKey(node.guid);

function withOverrides(node: Rec, overrides: readonly Override[]): Rec {
  const key = overrideKeyOf(node);
  const merged: Rec = { ...node };
  for (const { path, fields } of overrides)
    if (path.length === 1 && path[0] === key) Object.assign(merged, fields);
  return merged;
}

function overridesOf(value: unknown): Override[] {
  return recs(value).flatMap((entry) => {
    const guids =
      isRec(entry.guidPath) && Array.isArray(entry.guidPath.guids) ? entry.guidPath.guids : [];
    const path = guids.map(guidKey).filter((key): key is string => key !== null);
    if (path.length === 0) return [];
    const { guidPath: _path, guid: _guid, parentIndex: _parent, ...fields } = entry;
    return [{ path, fields }];
  });
}

/** A node's children, and for an instance without its own the component's, with overrides. */
function childrenOf(
  node: Rec,
  overrides: readonly Override[],
  context: Context,
): { children: Rec[]; overrides: Override[] } {
  const key = guidKey(node.guid);
  const own = (key && context.children.get(key)) || [];
  if (str(node.type) !== "INSTANCE" || own.length > 0)
    return { children: own, overrides: [...overrides] };
  const symbolData = isRec(node.symbolData) ? node.symbolData : {};
  const symbolKey = guidKey(symbolData.symbolID);
  const symbol = symbolKey ? context.nodes.get(symbolKey) : undefined;
  if (!symbol || !symbolKey || context.expanding.has(symbolKey)) {
    note(context, "instance");
    return { children: [], overrides: [] };
  }
  const instanceKey = overrideKeyOf(node);
  // Outer overrides come last so they win over the instance's own.
  const inner = [
    ...overridesOf(node.derivedSymbolData),
    ...overridesOf(symbolData.symbolOverrides),
    ...overrides
      .filter(({ path }) => path.length > 1 && path[0] === instanceKey)
      .map(({ path, fields }) => ({ path: path.slice(1), fields })),
  ];
  return { children: context.children.get(symbolKey) ?? [], overrides: inner };
}

/** Where a parent puts its children: in flow (auto layout) or at their positions. */
type Parent = { flow: "row" | "column" | null; origin: Vec };

/** Whether an axis sizes to its content: auto-layout hug, or auto-sized text. */
function hugs(node: Rec): { x: boolean; y: boolean } {
  if (str(node.type) === "TEXT") {
    const resize = str(node.textAutoResize);
    return {
      x: resize === "WIDTH_AND_HEIGHT",
      y: resize === "WIDTH_AND_HEIGHT" || resize === "HEIGHT",
    };
  }
  const mode = str(node.stackMode);
  if (mode !== "HORIZONTAL" && mode !== "VERTICAL") return { x: false, y: false };
  const primary = /^RESIZE_TO_FIT/.test(str(node.stackPrimarySizing) ?? "");
  const counter = /^RESIZE_TO_FIT/.test(str(node.stackCounterSizing) ?? "");
  return mode === "HORIZONTAL" ? { x: primary, y: counter } : { x: counter, y: primary };
}

/**
 * Children of a group are placed in the group's parent's space (as Figma's plugin API
 * documents). If they turn out to be in the group's own space instead, they are used as is.
 */
function groupOrigin(group: Rec, children: readonly Rec[]): Vec {
  const bounds = boundsOf(group);
  const content = union(children.map(boundsOf));
  if (
    content &&
    Math.abs(content.x - bounds.x) > 1 &&
    Math.abs(content.x) < 1 &&
    Math.abs(content.y) < 1
  )
    return { x: 0, y: 0 };
  return { x: bounds.x, y: bounds.y };
}

/** Position and size in the parent: absolute at its transform, or a flex item. */
function placement(node: Rec, parent: Parent, container: boolean): Style {
  const style: Style = [];
  const size = sizeOf(node);
  const hug = hugs(node);
  const group = str(node.type) === "GROUP";
  const bounds = boundsOf(node);
  const width = group ? bounds.width : size.x;
  const height = group ? bounds.height : size.y;
  if (!parent.flow || str(node.stackPositioning) === "ABSOLUTE") {
    style.push(["position", "absolute"]);
    const m = matrix(node.transform);
    if (group) {
      style.push(["left", px(bounds.x - parent.origin.x)], ["top", px(bounds.y - parent.origin.y)]);
    } else {
      style.push(["left", px(m.tx - parent.origin.x)], ["top", px(m.ty - parent.origin.y)]);
      if (hasLinearPart(m)) style.push(["transform-origin", "0 0"], ["transform", linearCss(m)]);
    }
    if (!hug.x) style.push(["width", px(width)]);
    if (!hug.y) style.push(["height", px(height)]);
    return style;
  }
  if (container) style.push(["position", "relative"]);
  const row = parent.flow === "row";
  const grow = num(node.stackChildPrimaryGrow) > 0;
  const stretch = str(node.stackChildAlignSelf) === "STRETCH";
  const [primary, counter] = row ? (["width", "height"] as const) : (["height", "width"] as const);
  const [primaryHug, counterHug] = row ? [hug.x, hug.y] : [hug.y, hug.x];
  const [primarySize, counterSize] = row ? [width, height] : [height, width];
  if (grow) style.push(["flex", "1 1 0"], [`min-${primary}`, "0"]);
  else {
    style.push(["flex-shrink", "0"]);
    if (!primaryHug) style.push([primary, px(primarySize)]);
  }
  if (stretch) style.push(["align-self", "stretch"]);
  else if (!counterHug) style.push([counter, px(counterSize)]);
  return style;
}

/** A Figma gradient's handles in the node's pixel space: `inverse(paint transform) · size`. */
function gradientSpace(paint: Paint, width: number, height: number): Matrix | null {
  const inverse = invert(paint.transform);
  if (!inverse) return null;
  return multiply({ a: width, b: 0, c: 0, d: height, tx: 0, ty: 0 }, inverse);
}

const stopList = (paint: Paint, position: (offset: number) => string) =>
  paint.stops
    .map((stop) => `${cssColor(stop.color, paint.opacity)} ${position(stop.position)}`)
    .join(",");

/** One paint as a CSS background layer. */
function paintLayer(paint: Paint, width: number, height: number, context: Context): string {
  if (paint.type === "SOLID") {
    const value = cssColor(paint.color, paint.opacity);
    return `linear-gradient(${value},${value})`;
  }
  if (!paint.type.startsWith("GRADIENT_")) {
    note(context, "image");
    return `linear-gradient(${PLACEHOLDER},${PLACEHOLDER})`;
  }
  const space = gradientSpace(paint, width, height);
  const first = paint.stops[0];
  if (!space || !first) return "none";
  if (paint.type === "GRADIENT_LINEAR") {
    const start = apply(space, 0, 0.5);
    const end = apply(space, 1, 0.5);
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    const angle = Math.atan2(dx, -dy);
    const ux = Math.sin(angle);
    const uy = -Math.cos(angle);
    const length = Math.abs(width * ux) + Math.abs(height * uy);
    if (length < 1e-6 || Math.hypot(dx, dy) < 1e-6) {
      const value = cssColor(first.color, paint.opacity);
      return `linear-gradient(${value},${value})`;
    }
    const lineStart = { x: width / 2 - (length / 2) * ux, y: height / 2 - (length / 2) * uy };
    const offset = (t: number) =>
      pct(((start.x + t * dx - lineStart.x) * ux + (start.y + t * dy - lineStart.y) * uy) / length);
    return `linear-gradient(${fmt((angle * 180) / Math.PI)}deg,${stopList(paint, offset)})`;
  }
  const center = apply(space, 0.5, 0.5);
  const at = `${pct(width ? center.x / width : 0.5)} ${pct(height ? center.y / height : 0.5)}`;
  if (paint.type === "GRADIENT_ANGULAR") {
    const handle = apply(space, 1, 0.5);
    const angle = (Math.atan2(handle.x - center.x, -(handle.y - center.y)) * 180) / Math.PI;
    return `conic-gradient(from ${fmt(angle)}deg at ${at},${stopList(paint, pct)})`;
  }
  if (paint.type !== "GRADIENT_RADIAL") note(context, "gradient");
  const a = apply(space, 1, 0.5);
  const b = apply(space, 0.5, 1);
  const rx = Math.hypot(a.x - center.x, a.y - center.y);
  const ry = Math.hypot(b.x - center.x, b.y - center.y);
  return `radial-gradient(${px(rx)} ${px(ry)} at ${at},${stopList(paint, pct)})`;
}

/** Fills as `background`: Figma lists them bottom first, CSS top first. */
function background(
  paints: readonly Paint[],
  width: number,
  height: number,
  context: Context,
): Style {
  if (paints.length === 0) return [];
  const layers = paints.map((paint) => paintLayer(paint, width, height, context)).reverse();
  // One flat layer (a solid colour or a placeholder) is just that colour.
  const flat =
    layers.length === 1 ? /^linear-gradient\(([^,]+|rgba\([^)]*\)),\1\)$/.exec(layers[0]!) : null;
  return [["background", flat ? flat[1]! : layers.join(",")]];
}

/** The colour a paint stands for where only a colour fits (text, strokes). */
function solidOf(paints: readonly Paint[], context: Context, kind: FigmaNoteKind): string | null {
  const top = paints.at(-1);
  if (!top) return null;
  if (top.type === "SOLID") return cssColor(top.color, top.opacity);
  note(context, kind);
  const stop = top.stops[0];
  return stop ? cssColor(stop.color, top.opacity) : PLACEHOLDER;
}

type Effect = { type: string; color: Color; offset: Vec; radius: number; spread: number };
const effectsOf = (node: Rec): Effect[] =>
  recs(node.effects)
    .filter((effect) => effect.visible !== false)
    .map((effect) => ({
      type: str(effect.type) ?? "",
      color: color(effect.color),
      offset: vec(effect.offset),
      radius: Math.max(0, num(effect.radius)),
      spread: num(effect.spread),
    }));

/** Effects as shadows and filters; `text` makes shadows text shadows, `svg` filter shadows. */
function effectStyle(
  node: Rec,
  target: "box" | "text" | "svg",
  extraShadows: string[] = [],
): Style {
  const style: Style = [];
  const shadows: string[] = [];
  const filters: string[] = [];
  for (const effect of effectsOf(node)) {
    const shadow = `${px(effect.offset.x)} ${px(effect.offset.y)} ${px(effect.radius)}`;
    const tint = cssColor(effect.color);
    if (effect.type === "DROP_SHADOW" || effect.type === "INNER_SHADOW") {
      const inner = effect.type === "INNER_SHADOW";
      if (target === "box")
        shadows.push(`${inner ? "inset " : ""}${shadow} ${px(effect.spread)} ${tint}`);
      else if (!inner && target === "text") shadows.push(`${shadow} ${tint}`);
      else if (!inner)
        filters.push(
          `drop-shadow(${px(effect.offset.x)} ${px(effect.offset.y)} ${px(effect.radius / 2)} ${tint})`,
        );
    } else if (effect.type === "FOREGROUND_BLUR" || effect.type === "LAYER_BLUR")
      filters.push(`blur(${px(effect.radius / 2)})`);
    else if (effect.type === "BACKGROUND_BLUR")
      style.push(["backdrop-filter", `blur(${px(effect.radius / 2)})`]);
  }
  // Figma lists effects bottom first; CSS paints the first shadow on top.
  const all = [...shadows.reverse(), ...extraShadows];
  if (all.length) style.push([target === "text" ? "text-shadow" : "box-shadow", all.join(",")]);
  if (filters.length) style.push(["filter", filters.join(" ")]);
  return style;
}

function layerStyle(node: Rec): Style {
  const style: Style = [];
  const opacity = num(node.opacity, 1);
  if (opacity < 1) style.push(["opacity", fmt(Math.max(0, opacity))]);
  const blend = BLEND_MODES[str(node.blendMode) ?? ""];
  if (blend) style.push(["mix-blend-mode", blend]);
  return style;
}

function radiusStyle(node: Rec): Style {
  if (str(node.type) === "ELLIPSE") return [["border-radius", "50%"]];
  if (node.rectangleCornerRadiiIndependent === true) {
    const corners = [
      node.rectangleTopLeftCornerRadius,
      node.rectangleTopRightCornerRadius,
      node.rectangleBottomRightCornerRadius,
      node.rectangleBottomLeftCornerRadius,
    ].map((value) => Math.max(0, num(value)));
    if (corners.some((value) => value > 0))
      return [
        [
          "border-radius",
          corners.every((value) => value === corners[0])
            ? px(corners[0]!)
            : corners.map(px).join(" "),
        ],
      ];
    return [];
  }
  const radius = Math.max(0, num(node.cornerRadius));
  return radius > 0 ? [["border-radius", px(radius)]] : [];
}

/** Strokes on a box: an outline (no layout effect), or inset shadows for per-side weights. */
function strokeStyle(node: Rec, context: Context): { style: Style; shadows: string[] } {
  const stroke = solidOf(paintsOf(node.strokePaints), context, "gradient");
  if (!stroke) return { style: [], shadows: [] };
  if (node.borderStrokeWeightsIndependent === true) {
    // Each side as an inset shadow pushed in from that side only.
    const sides: [unknown, number, number][] = [
      [node.borderTopWeight, 0, 1],
      [node.borderRightWeight, -1, 0],
      [node.borderBottomWeight, 0, -1],
      [node.borderLeftWeight, 1, 0],
    ];
    const shadows = sides.flatMap(([value, x, y]) => {
      const weight = num(value);
      return weight > 0 ? [`inset ${px(x * weight)} ${px(y * weight)} 0 0 ${stroke}`] : [];
    });
    return { style: [], shadows };
  }
  const weight = num(node.strokeWeight, 1);
  if (weight <= 0) return { style: [], shadows: [] };
  const align = str(node.strokeAlign) ?? "INSIDE";
  const dashed = Array.isArray(node.dashPattern) && node.dashPattern.length > 0;
  const offset = align === "OUTSIDE" ? 0 : align === "CENTER" ? -weight / 2 : -weight;
  return {
    style: [
      ["outline", `${px(weight)} ${dashed ? "dashed" : "solid"} ${stroke}`],
      ["outline-offset", px(offset)],
    ],
    shadows: [],
  };
}

/** Auto layout as flex. */
function flowStyle(node: Rec): Style {
  const mode = str(node.stackMode);
  if (mode !== "HORIZONTAL" && mode !== "VERTICAL") return [];
  const style: Style = [
    ["display", "flex"],
    ["flex-direction", mode === "HORIZONTAL" ? "row" : "column"],
  ];
  const uniform = optNum(node.stackPadding);
  const left = optNum(node.stackHorizontalPadding) ?? uniform ?? 0;
  const top = optNum(node.stackVerticalPadding) ?? uniform ?? 0;
  const right = optNum(node.stackPaddingRight) ?? left;
  const bottom = optNum(node.stackPaddingBottom) ?? top;
  if (top || right || bottom || left)
    style.push(
      ["padding", [top, right, bottom, left].map(px).join(" ")],
      ["box-sizing", "border-box"],
    );
  const justify = JUSTIFY[str(node.stackPrimaryAlignItems) ?? ""];
  if (justify) style.push(["justify-content", justify]);
  const spacing = num(node.stackSpacing);
  if (spacing && justify !== "space-between" && justify !== "space-evenly")
    style.push(["gap", px(spacing)]);
  const align = ALIGN[str(node.stackCounterAlignItems) ?? ""];
  style.push(["align-items", align ?? "flex-start"]);
  if (str(node.stackWrap) === "WRAP") {
    style.push(["flex-wrap", "wrap"]);
    const counter = optNum(node.stackCounterSpacing);
    if (counter !== undefined) style.push(["row-gap", px(counter)]);
  }
  return style;
}

/** A box's own look: fills, radius, strokes, effects, clipping, opacity and blending. */
function boxStyle(node: Rec, context: Context): Style {
  const size = sizeOf(node);
  const strokes = strokeStyle(node, context);
  const type = str(node.type);
  const clips =
    (type === "FRAME" || type === "SYMBOL" || type === "INSTANCE") &&
    node.frameMaskDisabled !== true;
  return [
    ...background(paintsOf(node.fillPaints), size.x, size.y, context),
    ...radiusStyle(node),
    ...strokes.style,
    ...effectStyle(node, "box", strokes.shadows),
    ...(clips ? ([["overflow", "hidden"]] as Style) : []),
    ...layerStyle(node),
  ];
}

const attributes = (node: Rec, extra = "") => {
  const name = (str(node.name) ?? "").slice(0, 120);
  const hidden = node.visible === false ? ' data-hidden="true"' : "";
  return `${name ? ` data-name="${escapeAttribute(name)}"` : ""}${hidden}${extra}`;
};

const element = (tag: string, node: Rec, style: Style, inner: string, extra = "") =>
  `<${tag}${attributes(node, extra)} style="${escapeAttribute(css(style))}">${inner}</${tag}>`;

type NumberValue = { value: number; units: string };
type TextStyle = {
  family?: string;
  fontStyle?: string;
  size?: number;
  lineHeight?: NumberValue;
  letterSpacing?: NumberValue;
  textCase?: string;
  decoration?: string;
  fills?: Paint[];
};

const numberValue = (value: unknown): NumberValue | undefined =>
  isRec(value) ? { value: num(value.value), units: str(value.units) ?? "PIXELS" } : undefined;

function textStyleOf(raw: Rec): TextStyle {
  const font = isRec(raw.fontName) ? raw.fontName : undefined;
  const style: TextStyle = {};
  const family = str(font?.family);
  if (family) style.family = family;
  const fontStyle = str(font?.style);
  if (fontStyle) style.fontStyle = fontStyle;
  const size = optNum(raw.fontSize);
  if (size !== undefined) style.size = size;
  const lineHeight = numberValue(raw.lineHeight);
  if (lineHeight) style.lineHeight = lineHeight;
  const letterSpacing = numberValue(raw.letterSpacing);
  if (letterSpacing) style.letterSpacing = letterSpacing;
  const textCase = str(raw.textCase);
  if (textCase) style.textCase = textCase;
  const decoration = str(raw.textDecoration);
  if (decoration) style.decoration = decoration;
  if (raw.fillPaints !== undefined) style.fills = paintsOf(raw.fillPaints);
  return style;
}

const familyName = (family: string) => family.replace(/["'\\;{}<>]/g, "").trim();
function genericFamily(family: string) {
  if (/mono|code/i.test(family)) return "monospace";
  if (/serif/i.test(family) && !/sans/i.test(family)) return "serif";
  return "sans-serif";
}

function textCss(style: TextStyle, context: Context): Style {
  const out: Style = [];
  if (style.family) {
    const family = familyName(style.family);
    if (family) {
      context.fonts.set(family.toLowerCase(), family);
      out.push(["font-family", `'${family}',${genericFamily(family)}`]);
    }
  }
  if (style.size !== undefined) out.push(["font-size", px(style.size)]);
  const words = (style.fontStyle ?? "").toLowerCase();
  const weight = WEIGHTS.find(([pattern]) => pattern.test(words))?.[1] ?? 400;
  out.push(["font-weight", String(weight)]);
  out.push(["font-style", /italic|oblique/.test(words) ? "italic" : "normal"]);
  const line = style.lineHeight;
  if (line && line.value > 0)
    if (line.units === "PIXELS") out.push(["line-height", px(line.value)]);
    else if (line.units === "PERCENT") {
      if (Math.abs(line.value - 100) > 1e-3) out.push(["line-height", fmt(line.value / 100)]);
    } else out.push(["line-height", fmt(line.value)]);
  const spacing = style.letterSpacing;
  if (spacing && spacing.value)
    out.push([
      "letter-spacing",
      spacing.units === "PERCENT" ? `${fmt(spacing.value / 100)}em` : px(spacing.value),
    ]);
  const transform =
    style.textCase === "UPPER"
      ? "uppercase"
      : style.textCase === "LOWER"
        ? "lowercase"
        : style.textCase === "TITLE"
          ? "capitalize"
          : null;
  if (transform) out.push(["text-transform", transform]);
  if (style.textCase?.startsWith("SMALL_CAPS")) out.push(["font-variant", "small-caps"]);
  if (style.decoration === "UNDERLINE") out.push(["text-decoration", "underline"]);
  if (style.decoration === "STRIKETHROUGH") out.push(["text-decoration", "line-through"]);
  if (style.fills) {
    const fill = solidOf(style.fills, context, "text-paint");
    if (fill) out.push(["color", fill]);
  }
  return out;
}

const textAlign: Record<string, string> = {
  CENTER: "center",
  RIGHT: "right",
  JUSTIFIED: "justify",
};
const verticalAlign: Record<string, string> = { CENTER: "center", BOTTOM: "flex-end" };

function renderText(node: Rec, parent: Parent, context: Context): string {
  const data = isRec(node.textData) ? node.textData : {};
  const characters = (str(data.characters) ?? str(node.characters) ?? "").replaceAll(
    "\u2028",
    "\n",
  );
  const ids = Array.isArray(data.characterStyleIDs) ? data.characterStyleIDs : [];
  const table = new Map<number, TextStyle>();
  for (const entry of recs(data.styleOverrideTable ?? node.styleOverrideTable))
    table.set(num(entry.styleID), textStyleOf(entry));
  const base = textStyleOf(node);
  const baseCss = textCss(base, context);
  const baseMap = new Map(baseCss);
  const runs: { id: number; text: string }[] = [];
  for (let at = 0; at < characters.length; at++) {
    const id = num(ids[at]);
    const last = runs.at(-1);
    if (last && last.id === id) last.text += characters[at];
    else runs.push({ id, text: characters[at]! });
  }
  const inner = runs
    .map(({ id, text }) => {
      const override = table.get(id);
      if (!id || !override) return escapeText(text);
      const own = textCss({ ...base, ...override }, context).filter(
        ([property, value]) => baseMap.get(property) !== value,
      );
      return own.length
        ? `<span style="${escapeAttribute(css(own))}">${escapeText(text)}</span>`
        : escapeText(text);
    })
    .join("");
  const hug = hugs(node);
  const align = textAlign[str(node.textAlignHorizontal) ?? ""];
  const paragraph: Style = [
    ["margin", "0"],
    ...baseCss,
    ["white-space", hug.x ? "pre" : "pre-wrap"],
    ...(align ? ([["text-align", align]] as Style) : []),
    ...effectStyle(node, "text"),
  ];
  const stroke = solidOf(paintsOf(node.strokePaints), context, "text-paint");
  const strokeWeight = num(node.strokeWeight, 1);
  if (stroke && strokeWeight > 0)
    paragraph.push(["-webkit-text-stroke", `${px(strokeWeight)} ${stroke}`]);
  const place = placement(node, parent, false);
  const vertical = verticalAlign[str(node.textAlignVertical) ?? ""];
  if (vertical && !hug.y) {
    const box: Style = [
      ...place,
      ["display", "flex"],
      ["flex-direction", "column"],
      ["justify-content", vertical],
      ...layerStyle(node),
    ];
    return element("div", node, box, `<p style="${escapeAttribute(css(paragraph))}">${inner}</p>`);
  }
  return element("p", node, [...place, ...paragraph, ...layerStyle(node)], inner);
}

const COMMANDS: Record<number, [letter: string, floats: number]> = {
  0: ["Z", 0],
  1: ["M", 2],
  2: ["L", 2],
  3: ["Q", 4],
  4: ["C", 6],
};

/** Figma's path commands blob: a command byte, then its points as little-endian floats. */
function figmaPathData(blob: Uint8Array): string | null {
  const view = new DataView(blob.buffer, blob.byteOffset, blob.byteLength);
  const parts: string[] = [];
  for (let at = 0; at < blob.length;) {
    const command = COMMANDS[blob[at]!];
    at += 1;
    if (!command) return null;
    const [letter, floats] = command;
    if (at + floats * 4 > blob.length) return null;
    const values: string[] = [];
    for (let index = 0; index < floats; index++, at += 4)
      values.push(fmt(view.getFloat32(at, true)));
    parts.push(values.length ? `${letter}${values.join(" ")}` : letter);
  }
  return parts.join("") || null;
}

/** A vector network's segments as one path (its regions are not read). */
function networkPathData(blob: Uint8Array, scale: Vec): string | null {
  if (blob.length < 12) return null;
  const view = new DataView(blob.buffer, blob.byteOffset, blob.byteLength);
  const vertexCount = view.getUint32(0, true);
  const segmentCount = view.getUint32(4, true);
  if (12 + vertexCount * 12 + segmentCount * 28 > blob.length) return null;
  const vertices: Vec[] = [];
  for (let index = 0; index < vertexCount; index++) {
    const at = 12 + index * 12;
    vertices.push({
      x: view.getFloat32(at + 4, true) * scale.x,
      y: view.getFloat32(at + 8, true) * scale.y,
    });
  }
  const parts: string[] = [];
  let last = -1;
  for (let index = 0; index < segmentCount; index++) {
    const at = 12 + vertexCount * 12 + index * 28;
    const start = vertices[view.getUint32(at + 4, true)];
    const endIndex = view.getUint32(at + 16, true);
    const end = vertices[endIndex];
    if (!start || !end) return null;
    const startTangent = {
      x: view.getFloat32(at + 8, true) * scale.x,
      y: view.getFloat32(at + 12, true) * scale.y,
    };
    const endTangent = {
      x: view.getFloat32(at + 20, true) * scale.x,
      y: view.getFloat32(at + 24, true) * scale.y,
    };
    if (last !== view.getUint32(at + 4, true)) parts.push(`M${fmt(start.x)} ${fmt(start.y)}`);
    const curved = startTangent.x || startTangent.y || endTangent.x || endTangent.y;
    parts.push(
      curved
        ? `C${[start.x + startTangent.x, start.y + startTangent.y, end.x + endTangent.x, end.y + endTangent.y, end.x, end.y].map(fmt).join(" ")}`
        : `L${fmt(end.x)} ${fmt(end.y)}`,
    );
    last = endIndex;
  }
  return parts.join("") || null;
}

type Geometry = { d: string; evenOdd: boolean };
function geometryOf(value: unknown, context: Context): Geometry[] {
  return recs(value).flatMap((path) => {
    const blob = context.blobs[num(path.commandsBlob, -1)];
    const d = blob ? figmaPathData(blob) : null;
    return d
      ? [{ d, evenOdd: str(path.windingRule) === "ODD" || str(path.windingRule) === "EVENODD" }]
      : [];
  });
}

/** SVG paint attributes for one paint, adding a gradient definition when it needs one. */
function svgPaint(
  paint: Paint,
  width: number,
  height: number,
  defs: string[],
  context: Context,
): string {
  if (paint.type === "SOLID") {
    const alpha = paint.color.a * paint.opacity;
    const value = cssColor({ ...paint.color, a: 1 });
    return alpha < 1 ? `fill="${value}" fill-opacity="${fmt(alpha)}"` : `fill="${value}"`;
  }
  const space = paint.type.startsWith("GRADIENT_") ? gradientSpace(paint, width, height) : null;
  if (!space || paint.stops.length === 0) {
    note(context, paint.type.startsWith("GRADIENT_") ? "gradient" : "image");
    return `fill="${PLACEHOLDER}"`;
  }
  if (paint.type !== "GRADIENT_LINEAR" && paint.type !== "GRADIENT_RADIAL")
    note(context, "gradient");
  const id = `p${defs.length}`;
  const stops = paint.stops
    .map((stop) => {
      const alpha = stop.color.a * paint.opacity;
      return `<stop offset="${fmt(stop.position)}" stop-color="${cssColor({ ...stop.color, a: 1 })}"${alpha < 1 ? ` stop-opacity="${fmt(alpha)}"` : ""}></stop>`;
    })
    .join("");
  const transform = `matrix(${[space.a, space.b, space.c, space.d, space.tx, space.ty].map((value) => String(Math.round(value * 1000) / 1000)).join(" ")})`;
  defs.push(
    paint.type === "GRADIENT_LINEAR"
      ? `<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="0" y1="0.5" x2="1" y2="0.5" gradientTransform="${transform}">${stops}</linearGradient>`
      : `<radialGradient id="${id}" gradientUnits="userSpaceOnUse" cx="0.5" cy="0.5" r="0.5" gradientTransform="${transform}">${stops}</radialGradient>`,
  );
  return `fill="url(#${id})"`;
}

function renderVector(node: Rec, parent: Parent, context: Context): string {
  const size = sizeOf(node);
  const fills = geometryOf(node.fillGeometry, context);
  const strokes = geometryOf(node.strokeGeometry, context);
  const fillPaints = paintsOf(node.fillPaints);
  const strokePaints = paintsOf(node.strokePaints);
  const vectorData = isRec(node.vectorData) ? node.vectorData : null;
  let networkStroke: string | null = null;
  if (fills.length === 0 && strokes.length === 0 && vectorData) {
    const blob = context.blobs[num(vectorData.vectorNetworkBlob, -1)];
    const normalized = vec(vectorData.normalizedSize, size);
    const scale = {
      x: normalized.x ? size.x / normalized.x : 1,
      y: normalized.y ? size.y / normalized.y : 1,
    };
    networkStroke = blob ? networkPathData(blob, scale) : null;
    if (networkStroke && fillPaints.length) fills.push({ d: networkStroke, evenOdd: false });
  }
  const place = placement(node, parent, false);
  if (fills.length === 0 && strokes.length === 0 && !networkStroke) {
    note(context, "vector");
    return element("div", node, [...place, ["background", PLACEHOLDER], ...layerStyle(node)], "");
  }
  const defs: string[] = [];
  const paths: string[] = [];
  for (const geometry of fills)
    for (const paint of fillPaints)
      paths.push(
        `<path d="${geometry.d}"${geometry.evenOdd ? ' fill-rule="evenodd"' : ""} ${svgPaint(paint, size.x, size.y, defs, context)}></path>`,
      );
  const weight = num(node.strokeWeight, 1);
  if (strokes.length === 0 && strokePaints.length && weight > 0) {
    // No outlined stroke: stroke the outline itself, centred.
    const outline = networkStroke ? [{ d: networkStroke, evenOdd: false }] : fills;
    const stroke = solidOf(strokePaints, context, "gradient");
    if (stroke)
      for (const geometry of outline)
        paths.push(
          `<path d="${geometry.d}" fill="none" stroke="${stroke}" stroke-width="${fmt(weight)}"></path>`,
        );
  }
  for (const geometry of strokes)
    for (const paint of strokePaints)
      paths.push(
        `<path d="${geometry.d}"${geometry.evenOdd ? ' fill-rule="evenodd"' : ""} ${svgPaint(paint, size.x, size.y, defs, context)}></path>`,
      );
  const style: Style = [
    ...place,
    ["display", "block"],
    ["overflow", "visible"],
    ...effectStyle(node, "svg"),
    ...layerStyle(node),
  ];
  const width = Math.max(size.x, 0.01);
  const height = Math.max(size.y, 0.01);
  return element(
    "svg",
    node,
    style,
    `${defs.length ? `<defs>${defs.join("")}</defs>` : ""}${paths.join("")}`,
    ` width="${fmt(width)}" height="${fmt(height)}" viewBox="0 0 ${fmt(width)} ${fmt(height)}" fill="none"`,
  );
}

/** A line: a bar as thick as its stroke along the node's x axis. */
function renderLine(node: Rec, parent: Parent, context: Context): string {
  const weight = Math.max(num(node.strokeWeight, 1), 0.5);
  const stroke = solidOf(paintsOf(node.strokePaints), context, "gradient") ?? "#000000";
  const size = sizeOf(node);
  const m = matrix(node.transform);
  const style: Style = [];
  if (!parent.flow || str(node.stackPositioning) === "ABSOLUTE") {
    // Centre the bar on the line: move it half its thickness along the node's y axis.
    const left = m.tx - parent.origin.x - (m.c * weight) / 2;
    const top = m.ty - parent.origin.y - (m.d * weight) / 2;
    style.push(["position", "absolute"], ["left", px(left)], ["top", px(top)]);
    if (hasLinearPart(m)) style.push(["transform-origin", "0 0"], ["transform", linearCss(m)]);
  } else style.push(["flex-shrink", "0"], ["align-self", "stretch"]);
  style.push(
    ["width", px(size.x)],
    ["height", px(weight)],
    ["background", stroke],
    ...effectStyle(node, "box"),
    ...layerStyle(node),
  );
  return element("div", node, style, "");
}

function isPartialEllipse(node: Rec) {
  const arc = isRec(node.arcData) ? node.arcData : null;
  if (!arc) return false;
  const sweep = Math.abs(num(arc.endingAngle, Math.PI * 2) - num(arc.startingAngle));
  return num(arc.innerRadius) > 0 || sweep < Math.PI * 2 - 1e-3;
}

function renderChildren(node: Rec, overrides: readonly Override[], context: Context): string[] {
  const { children, overrides: inner } = childrenOf(node, overrides, context);
  const type = str(node.type);
  const mode = str(node.stackMode);
  const flow =
    type === "GROUP" ? null : mode === "HORIZONTAL" ? "row" : mode === "VERTICAL" ? "column" : null;
  const resolved = children.map((child) => withOverrides(child, inner));
  const origin = type === "GROUP" ? groupOrigin(node, resolved) : { x: 0, y: 0 };
  const parent: Parent = { flow, origin };
  const symbolKey =
    type === "INSTANCE" && isRec(node.symbolData) ? guidKey(node.symbolData.symbolID) : null;
  if (symbolKey) context.expanding.add(symbolKey);
  const html = resolved.map((child) => renderNode(child, parent, inner, context)).filter(Boolean);
  if (symbolKey) context.expanding.delete(symbolKey);
  return html;
}

function renderNode(
  node: Rec,
  parent: Parent,
  overrides: readonly Override[],
  context: Context,
): string {
  const type = str(node.type) ?? "NONE";
  if (SILENT_TYPES.has(type)) return "";
  if (context.layers >= MAX_LAYERS) {
    note(context, "too-many");
    return "";
  }
  if (node.mask === true || node.isMask === true) {
    note(context, "mask");
    return "";
  }
  context.layers++;
  if (type === "TEXT") return renderText(node, parent, context);
  if (type === "LINE") return renderLine(node, parent, context);
  if (VECTOR_TYPES.has(type) || (type === "ELLIPSE" && isPartialEllipse(node)))
    return renderVector(node, parent, context);
  if (BOX_TYPES.has(type))
    return element(
      "div",
      node,
      [...placement(node, parent, false), ...boxStyle(node, context)],
      "",
    );
  if (FRAME_TYPES.has(type) || type === "GROUP") {
    const style =
      type === "GROUP"
        ? [...placement(node, parent, true), ...layerStyle(node)]
        : [...placement(node, parent, true), ...boxStyle(node, context), ...flowStyle(node)];
    return element("div", node, style, renderChildren(node, overrides, context).join(""));
  }
  context.layers--;
  note(context, "unsupported");
  return "";
}

/** The nodes a paste starts from: the copied selection, below the page it was copied from. */
function rootsOf(nodes: readonly Rec[], byKey: Map<string, Rec>): Rec[] {
  const parentOf = (node: Rec) => {
    const parentKey = isRec(node.parentIndex) ? guidKey(node.parentIndex.guid) : null;
    return parentKey ? byKey.get(parentKey) : undefined;
  };
  const pages = nodes.filter((node) => str(node.type) === "CANVAS" && node.internalOnly !== true);
  if (pages.length)
    return nodes.filter((node) => {
      const parent = parentOf(node);
      return (
        parent !== undefined && pages.includes(parent) && !SILENT_TYPES.has(str(node.type) ?? "")
      );
    });
  return nodes.filter(
    (node) =>
      parentOf(node) === undefined &&
      !SILENT_TYPES.has(str(node.type) ?? "") &&
      node.internalOnly !== true,
  );
}

const position = (node: Rec) =>
  isRec(node.parentIndex) ? (str(node.parentIndex.position) ?? "") : "";

/** Maps a decoded Figma clipboard `Message` to canvas HTML. */
export function figmaToPaste(message: Record<string, KiwiValue>): FigmaPaste {
  const nodes = recs(message.nodeChanges).filter((node) => str(node.phase) !== "REMOVED");
  const byKey = new Map<string, Rec>();
  for (const node of nodes) {
    const key = guidKey(node.guid);
    if (key) byKey.set(key, node);
  }
  const children = new Map<string, Rec[]>();
  for (const node of nodes) {
    const parentKey = isRec(node.parentIndex) ? guidKey(node.parentIndex.guid) : null;
    if (!parentKey) continue;
    const list = children.get(parentKey) ?? [];
    list.push(node);
    children.set(parentKey, list);
  }
  for (const list of children.values())
    list.sort((left, right) =>
      position(left) < position(right) ? -1 : position(left) > position(right) ? 1 : 0,
    );
  const context: Context = {
    nodes: byKey,
    children,
    blobs: recs(message.blobs).flatMap((blob) =>
      blob.bytes instanceof Uint8Array ? [blob.bytes] : [],
    ),
    notes: {},
    fonts: new Map(),
    layers: 0,
    expanding: new Set(),
  };
  const roots = rootsOf(nodes, byKey).sort((left, right) =>
    position(left) < position(right) ? -1 : 1,
  );
  const all = union(roots.map(boundsOf)) ?? { x: 0, y: 0, width: 0, height: 0 };
  const origin = { x: all.x, y: all.y };
  const pasted = roots.flatMap((root): FigmaPasteRoot[] => {
    const bounds = boundsOf(root);
    const box = { ...bounds, x: bounds.x - all.x, y: bounds.y - all.y };
    const name = str(root.name) ?? "";
    const parent: Parent = { flow: null, origin };
    const upright = !hasLinearPart(matrix(root.transform));
    if (!FRAME_TYPES.has(str(root.type) ?? "") || !upright || root.visible === false) {
      const html = renderNode(root, parent, [], context);
      return html ? [{ name, box, html, frame: null }] : [];
    }
    // A frame becomes a canvas frame: its look goes on the frame, its children inside it.
    context.layers++;
    const look = [...boxStyle(root, context), ...flowStyle(root)];
    const children = renderChildren(root, [], context);
    const html = element(
      "div",
      root,
      [...placement(root, parent, true), ...look],
      children.join(""),
    );
    const style = Object.fromEntries(
      look.filter(([property]) => property !== "box-shadow" && property !== "filter"),
    );
    return [{ name, box, html, frame: { style, children } }];
  });
  return {
    roots: pasted,
    width: all.width,
    height: all.height,
    html: pasted.map((root) => root.html).join(""),
    fonts: [...context.fonts.values()],
    notes: context.notes,
  };
}
