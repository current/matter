// "Copy as code" for the editor's copy menu and the agents' code read tool: pure, no DOM, and
// every design value escaped.

import type {
  CanvasComponent,
  CanvasToken,
  CanvasTokenMode,
  CanvasWork,
} from "@t3tools/contracts/matterDesign/canvasLibrary";
import {
  DESIGN_CANVAS_MAX_DEPTH,
  type DesignFrame,
  type DesignKeyframes,
  type DesignLayer,
} from "@t3tools/contracts/matterDesign/designCanvas";
import {
  DESIGN_INSTANCE_KEY_ATTRIBUTE,
  DESIGN_INSTANCE_OF_ATTRIBUTE,
  designComponentMain,
  designInstanceOverrides,
  type DesignLayerUnit,
} from "./designCanvasComponents.ts";
import {
  designBreakpointStyleAttribute,
  designBreakpointWidthOfAttribute,
  sortDesignBreakpoints,
} from "./designCanvasBreakpoints.ts";
import { declaredStyles, DESIGN_HTML_TAGS } from "./designCanvasLayers.ts";
import {
  DESIGN_SHADER_TAG,
  type DesignShaderParamValue,
  designShaderComponentName,
  readDesignShaderLayer,
} from "./designCanvasShaders.ts";
import {
  DESIGN_SVG_TAGS,
  DESIGN_SVG_TEXT_TAGS,
  scopeDesignSvgAttribute,
} from "./designCanvasSvg.ts";
import {
  DESIGN_GROUP_HOVER_STYLE_ATTRIBUTE,
  DESIGN_HOVER_GROUP_ATTRIBUTE,
  DESIGN_HOVER_STYLE_ATTRIBUTE,
  designKeyframesCss,
  designKeyframesUsedBy,
} from "./designCanvasMotion.ts";
import { designTextBlockKind } from "./designCanvasText.ts";
import {
  designTokensCss,
  designTokensTailwindTheme,
  designTokensUsedBy,
} from "./designCanvasTokens.ts";

/** "Copy as code": React with inline styles (⌥R) or with Tailwind classes (⌥T). */
export type CanvasCodeFlavor = "css" | "tailwind";

type ElementLayer = Extract<DesignLayer, { type: "element" }>;
type Styles = Map<string, string>;
type Layout = "flex" | "block" | "inline";
/** `svg`: the ID scope of the inline SVG the children sit in; `parent` their element's tag. */
type ChildContext = { preserve: boolean; layout: Layout; svg?: string | null; parent?: string };

const own = <T>(table: Readonly<Record<string, T>>, key: string): T | undefined =>
  Object.hasOwn(table, key) ? table[key] : undefined;

// Design content is untrusted, so every JS literal is escaped for its position.

// With the `u` flag a surrogate range matches only unpaired halves; emoji pass through.
const LITERAL_ESCAPED = /[\\'"\p{Cc}\u2028\u2029\ud800-\udfff]/gu;
const ATTRIBUTE_UNSAFE = /["\\&\p{Cc}\u2028\u2029\ud800-\udfff]/u;
// JSX trims edge whitespace, decodes entities and rejects braces and angle brackets in text.
const TEXT_UNSAFE = /^\s|\s$|[{}<>&\p{Cc}\u2028\u2029\ud800-\udfff]|\/[/*]/u;
// Inside one line, between tags, JSX keeps spaces: only these need a string literal there.
const INLINE_TEXT_UNSAFE = /[{}<>&\p{Cc}\u2028\u2029\ud800-\udfff]|\/[/*]/u;
const SHORT_ESCAPES: Readonly<Record<string, string>> = {
  "\\": "\\\\",
  "\n": "\\n",
  "\r": "\\r",
  "\t": "\\t",
};

/** A one-line JS string literal, valid whatever the value contains. */
function jsString(value: string, quote: "'" | '"'): string {
  const body = value.replace(LITERAL_ESCAPED, (char) => {
    if (char === "'" || char === '"') return char === quote ? `\\${char}` : char;
    return own(SHORT_ESCAPES, char) ?? `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`;
  });
  return `${quote}${body}${quote}`;
}

const jsxAttributeValue = (value: string) =>
  ATTRIBUTE_UNSAFE.test(value) ? `{${jsString(value, '"')}}` : `"${value}"`;

const PROPERTY_NAME = /^(?:--[\w-]+|-?[a-z][a-z\d]*(?:-[a-z\d]+)*)$/;

/** Declarations as written, with `!important` dropped and multi-line values joined. */
function declarations(style: string | undefined): [string, string][] {
  if (!style) return [];
  return [...declaredStyles(style)].flatMap(([property, raw]): [string, string][] => {
    const value = raw
      .replace(/\s*!\s*important\s*$/i, "")
      .replace(/\s*[\n\r\f]\s*/g, " ")
      .trim();
    return PROPERTY_NAME.test(property) && value ? [[property, value]] : [];
  });
}

// Longhands a shorthand resets, where its name alone doesn't say.
const COVERED: Readonly<Record<string, RegExp>> = {
  inset: /^(?:top|right|bottom|left|inset-.+)$/,
  gap: /^(?:row|column)-gap$/,
  flex: /^flex-(?:grow|shrink|basis)$/,
  "flex-flow": /^flex-(?:direction|wrap)$/,
  font: /^(?:line-height|font-(?:family|size|style|weight|stretch|variant.*))$/,
  overflow: /^overflow-[xy]$/,
  outline: /^outline-(?:color|style|width)$/,
  columns: /^column-(?:width|count)$/,
  "place-items": /^(?:align|justify)-items$/,
  "place-content": /^(?:align|justify)-content$/,
  "place-self": /^(?:align|justify)-self$/,
  "border-radius": /^border-.+-radius$/,
  "border-width": /^border-.+-width$/,
  "border-style": /^border-.+-style$/,
  "border-color": /^border-.+-color$/,
};
// Shorthands that reset every `<name>-*` property (other than border radii and table borders).
const PREFIX_SHORTHANDS = new Set(
  "margin padding background background-position border border-top border-right border-bottom border-left border-block border-inline border-image margin-block margin-inline padding-block padding-inline inset-block inset-inline text-decoration transition animation grid-template grid-row grid-column list-style mask column-rule scroll-margin scroll-padding white-space font-variant".split(
    " ",
  ),
);

function covers(shorthand: string, longhand: string): boolean {
  if (shorthand === longhand) return false;
  const pattern = own(COVERED, shorthand);
  if (pattern) return pattern.test(longhand);
  return (
    PREFIX_SHORTHANDS.has(shorthand) &&
    longhand.startsWith(`${shorthand}-`) &&
    !/-(?:radius|collapse|spacing)$/.test(longhand)
  );
}

/** Last declaration wins, and a shorthand drops the longhands declared before it. */
function cascade(entries: Iterable<readonly [string, string]>): Styles {
  const styles: Styles = new Map();
  for (const [property, value] of entries) {
    styles.delete(property);
    for (const earlier of styles.keys()) if (covers(property, earlier)) styles.delete(earlier);
    styles.set(property, value);
  }
  return styles;
}

// React appends `px` to bare numbers except on these.
const UNITLESS = new Set(
  "animation-iteration-count aspect-ratio column-count columns flex flex-grow flex-shrink font-weight grid-area grid-column grid-column-end grid-column-start grid-row grid-row-end grid-row-start line-clamp -webkit-line-clamp line-height opacity order orphans scale tab-size widows z-index zoom fill-opacity flood-opacity stop-opacity stroke-miterlimit stroke-opacity stroke-width".split(
    " ",
  ),
);
const NUMBER = /^-?(?:\d+\.?\d*|\.\d+)$/;

const capitalize = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);

/** `font-size` → `fontSize`, `-webkit-x` → `WebkitX`, `-ms-x` → `msX`, `--x` → `'--x'`. */
function reactKey(property: string): string {
  if (property.startsWith("--")) return jsString(property, "'");
  const vendor = property.startsWith("-");
  const [first = "", ...rest] = property.slice(vendor ? 1 : 0).split("-");
  return (vendor && first !== "ms" ? capitalize(first) : first) + rest.map(capitalize).join("");
}

function reactValue(property: string, value: string): string {
  if (UNITLESS.has(property) && NUMBER.test(value)) {
    const number = String(Number(value));
    if (!/[^\d.-]/.test(number)) return number;
  }
  return jsString(value, "'");
}

const compareKeys = (a: string, b: string) => {
  const [x, y] = [a.toLowerCase(), b.toLowerCase()];
  return x < y ? -1 : x > y ? 1 : a < b ? -1 : a > b ? 1 : 0;
};

/**
 * Keys are alphabetical, except that a shorthand always comes before the longhands declared
 * after it: React applies them in key order, so `inset` after `bottom` would undo `bottom`.
 */
function styleObject(styles: ReadonlyMap<string, string>, spread?: string): string {
  const keys = new Map([...styles.keys()].map((property) => [property, reactKey(property)]));
  const sorted = [...keys.keys()].sort((a, b) => compareKeys(keys.get(a)!, keys.get(b)!));
  const ordered: string[] = [];
  const placed = new Set<string>();
  const place = (property: string) => {
    if (placed.has(property)) return;
    placed.add(property);
    for (const shorthand of sorted) if (covers(shorthand, property)) place(shorthand);
    ordered.push(property);
  };
  sorted.forEach(place);
  const entries = ordered.map(
    (property) => `${keys.get(property)}: ${reactValue(property, styles.get(property)!)}`,
  );
  return `{{ ${[...entries, ...(spread ? [`...${spread}`] : [])].join(", ")} }}`;
}

/** Splits a value on top-level whitespace, keeping `calc(a + b)` whole. */
function splitValue(value: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let current = "";
  for (const char of value.trim()) {
    if (char === "(") depth++;
    else if (char === ")") depth = Math.max(0, depth - 1);
    if (/\s/.test(char) && depth === 0) {
      if (current) parts.push(current);
      current = "";
    } else current += char;
  }
  if (current) parts.push(current);
  return parts;
}

/** `[value]` with spaces as `_`, or null when it can't be one safe class token. */
function arbitrary(value: string): string | null {
  if (/[_[\]]/.test(value) || value.startsWith("--")) return null;
  const token = value
    .trim()
    .replace(/\s*,\s*/g, ",")
    .replace(/\s+/g, "_");
  if (!/^[\w#%.,()'+*/-]+$/.test(token) || (token.split("'").length - 1) % 2 !== 0) return null;
  let depth = 0;
  for (const char of token) {
    if (char === "(") depth++;
    else if (char === ")" && --depth < 0) return null;
  }
  return depth === 0 ? `[${token}]` : null;
}

const prefixed = (prefix: string, token: string | null) => (token ? `${prefix}-${token}` : null);
const one = (name: string | null) => (name ? [name] : null);
const allConverted = (classes: readonly (string | null)[]) =>
  classes.every((name) => name !== null) ? (classes as string[]) : null;

const keywords = (prefix: string, values: string, aliases: Record<string, string> = {}) => ({
  ...Object.fromEntries(values.split(" ").map((value) => [value, `${prefix}${value}`])),
  ...aliases,
});

const KEYWORD_CLASSES: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  display: keywords(
    "",
    "flex inline-flex grid inline-grid block inline-block inline contents flow-root table table-cell table-row list-item",
    { none: "hidden" },
  ),
  "flex-direction": {
    row: "flex-row",
    "row-reverse": "flex-row-reverse",
    column: "flex-col",
    "column-reverse": "flex-col-reverse",
  },
  "flex-wrap": keywords("flex-", "wrap nowrap wrap-reverse"),
  "align-items": keywords("items-", "start end center baseline stretch", {
    "flex-start": "items-start",
    "flex-end": "items-end",
  }),
  "justify-content": keywords("justify-", "start end center stretch normal", {
    "flex-start": "justify-start",
    "flex-end": "justify-end",
    "space-between": "justify-between",
    "space-around": "justify-around",
    "space-evenly": "justify-evenly",
  }),
  "align-content": keywords("content-", "start end center stretch normal baseline", {
    "flex-start": "content-start",
    "flex-end": "content-end",
    "space-between": "content-between",
    "space-around": "content-around",
    "space-evenly": "content-evenly",
  }),
  "align-self": keywords("self-", "auto start end center baseline stretch", {
    "flex-start": "self-start",
    "flex-end": "self-end",
  }),
  position: keywords("", "static relative absolute fixed sticky"),
  overflow: keywords("overflow-", "visible hidden clip scroll auto"),
  "overflow-x": keywords("overflow-x-", "visible hidden clip scroll auto"),
  "overflow-y": keywords("overflow-y-", "visible hidden clip scroll auto"),
  "text-align": keywords("text-", "left center right justify start end"),
  "vertical-align": keywords("align-", "baseline top middle bottom text-top text-bottom sub super"),
  "font-style": { italic: "italic", normal: "not-italic" },
  "object-fit": keywords("object-", "contain cover fill none scale-down"),
  "white-space": keywords("whitespace-", "normal nowrap pre pre-line pre-wrap break-spaces"),
  "text-transform": keywords("", "uppercase lowercase capitalize", { none: "normal-case" }),
  "text-decoration": keywords("", "underline overline line-through", { none: "no-underline" }),
  "text-decoration-line": keywords("", "underline overline line-through", {
    none: "no-underline",
  }),
  "text-overflow": { ellipsis: "text-ellipsis", clip: "text-clip" },
  "overflow-wrap": {
    anywhere: "wrap-anywhere",
    "break-word": "wrap-break-word",
    normal: "wrap-normal",
  },
  "box-sizing": { "border-box": "box-border", "content-box": "box-content" },
  "border-style": keywords("border-", "solid dashed dotted double hidden none"),
  visibility: { visible: "visible", hidden: "invisible", collapse: "collapse" },
  cursor: keywords(
    "cursor-",
    "auto default pointer wait text move help not-allowed none grab grabbing",
  ),
  "pointer-events": keywords("pointer-events-", "none auto"),
  "-webkit-font-smoothing": { antialiased: "antialiased", auto: "subpixel-antialiased" },
  "-moz-osx-font-smoothing": { grayscale: "antialiased", auto: "subpixel-antialiased" },
};

const LENGTH_KEYWORDS: Readonly<Record<string, string>> = {
  "0": "0",
  "0px": "0",
  auto: "auto",
  "100%": "full",
  "fit-content": "fit",
  "min-content": "min",
  "max-content": "max",
  none: "none",
};
const SIZE = new Set(["0", "auto", "full", "fit", "min", "max", "none"]);
const SPACE = new Set(["0", "auto"]);
const OFFSET = new Set(["0", "auto", "full"]);
const LENGTH_PREFIXES: Readonly<Record<string, readonly [string, ReadonlySet<string>]>> = {
  width: ["w", SIZE],
  height: ["h", SIZE],
  "min-width": ["min-w", SIZE],
  "max-width": ["max-w", SIZE],
  "min-height": ["min-h", SIZE],
  "max-height": ["max-h", SIZE],
  "flex-basis": ["basis", SIZE],
  "padding-top": ["pt", SPACE],
  "padding-right": ["pr", SPACE],
  "padding-bottom": ["pb", SPACE],
  "padding-left": ["pl", SPACE],
  "padding-inline": ["px", SPACE],
  "padding-block": ["py", SPACE],
  "padding-inline-start": ["ps", SPACE],
  "padding-inline-end": ["pe", SPACE],
  "margin-top": ["mt", SPACE],
  "margin-right": ["mr", SPACE],
  "margin-bottom": ["mb", SPACE],
  "margin-left": ["ml", SPACE],
  "margin-inline": ["mx", SPACE],
  "margin-block": ["my", SPACE],
  "margin-inline-start": ["ms", SPACE],
  "margin-inline-end": ["me", SPACE],
  "row-gap": ["gap-y", SPACE],
  "column-gap": ["gap-x", SPACE],
  top: ["top", OFFSET],
  right: ["right", OFFSET],
  bottom: ["bottom", OFFSET],
  left: ["left", OFFSET],
  "inset-inline": ["inset-x", OFFSET],
  "inset-block": ["inset-y", OFFSET],
};

function length(prefix: string, value: string, allowed: ReadonlySet<string>): string | null {
  const keyword = own(LENGTH_KEYWORDS, value.toLowerCase());
  if (keyword !== undefined && allowed.has(keyword)) return `${prefix}-${keyword}`;
  return prefixed(prefix, arbitrary(value));
}

type Sides = readonly [all: string, y: string | null, x: string | null, ...edges: string[]];
const PADDING: Sides = ["p", "py", "px", "pt", "pr", "pb", "pl"];
const MARGIN: Sides = ["m", "my", "mx", "mt", "mr", "mb", "ml"];
const INSET: Sides = ["inset", "inset-y", "inset-x", "top", "right", "bottom", "left"];
const BORDER: Sides = [
  "border",
  "border-y",
  "border-x",
  "border-t",
  "border-r",
  "border-b",
  "border-l",
];
const RADIUS: Sides = [
  "rounded",
  null,
  null,
  "rounded-tl",
  "rounded-tr",
  "rounded-br",
  "rounded-bl",
];

/** CSS 1–4 value box shorthands (top, right, bottom, left; or corners from top-left). */
function sides(
  value: string,
  [all, y, x, ...edges]: Sides,
  convert: (prefix: string, part: string) => string | null,
): string[] | null {
  const parts = splitValue(value);
  if (parts.length < 1 || parts.length > 4) return null;
  const [t = "", r = t, b = t, l = r] = parts;
  const pairs: [string, string][] =
    t === r && r === b && b === l
      ? [[all, t]]
      : y && x && t === b && r === l
        ? [
            [y, t],
            [x, r],
          ]
        : edges.map((prefix, index): [string, string] => [prefix, [t, r, b, l][index]!]);
  return allConverted(pairs.map(([prefix, part]) => convert(prefix, part)));
}

const PLAIN_COLOR = /^(?:#[\da-f]{3,8}|(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch)\([^()]*\)|[a-z]+)$/i;
const COLOR_KEYWORDS: Readonly<Record<string, string>> = {
  transparent: "transparent",
  currentcolor: "current",
  inherit: "inherit",
  white: "white",
  black: "black",
};
const isColor = (value: string) =>
  PLAIN_COLOR.test(value) && !/^(?:initial|unset|revert|revert-layer|none|auto)$/i.test(value);

function color(prefix: string, value: string): string | null {
  if (!isColor(value)) return null;
  const keyword = own(COLOR_KEYWORDS, value.toLowerCase());
  return keyword ? `${prefix}-${keyword}` : prefixed(prefix, arbitrary(value));
}

const radius = (prefix: string, value: string) =>
  value === "0" || value === "0px" ? `${prefix}-none` : prefixed(prefix, arbitrary(value));
const borderWidth = (prefix: string, value: string) =>
  value === "0" || value === "0px" ? `${prefix}-0` : prefixed(prefix, arbitrary(value));

/**
 * `1px solid #e5e5e5` → width, style and color classes. Tailwind's preflight zeroes widths
 * and styles, so the declaration converts only with an explicit width and style.
 */
function border(prefix: string, value: string): string[] | null {
  if (/^(?:none|0|0px)$/i.test(value)) return [`${prefix}-0`];
  let width: string | null = null;
  let style: string | null = null;
  let tint: string | null = null;
  for (const part of splitValue(value)) {
    if (!style && /^(?:solid|dashed|dotted|double|hidden|none)$/i.test(part))
      style = part.toLowerCase();
    else if (!width && /^(?:[\d.]|calc\(|thin$|medium$|thick$)/i.test(part)) width = part;
    else if (!tint && isColor(part)) tint = part;
    else return null;
  }
  if (!width || !style) return null;
  if (style === "none" || style === "hidden") return [`${prefix}-0`];
  return allConverted([
    borderWidth(prefix, width),
    `border-${style}`,
    ...(tint ? [color(prefix, tint)] : []),
  ]);
}

const FONT_WEIGHTS: Readonly<Record<string, string>> = {
  "100": "font-thin",
  "200": "font-extralight",
  "300": "font-light",
  "400": "font-normal",
  normal: "font-normal",
  "500": "font-medium",
  "600": "font-semibold",
  "700": "font-bold",
  bold: "font-bold",
  "800": "font-extrabold",
  "900": "font-black",
};
const FLEX: Readonly<Record<string, string>> = {
  "1": "flex-1",
  "1 1 0": "flex-1",
  "1 1 0%": "flex-1",
  auto: "flex-auto",
  "1 1 auto": "flex-auto",
  none: "flex-none",
  "0 0 auto": "flex-none",
  initial: "flex-initial",
  "0 1 auto": "flex-initial",
};
const SIMPLE_LENGTH = /^(?:\d+\.?\d*|\.\d+)[a-z%]+$/i;
const CORNERS: Readonly<Record<string, string>> = {
  "border-top-left-radius": "rounded-tl",
  "border-top-right-radius": "rounded-tr",
  "border-bottom-right-radius": "rounded-br",
  "border-bottom-left-radius": "rounded-bl",
};
const BORDER_SIDES: Readonly<Record<string, string>> = {
  top: "border-t",
  right: "border-r",
  bottom: "border-b",
  left: "border-l",
};

function growShrink(name: "grow" | "shrink", value: string): string | null {
  if (value === "1") return name;
  if (value === "0") return `${name}-0`;
  return NUMBER.test(value) ? `${name}-[${value}]` : null;
}

/** Tailwind (v4) classes for one declaration, or null to keep it as an inline style. */
function tailwindClasses(property: string, value: string): readonly string[] | null {
  const keywordTable = own(KEYWORD_CLASSES, property);
  if (keywordTable) return one(own(keywordTable, value.toLowerCase()) ?? null);
  const lengthPrefix = own(LENGTH_PREFIXES, property);
  if (lengthPrefix) return one(length(lengthPrefix[0], value, lengthPrefix[1]));
  const corner = own(CORNERS, property);
  if (corner) return one(radius(corner, value));
  const side = /^border-(top|right|bottom|left)(?:-(width|color))?$/.exec(property);
  if (side) {
    const prefix = own(BORDER_SIDES, side[1]!)!;
    if (side[2] === "width") return one(borderWidth(prefix, value));
    return side[2] === "color" ? one(color(prefix, value)) : border(prefix, value);
  }
  switch (property) {
    case "padding":
      return sides(value, PADDING, (prefix, part) => length(prefix, part, SPACE));
    case "margin":
      return sides(value, MARGIN, (prefix, part) => length(prefix, part, SPACE));
    case "inset":
      return sides(value, INSET, (prefix, part) => length(prefix, part, OFFSET));
    case "gap": {
      const [row = "", column] = splitValue(value);
      if (column === undefined) return one(length("gap", row, SPACE));
      return allConverted([length("gap-y", row, SPACE), length("gap-x", column, SPACE)]);
    }
    case "border-radius":
      return value.includes("/") ? null : sides(value, RADIUS, radius);
    case "border":
      return border("border", value);
    case "border-width":
      return sides(value, BORDER, borderWidth);
    case "border-color":
      return sides(value, BORDER, color);
    case "background":
    case "background-color":
      return one(color("bg", value));
    case "color":
      return one(color("text", value));
    case "font-size":
      return SIMPLE_LENGTH.test(value) ? one(prefixed("text", arbitrary(value))) : null;
    case "font-weight":
      return one(
        own(FONT_WEIGHTS, value.toLowerCase()) ?? (/^\d+$/.test(value) ? `font-[${value}]` : null),
      );
    case "font-family": {
      // Double-quoted names become single-quoted so the class stays inside className="…".
      const families = value
        .split(",")
        .map((family) => family.trim().replace(/^"([^"']*)"$/, "'$1'"));
      return families.some((family) => family.includes('"'))
        ? null
        : one(prefixed("font", arbitrary(families.join(","))));
    }
    case "line-height":
      return one(prefixed("leading", arbitrary(value)));
    case "letter-spacing":
      return one(prefixed("tracking", arbitrary(value)));
    case "opacity":
      return /^(?:\d+\.?\d*|\.\d+)%?$/.test(value) ? [`opacity-[${value}]`] : null;
    case "z-index":
      if (value === "auto" || value === "0") return [`z-${value}`];
      return /^-?\d+$/.test(value) ? [`z-[${value}]`] : null;
    case "flex-grow":
      return one(growShrink("grow", value));
    case "flex-shrink":
      return one(growShrink("shrink", value));
    case "flex":
      return one(own(FLEX, splitValue(value).join(" ")) ?? prefixed("flex", arbitrary(value)));
    case "box-shadow":
      if (value === "none") return ["shadow-none"];
      return value.includes("var(") ? null : one(prefixed("shadow", arbitrary(value)));
    case "aspect-ratio":
      if (value === "auto") return ["aspect-auto"];
      return /^1(?:\s*\/\s*1)?$/.test(value)
        ? ["aspect-square"]
        : one(prefixed("aspect", arbitrary(value.replace(/\s*\/\s*/, "/"))));
    case "grid-template-columns":
      return one(value === "none" ? "grid-cols-none" : prefixed("grid-cols", arbitrary(value)));
    case "grid-template-rows":
      return one(value === "none" ? "grid-rows-none" : prefixed("grid-rows", arbitrary(value)));
    default:
      return null;
  }
}

/**
 * Classes in declaration order. A declaration that doesn't convert stays inline, and so do the
 * longhands declared after it: an inline shorthand would otherwise beat their classes.
 */
function tailwind(styles: Styles): { classes: string[]; inline: Styles } {
  const classes = new Set<string>();
  const inline: Styles = new Map();
  for (const [property, value] of styles) {
    const converted = [...inline.keys()].some((shorthand) => covers(shorthand, property))
      ? null
      : tailwindClasses(property, value);
    if (converted) for (const name of converted) classes.add(name);
    else inline.set(property, value);
  }
  return { classes: [...classes], inline };
}

const VOID_TAGS = new Set("img input br hr meta link source area col embed track wbr".split(" "));
const BLOCK_TAGS = new Set(
  `div p h1 h2 h3 h4 h5 h6 main section article header footer nav aside ul ol li dl dt dd table thead tbody tfoot tr th td caption pre blockquote figure figcaption details summary hr form ${DESIGN_SHADER_TAG}`.split(
    " ",
  ),
);
const INLINE_TAGS = new Set(
  "span a b strong em i u s small sub sup mark label code abbr cite q time".split(" "),
);
// Text styles a copied layer inherited from the frame and its ancestors on the canvas.
const INHERITED = new Set(
  "color font font-family font-feature-settings font-variation-settings font-size font-style font-variant font-weight letter-spacing line-height text-align text-shadow text-transform white-space word-spacing word-break overflow-wrap paint-order -webkit-text-stroke -webkit-text-stroke-width -webkit-text-stroke-color -webkit-font-smoothing -moz-osx-font-smoothing".split(
    " ",
  ),
);
const LAYER_ROOT_POSITIONING = /^(?:position|top|right|bottom|left|inset(?:-.+)?|z-index)$/;

// Styles and classes are written separately; the rest only mean something to the editor.
const SKIPPED_ATTRIBUTE =
  /^(?:style|class|data-name|data-hidden|data-locked|data-matter-.*|data-hover-style|data-group-hover-style|data-hover-group|data-instance-(?:of|key)|data-link-.*|data-bp-style-\d+)$/;
// Valid JSX in every toolchain: no namespaces (`a:b`) or dots.
const JSX_ATTRIBUTE_NAME = /^[A-Za-z_][\w-]*$/;
const REACT_RESERVED = /^(?:on|(?:ref|key|children|dangerouslysetinnerhtml)$)/i;
const REACT_ATTRIBUTE_NAMES: Readonly<Record<string, string>> = {
  for: "htmlFor",
  tabindex: "tabIndex",
  colspan: "colSpan",
  rowspan: "rowSpan",
  readonly: "readOnly",
  maxlength: "maxLength",
  minlength: "minLength",
  autocomplete: "autoComplete",
  autofocus: "autoFocus",
  contenteditable: "contentEditable",
  spellcheck: "spellCheck",
  srcset: "srcSet",
  crossorigin: "crossOrigin",
  inputmode: "inputMode",
  enterkeyhint: "enterKeyHint",
  accesskey: "accessKey",
  datetime: "dateTime",
};
// A static export of a form control: React warns about `value`/`checked` without a handler.
const UNCONTROLLED: Readonly<Record<string, string>> = {
  value: "defaultValue",
  checked: "defaultChecked",
};
const BOOLEAN_ATTRIBUTES = new Set(
  "checked disabled selected open hidden readonly required multiple autofocus novalidate reversed inert default".split(
    " ",
  ),
);

// SVG attributes React knows by a camelCase name; the rest are written as stored.
const REACT_SVG_NAMES = new Set(
  "clip-path clip-rule color-interpolation fill-opacity fill-rule paint-order shape-rendering stop-color stop-opacity stroke-dasharray stroke-dashoffset stroke-linecap stroke-linejoin stroke-miterlimit stroke-opacity stroke-width vector-effect".split(
    " ",
  ),
);
/** A shader layer is the package's React component; these attributes become its props. */
const SHADER_PACKAGE = "@paper-design/shaders-react";
const SHADER_ATTRIBUTE = /^(?:type|params|speed|frame)$/;

function shaderProp(name: string, value: DesignShaderParamValue): string {
  if (typeof value === "string") return `${name}=${jsxAttributeValue(value)}`;
  if (typeof value === "object")
    return `${name}={[${value.map((item) => jsString(item, "'")).join(", ")}]}`;
  return `${name}={${String(value)}}`;
}

const camelCase = (name: string) =>
  name.replace(/-([a-z])/g, (_, char: string) => char.toUpperCase());

/** A short, stable ID scope per exported SVG, so two copied icons never share a gradient ID. */
function svgCodeScope(layerId: string): (id: string) => string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < layerId.length; index++)
    hash = Math.imul(hash ^ layerId.charCodeAt(index), 0x01000193) >>> 0;
  const prefix = `s${hash.toString(36)}`;
  return (id) => `${prefix}-${id}`;
}

function jsxAttributes(
  tag: string,
  attributes: Readonly<Record<string, string>>,
  svg: ((id: string) => string) | null,
): string[] {
  const result: string[] = [];
  for (const [name, stored] of Object.entries(attributes)) {
    if (SKIPPED_ATTRIBUTE.test(name) || !JSX_ATTRIBUTE_NAME.test(name) || REACT_RESERVED.test(name))
      continue;
    const lower = name.toLowerCase();
    if (svg) {
      const reactName = REACT_SVG_NAMES.has(name) ? camelCase(name) : name;
      result.push(`${reactName}=${jsxAttributeValue(scopeDesignSvgAttribute(svg, name, stored))}`);
      continue;
    }
    const raw = stored;
    const reactName =
      (["input", "textarea", "select"].includes(tag) ? own(UNCONTROLLED, lower) : undefined) ??
      own(REACT_ATTRIBUTE_NAMES, lower) ??
      name;
    if (BOOLEAN_ATTRIBUTES.has(lower)) result.push(reactName);
    else {
      // Base64 ignores whitespace; dropping it keeps image data on one line.
      const value = lower === "src" && raw.startsWith("data:") ? raw.replace(/\s+/g, "") : raw;
      result.push(`${reactName}=${jsxAttributeValue(value)}`);
    }
  }
  return result;
}

function layoutOf(tag: string, styles: ReadonlyMap<string, string>): Layout {
  const display = styles.get("display")?.toLowerCase();
  if (!display) return INLINE_TAGS.has(tag) ? "inline" : "block";
  if (/(?:^|[\s-])(?:flex|grid)$/.test(display)) return "flex";
  return display === "inline" || display === "contents" ? "inline" : "block";
}

/** Whitespace next to a block-level box is never rendered. */
function isBlockLevel(tag: string, styles: ReadonlyMap<string, string>): boolean {
  const display = styles.get("display")?.toLowerCase();
  if (!display) return BLOCK_TAGS.has(tag);
  return !display.startsWith("inline") && display !== "contents" && display !== "none";
}

function preserves(tag: string, styles: ReadonlyMap<string, string>, inherited: boolean): boolean {
  const mode = (styles.get("white-space-collapse") ?? styles.get("white-space"))?.toLowerCase();
  if (mode) return /pre|break-spaces/.test(mode);
  return inherited || tag === "pre" || tag === "textarea";
}

function rootExtras(styles: Styles, hasText: boolean): void {
  const extras: [string, string][] = [];
  if (hasText)
    extras.push(
      ["-webkit-font-smoothing", "antialiased"],
      ["-moz-osx-font-smoothing", "grayscale"],
      ["font-synthesis", "none"],
      ["overflow-wrap", "anywhere"],
    );
  for (const [property, value] of extras)
    if (!styles.has(property) && !(property === "overflow-wrap" && styles.has("word-wrap")))
      styles.set(property, value);
}

const MONTHS = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");

/** One comment line: nothing in a title can end the comment or start a new line. */
const commentText = (text: string) =>
  text
    .replace(/[\s\p{Cc}]+/gu, " ")
    .trim()
    .replaceAll("*/", "*\\/");

/**
 * "Copy as React" for a frame or one layer: a component whose JSX reproduces the
 * canvas rendering, with styles inline (`css`) or as Tailwind classes with an inline fallback.
 */
type CodeInput = {
  frame: Pick<DesignFrame, "width" | "height" | "style" | "layers" | "keyframes" | "breakpoints">;
  /** null exports the whole frame (root = frame div); otherwise that layer's subtree. */
  layerId: string | null;
  flavor: CanvasCodeFlavor;
  /** For the header comment. */
  title: string;
  date: Date;
  /** The work's tokens: the ones the code reads are written out beside it. */
  tokens?: readonly CanvasToken[] | undefined;
  /** The work's token modes, default first, for the exported mode blocks. */
  tokenModes?: readonly CanvasTokenMode[] | undefined;
  /** The mode the frame renders in, when not the default: the root carries its `data-mode`. */
  tokenMode?: string | undefined;
  /**
   * The work, for its components: each main the code uses becomes a React component, used at
   * every instance that differs from it only in text properties and placement.
   */
  work?: Pick<CanvasWork, "pages" | "components"> | undefined;
};

/**
 * What one code export gathers across the frame and every main it renders: the React
 * components it defines, the shader components it imports, and the motion CSS it uses.
 */
type CodeExport = {
  names: Map<string, string>;
  taken: Set<string>;
  code: string[][];
  shaders: Set<string>;
  hoverRules: string[];
  keyframes: Map<string, DesignKeyframes>;
  /** Breakpoint rules by width, for the styles no Tailwind class carries in that flavour. */
  breakpointRules: Map<number, string[]>;
  breakpointClasses: number;
  /** Widths the Tailwind flavour wrote `max-[…]:` classes for. */
  breakpointVariants: Set<number>;
};
/** Rendering a main: its text properties' elements by layer ID, and its root's ID. */
type MainContext = { textProps: ReadonlyMap<string, string>; rootId: string };

const pascalCase = (value: string) =>
  value
    .split(/[^a-zA-Z0-9]+/)
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join("");

export function canvasNodeToReact(input: CodeInput): string {
  const shared: CodeExport = {
    names: new Map(),
    taken: new Set(),
    code: [],
    shaders: new Set(),
    hoverRules: [],
    keyframes: new Map(),
    breakpointRules: new Map(),
    breakpointClasses: 0,
    breakpointVariants: new Set(),
  };
  const lines = renderReact(input, shared, null);
  const breakpointCss = breakpointRulesCss(shared.breakpointRules);
  const header = [
    "/**",
    ` * ${["From Matter Design", commentText(input.title)].filter(Boolean).join(": ")}`,
    ...(Number.isNaN(input.date.getTime())
      ? []
      : [
          ` * ${MONTHS[input.date.getMonth()]} ${input.date.getDate()}, ${input.date.getFullYear()}`,
        ]),
    " */",
  ];
  const body = lines
    ? ["  return (", ...lines.map((line) => `    ${line}`), "  );"]
    : ["  return null;"];
  const components = shared.code.flatMap((code) => [...code, ""]);
  const imports =
    shared.shaders.size > 0
      ? [`import { ${[...shared.shaders].sort().join(", ")} } from "${SHADER_PACKAGE}";`, ""]
      : [];
  return [
    ...header,
    ...imports,
    ...tokenComment(
      input.tokens,
      input.tokenModes,
      input.frame,
      lines && [...components, ...lines, breakpointCss],
    ),
    ...(lines
      ? motionComment(designKeyframesCss([...shared.keyframes.values()]), shared.hoverRules)
      : []),
    ...(lines ? breakpointComment(breakpointCss, shared.breakpointVariants) : []),
    ...components,
    "export default function () {",
    ...body,
    "}",
  ].join("\n");
}

function renderReact(
  input: CodeInput,
  shared: CodeExport,
  mainContext: MainContext | null,
): string[] | null {
  const { frame, layerId, flavor } = input;
  const nodes = new Map(frame.layers.nodes.map((node) => [node.id, node]));
  const parents = new Map<string, string>();
  for (const node of frame.layers.nodes)
    if (node.type === "element") for (const child of node.children) parents.set(child, node.id);
  const declared = new Map<string, [string, string][]>();
  const declarationsOf = (node: ElementLayer) => {
    let result = declared.get(node.id);
    if (!result) declared.set(node.id, (result = declarations(node.attributes.style)));
    return result;
  };
  const renderable = (node: ElementLayer) =>
    DESIGN_HTML_TAGS.has(node.tag) || DESIGN_SVG_TAGS.has(node.tag);
  /** Exported layers' hover styles, as class names and the CSS rules that go with them. */
  const motionClasses = new Map<ElementLayer["attributes"], string[]>();
  const hoverRules = shared.hoverRules;
  const exported: ElementLayer[] = [];
  const motionClassesOf = (attributes: ElementLayer["attributes"]) => {
    let classes = motionClasses.get(attributes);
    if (classes) return classes;
    classes = [];
    if (DESIGN_HOVER_GROUP_ATTRIBUTE in attributes) classes.push("hover-group");
    const important = (style: string) =>
      declarations(style)
        .map(([property, value]) => `${property}: ${value} !important`)
        .join("; ");
    const self = important(attributes[DESIGN_HOVER_STYLE_ATTRIBUTE] ?? "");
    const group = important(attributes[DESIGN_GROUP_HOVER_STYLE_ATTRIBUTE] ?? "");
    if (self || group) {
      const name = `hover-${hoverRules.length + 1}`;
      classes.push(name);
      // The layer's own styles are inline, so hover styles need !important to win over them.
      if (self) hoverRules.push(`.${name}:hover { ${self} }`);
      if (group) hoverRules.push(`.hover-group:hover .${name} { ${group} }`);
    }
    motionClasses.set(attributes, classes);
    return classes;
  };
  /**
   * Breakpoint overrides as `max-[…]:` utilities (Tailwind) or one `bp-N` class with rules
   * beside the JSX. Like hover rules they use !important so base styles stay inline where they
   * are; a utility gets `!` only where its property stays inline. Roots drop placement.
   */
  const breakpointClasses = new Map<ElementLayer["attributes"], string[]>();
  const breakpointClassesOf = (
    attributes: ElementLayer["attributes"],
    inline: ReadonlyMap<string, string>,
    root: boolean,
  ) => {
    let classes = breakpointClasses.get(attributes);
    if (classes) return classes;
    classes = [];
    const overrides = Object.entries(attributes)
      .flatMap(([name, style]): [number, Styles][] => {
        const width = designBreakpointWidthOfAttribute(name);
        if (width === null) return [];
        const styles = cascade(declarations(style));
        if (root)
          for (const property of styles.keys())
            if (LAYER_ROOT_POSITIONING.test(property)) styles.delete(property);
        return styles.size > 0 ? [[width, styles]] : [];
      })
      .sort(([a], [b]) => b - a);
    let name: string | undefined;
    for (const [width, styles] of overrides) {
      const rule: string[] = [];
      for (const [property, value] of styles) {
        const converted =
          flavor === "tailwind"
            ? (tailwindClasses(property, value) ?? one(arbitraryProperty(property, value)))
            : null;
        if (!converted) {
          rule.push(`${property}: ${value} !important`);
          continue;
        }
        const important = [...inline.keys()].some(
          (other) => other === property || covers(other, property) || covers(property, other),
        );
        // Tailwind's max-[w] stops short of w, and an override applies at its own width.
        for (const utility of converted)
          classes.push(`max-[${width + 1}px]:${utility}${important ? "!" : ""}`);
        shared.breakpointVariants.add(width);
      }
      if (rule.length === 0) continue;
      name ??= `bp-${++shared.breakpointClasses}`;
      const rules = shared.breakpointRules.get(width) ?? [];
      rules.push(`.${name} { ${rule.join("; ")} }`);
      shared.breakpointRules.set(width, rules);
    }
    if (name) classes.unshift(name);
    breakpointClasses.set(attributes, classes);
    return classes;
  };
  const visible = (node: ElementLayer) =>
    renderable(node) && node.attributes["data-hidden"] !== "true";

  const hasText = (ids: readonly string[]) => {
    const seen = new Set<string>();
    const visit = (id: string): boolean => {
      const node = nodes.get(id);
      if (!node || seen.has(id)) return false;
      seen.add(id);
      if (node.type === "text") return node.text.trim() !== "";
      // An SVG's title and description are not text on the page.
      return visible(node) && node.tag !== "svg" && node.children.some(visit);
    };
    return ids.some(visit);
  };

  /** An element's opening tag, without its closing `>`. */
  const opening = (
    tag: string,
    attributes: Readonly<Record<string, string>>,
    styles: Styles,
    svg: ((id: string) => string) | null = null,
    props: readonly string[] = [],
    spread = false,
    root = false,
  ): string => {
    if (!styles.has("box-sizing")) styles.set("box-sizing", "border-box");
    const { classes, inline } =
      flavor === "tailwind" ? tailwind(styles) : { classes: [], inline: styles };
    const className = [
      ...(attributes.class?.split(/\s+/) ?? []),
      ...motionClassesOf(attributes),
      ...classes,
      ...breakpointClassesOf(attributes, inline, root),
    ].filter(Boolean);
    const parts = [
      tag,
      ...(className.length > 0 ? [`className=${jsxAttributeValue(className.join(" "))}`] : []),
      ...jsxAttributes(tag, attributes, svg),
      ...props,
      ...(inline.size > 0
        ? [`style=${styleObject(inline, spread ? "style" : undefined)}`]
        : spread
          ? ["style={style}"]
          : []),
    ];
    return `<${parts.join(" ")}`;
  };
  const element = (
    tag: string,
    attributes: Readonly<Record<string, string>>,
    styles: Styles,
    body: readonly string[],
    svg: ((id: string) => string) | null = null,
    props: readonly string[] = [],
    spread = false,
    root = false,
  ): string[] => {
    const open = opening(tag, attributes, styles, svg, props, spread, root);
    if (body.length === 0) return [`${open} />`];
    return [`${open}>`, ...body.map((line) => `  ${line}`), `</${tag}>`];
  };

  const visited = new Set<string>();

  const text = (
    raw: string,
    context: ChildContext,
    before: ElementLayer | string | undefined,
    after: ElementLayer | string | undefined,
  ): string[] => {
    // HTML collapsing; trimmed only where the browser wouldn't render the space either.
    const edge = (neighbor: ElementLayer | string | undefined) =>
      context.layout === "flex" ||
      (neighbor === undefined
        ? context.layout === "block"
        : typeof neighbor !== "string" &&
          isBlockLevel(neighbor.tag, new Map(declarationsOf(neighbor))));
    let value = raw;
    if (!context.preserve) {
      value = value.replace(/[ \t\n\r\f]+/g, " ");
      if (edge(before)) value = value.replace(/^ /, "");
      if (edge(after)) value = value.replace(/ $/, "");
    } else if (context.layout === "flex" && /^[ \t\n\r\f]*$/.test(value)) value = "";
    if (!value) return [];
    return [TEXT_UNSAFE.test(value) ? `{${jsString(value, '"')}}` : value];
  };

  const children = (ids: readonly string[], context: ChildContext, depth: number): string[] => {
    if (depth > DESIGN_CANVAS_MAX_DEPTH) return [];
    // Adjacent text runs merge, as hidden layers between them don't render.
    const items: (ElementLayer | string)[] = [];
    for (const id of ids) {
      const node = nodes.get(id);
      if (!node || visited.has(id)) continue;
      visited.add(id);
      const last = items.at(-1);
      // Inside an SVG only its title and description hold text.
      if (node.type === "text" && context.svg && !DESIGN_SVG_TEXT_TAGS.has(context.parent ?? ""))
        continue;
      if (node.type === "text") {
        if (typeof last === "string") items[items.length - 1] = last + node.text;
        else items.push(node.text);
      } else if (visible(node)) items.push(node);
    }
    return items.flatMap((item, index) =>
      typeof item === "string"
        ? text(item, context, items[index - 1], items[index + 1])
        : layer(item, cascade(declarationsOf(item)), context.preserve, depth, context.svg),
    );
  };

  /**
   * A text with styled spans (`@t3tools/shared/matterDesign/designCanvasText`) reads as one line of JSX, as
   * the sentence it is: `Ship <span style={…}>twice as fast</span> today`. Spaces between
   * tags stay as written; text at the line's edges that starts or ends with one, or holds what
   * JSX would read as markup, becomes a string literal.
   */
  const richText = (node: ElementLayer, preserve: boolean): string | null => {
    if (designTextBlockKind(nodes, node.id) !== "rich") return null;
    const collapse = (value: string) => (preserve ? value : value.replace(/[ \t\n\r\f]+/g, " "));
    const literal = (value: string, edgeStart: boolean, edgeEnd: boolean) =>
      INLINE_TEXT_UNSAFE.test(value) ||
      (edgeStart && /^\s/.test(value)) ||
      (edgeEnd && /\s$/.test(value))
        ? `{${jsString(value, '"')}}`
        : value;
    const items: (string | ElementLayer)[] = [];
    for (const id of node.children) {
      const child = nodes.get(id);
      if (!child || visited.has(id)) continue;
      visited.add(id);
      const last = items.at(-1);
      if (child.type === "text") {
        if (typeof last === "string") items[items.length - 1] = last + child.text;
        else items.push(child.text);
      } else items.push(child);
    }
    const parts = items.flatMap((item, index) => {
      const first = index === 0;
      const end = index === items.length - 1;
      if (typeof item !== "string") {
        const inner = collapse(
          item.children
            .map((id) => {
              visited.add(id);
              const child = nodes.get(id);
              return child?.type === "text" ? child.text : "";
            })
            .join(""),
        );
        exported.push(item);
        const open = opening(item.tag, item.attributes, cascade(declarationsOf(item)));
        return [inner ? `${open}>${literal(inner, false, false)}</${item.tag}>` : `${open} />`];
      }
      let value = collapse(item);
      // A block's own edges render no space, as the browser lays it out.
      if (!preserve && first) value = value.replace(/^ /, "");
      if (!preserve && end) value = value.replace(/ $/, "");
      return value ? [literal(value, first, end)] : [];
    });
    return parts.join("");
  };

  const scopes = new Map<string, (id: string) => string>();

  /** Only what the layer stores: the component's own defaults match the canvas's. */
  const shaderLayer = (node: ElementLayer, styles: Styles): string[] => {
    const shader = readDesignShaderLayer(node.attributes);
    if (!shader) return [];
    const component = designShaderComponentName(shader.type);
    shared.shaders.add(component);
    exported.push(node);
    const props = [
      ...Object.entries(shader.params).map(([name, value]) => shaderProp(name, value)),
      ...(node.attributes.speed === undefined ? [] : [`speed={${shader.speed}}`]),
      ...(node.attributes.frame === undefined ? [] : [`frame={${shader.frame}}`]),
    ];
    const attributes = Object.fromEntries(
      Object.entries(node.attributes).filter(([name]) => !SHADER_ATTRIBUTE.test(name)),
    );
    return element(
      component,
      attributes,
      styles,
      [],
      null,
      props,
      node.id === mainContext?.rootId,
      node.id === layerId,
    );
  };

  const layer = (
    node: ElementLayer,
    styles: Styles,
    inheritedPreserve: boolean,
    depth: number,
    svg: string | null = null,
  ): string[] => {
    const usage = svg === null ? componentUsage(node) : null;
    if (usage) return [usage];
    if (node.tag === DESIGN_SHADER_TAG) return shaderLayer(node, styles);
    // An inline SVG's IDs are scoped to it, as on the canvas; its descendants share its scope.
    const scope = svg ?? (node.tag === "svg" ? node.id : null);
    const context = {
      preserve: preserves(node.tag, styles, inheritedPreserve),
      layout: layoutOf(node.tag, styles),
      svg: scope,
      parent: node.tag,
    };
    const prop = scope === null ? mainContext?.textProps.get(node.id) : undefined;
    const rich = scope === null && prop === undefined ? richText(node, context.preserve) : null;
    const body =
      prop !== undefined
        ? [`{${prop}}`]
        : rich !== null
          ? rich
            ? [rich]
            : []
          : VOID_TAGS.has(node.tag)
            ? []
            : children(node.children, context, depth + 1);
    exported.push(node);
    let scoped: ((id: string) => string) | null = null;
    if (scope !== null) {
      scoped = scopes.get(scope) ?? svgCodeScope(scope);
      scopes.set(scope, scoped);
    }
    return element(
      node.tag,
      node.attributes,
      styles,
      body,
      scoped,
      [],
      node.id === mainContext?.rootId,
      node.id === layerId,
    );
  };

  /** `<Button label="Save" />` for an instance its component can draw, else null. */
  const componentUsage = (node: ElementLayer): string | null => {
    const work = input.work;
    const componentId = node.attributes[DESIGN_INSTANCE_OF_ATTRIBUTE];
    const component = work?.components?.find((item) => item.id === componentId);
    const main = component && work ? designComponentMain(work, component) : null;
    if (!component || !main) return null;
    const textElements = new Set(Object.values(component.textProps ?? {}));
    const unit: DesignLayerUnit = { nodes, rootId: node.id };
    const instanceElement = (key: string) =>
      key === main.rootId
        ? node
        : [...nodes.values()].find(
            (item): item is ElementLayer =>
              item.type === "element" && item.attributes[DESIGN_INSTANCE_KEY_ATTRIBUTE] === key,
          );
    const plainText = (element: ElementLayer | undefined, from: ReadonlyMap<string, DesignLayer>) =>
      element?.children.every((id) => from.get(id)?.type === "text")
        ? element.children.map((id) => (from.get(id) as { text: string }).text).join("")
        : null;
    // Anything but its text properties' text needs the instance drawn out in full.
    const drawable = designInstanceOverrides(unit, main).every(
      (override) =>
        (override.kind === "text" || override.kind === "content") &&
        textElements.has(override.key) &&
        plainText(instanceElement(override.key), nodes) !== null,
    );
    // The function's root drops placement at breakpoints, so an instance placed there is drawn.
    const placedAtBreakpoint = Object.entries(node.attributes).some(
      ([attribute, style]) =>
        designBreakpointWidthOfAttribute(attribute) !== null &&
        declarations(style).some(([property]) => LAYER_ROOT_POSITIONING.test(property)),
    );
    if (!drawable || placedAtBreakpoint) return null;
    const name = componentName(component, main);
    const props = Object.entries(component.textProps ?? {}).flatMap(([prop, key]) => {
      const text = plainText(instanceElement(key), nodes);
      const original = plainText(main.nodes.get(key) as ElementLayer | undefined, main.nodes);
      return text === null || text === original ? [] : [`${prop}=${jsxAttributeValue(text)}`];
    });
    const placement = new Map(
      declarationsOf(node).filter(([property]) => LAYER_ROOT_POSITIONING.test(property)),
    );
    if (placement.size > 0) props.push(`style=${styleObject(placement)}`);
    return `<${[name, ...props].join(" ")} />`;
  };

  /** Defines the component's React function once and returns its name. */
  const componentName = (
    component: CanvasComponent,
    main: DesignLayerUnit & { frame: DesignFrame },
  ) => {
    const known = shared.names.get(component.id);
    if (known) return known;
    const base =
      pascalCase([component.name, ...Object.values(component.variant ?? {})].join(" ")) ||
      "Component";
    let name = /^[A-Z]/.test(base) ? base : `C${base}`;
    for (let index = 2; shared.taken.has(name); index++) name = `${base}${index}`;
    shared.names.set(component.id, name);
    shared.taken.add(name);
    const textProps = Object.entries(component.textProps ?? {});
    const defaults = textProps.map(([prop, key]) => {
      const element = main.nodes.get(key);
      const text =
        element?.type === "element"
          ? element.children.map((id) => {
              const child = main.nodes.get(id);
              return child?.type === "text" ? child.text : "";
            })
          : [];
      return `${prop} = ${jsString(text.join("").trim(), '"')}`;
    });
    const lines = renderReact({ ...input, frame: main.frame, layerId: component.layerId }, shared, {
      textProps: new Map(textProps.map(([prop, key]) => [key, prop])),
      rootId: main.rootId,
    });
    shared.code.push([
      `function ${name}({ ${[...defaults, "style"].join(", ")} }) {`,
      ...(lines
        ? ["  return (", ...lines.map((line) => `    ${line}`), "  );"]
        : ["  return null;"]),
      "}",
    ]);
    return name;
  };

  const frameDeclarations = declarations(frame.style);
  const exportFrame = (): string[] => {
    const styles = cascade([
      ["width", `${frame.width}px`],
      ["height", `${frame.height}px`],
      ...frameDeclarations.filter(([property]) => property !== "width" && property !== "height"),
    ]);
    // What DESIGN_FRAME_BASE_CSS gives every frame root.
    if (!styles.has("position")) styles.set("position", "relative");
    if (!["overflow", "overflow-x", "overflow-y"].some((property) => styles.has(property)))
      styles.set("overflow", "hidden");
    if (!styles.has("background") && !styles.has("background-color"))
      styles.set("background-color", "#fff");
    rootExtras(styles, hasText(frame.layers.roots));
    const context = { preserve: preserves("div", styles, false), layout: layoutOf("div", styles) };
    const mode = input.tokenMode ? { "data-mode": input.tokenMode } : {};
    // At each breakpoint the root is that wide, as the canvas draws it there.
    const breakpoints = Object.fromEntries(
      sortDesignBreakpoints(frame.breakpoints ?? []).map((breakpoint) => [
        designBreakpointStyleAttribute(breakpoint.width),
        [
          ...declarations(breakpoint.style).filter(
            ([property]) => property !== "width" && property !== "height",
          ),
          ["width", `${breakpoint.width}px`],
          ...(breakpoint.height === undefined || breakpoint.height === frame.height
            ? []
            : [["height", `${breakpoint.height}px`]]),
        ]
          .map(([property, value]) => `${property}:${value}`)
          .join(";"),
      ]),
    );
    return element(
      "div",
      { ...mode, ...breakpoints },
      styles,
      children(frame.layers.roots, context, 0),
    );
  };

  const exportLayer = (node: DesignLayer): string[] | null => {
    visited.add(node.id);
    if (node.type === "text") {
      const lines = text(node.text, { preserve: false, layout: "block" }, undefined, undefined);
      return lines.length > 0 ? ["<>", ...lines.map((line) => `  ${line}`), "</>"] : null;
    }
    if (!renderable(node)) return null;
    const ancestors: ElementLayer[] = [];
    for (let id = parents.get(node.id); id && ancestors.length <= DESIGN_CANVAS_MAX_DEPTH;) {
      const parent = nodes.get(id);
      if (parent?.type !== "element") break;
      ancestors.unshift(parent);
      id = parents.get(id);
    }
    // Children, not the layer itself: an explicitly copied hidden layer is still exported.
    const subtreeHasText = hasText(node.children);
    // Pasted elsewhere, the layer no longer inherits the frame's text styles, so carry them.
    const inherited = subtreeHasText
      ? [frameDeclarations, ...ancestors.map(declarationsOf)]
          .flat()
          .filter(([property]) => INHERITED.has(property))
      : [];
    const styles = cascade([...inherited, ...declarationsOf(node)]);
    // The layer is now the component's root: drop where it sat in its old parent.
    for (const property of styles.keys())
      if (LAYER_ROOT_POSITIONING.test(property)) styles.delete(property);
    rootExtras(styles, subtreeHasText);
    const inheritedPreserve = ancestors.reduce(
      (preserve, ancestor) => preserves(ancestor.tag, new Map(declarationsOf(ancestor)), preserve),
      preserves("div", new Map(frameDeclarations), false),
    );
    // A shape copied from inside an SVG keeps that SVG's ID scope and attribute names.
    const svgRoot = ancestors.find((ancestor) => ancestor.tag === "svg")?.id ?? null;
    return layer(node, styles, inheritedPreserve, 0, svgRoot);
  };

  const target = layerId === null ? undefined : nodes.get(layerId);
  const lines = layerId === null ? exportFrame() : target ? exportLayer(target) : null;
  if (lines) {
    const used = designKeyframesUsedBy(layerId === null ? frame : {}, exported);
    const atBreakpoints = [
      ...(layerId === null ? (frame.breakpoints ?? []).map((breakpoint) => breakpoint.style) : []),
      ...exported.flatMap((node) =>
        Object.entries(node.attributes).flatMap(([name, style]) =>
          designBreakpointWidthOfAttribute(name) === null ? [] : [style],
        ),
      ),
    ];
    for (const name of designKeyframesUsedBy({ style: atBreakpoints.join(";") }, []))
      used.add(name);
    for (const rule of frame.keyframes ?? [])
      if (used.has(rule.name) && !shared.keyframes.has(rule.name))
        shared.keyframes.set(rule.name, rule);
  }
  return lines;
}

/** The keyframes and hover rules the exported code uses, as CSS for the app's stylesheet. */
function motionComment(keyframes: string, hoverRules: readonly string[]): string[] {
  const css = [keyframes, ...hoverRules].filter(Boolean).join("\n");
  if (!css) return [];
  return [
    "/*",
    " * Motion this component uses. Add it to your CSS (e.g. globals.css):",
    " *",
    ...css.split("\n").map((line) => ` * ${line.replaceAll("*/", "* /")}`),
    " */",
  ];
}

/** The tokens the exported code reads, as CSS and as a Tailwind v4 theme, in a comment. */
function tokenComment(
  tokens: readonly CanvasToken[] | undefined,
  modes: readonly CanvasTokenMode[] | undefined,
  frame: Pick<DesignFrame, "style">,
  lines: readonly string[] | null,
): string[] {
  if (!tokens?.length || !lines) return [];
  const used = designTokensUsedBy(tokens, [frame.style ?? "", ...lines]);
  if (used.length === 0) return [];
  const comment = (text: string) =>
    text.split("\n").map((line) => ` * ${line.replaceAll("*/", "* /")}`);
  return [
    "/*",
    " * Design tokens this component reads. Plain CSS (e.g. globals.css):",
    " *",
    ...comment(designTokensCss(used, modes)),
    " *",
    " * Or as a Tailwind v4 theme:",
    " *",
    ...comment(designTokensTailwindTheme(used, modes)),
    " */",
  ];
}

/** `[property:value]`, Tailwind's arbitrary property, or null when it can't be one safe token. */
function arbitraryProperty(property: string, value: string): string | null {
  const token = arbitrary(value);
  return token ? `[${property}:${token.slice(1, -1)}]` : null;
}

/** Breakpoint rules, widest first so the narrower ones, later in the sheet, win. */
const breakpointRulesCss = (rules: ReadonlyMap<number, readonly string[]>) =>
  [...rules]
    .sort(([a], [b]) => b - a)
    .map(([width, list]) =>
      [`@media (max-width: ${width}px) {`, ...list.map((rule) => `  ${rule}`), "}"].join("\n"),
    )
    .join("\n");

/** How the exported code changes at narrower widths, and the CSS it needs for that. */
function breakpointComment(css: string, variants: ReadonlySet<number>): string[] {
  if (!css && variants.size === 0) return [];
  const widths = [...variants].sort((a, b) => b - a);
  return [
    "/*",
    " * Responsive, desktop-first: each breakpoint's styles apply at its width and narrower, the",
    " * narrower winning.",
    ...(widths.length > 0
      ? [
          ` * Tailwind's max-[w] stops short of w: ${widths
            .map((width) => `max-[${width + 1}px] is ${width}px and narrower`)
            .join(", ")}.`,
        ]
      : []),
    ...(css
      ? [
          " * Add these rules to your CSS (e.g. globals.css):",
          " *",
          ...css.split("\n").map((line) => ` * ${line.replaceAll("*/", "* /")}`),
        ]
      : []),
    " */",
  ];
}
