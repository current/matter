/**
 * Grades one recorded design-agent run against the five checks in the design-agent spec's
 * "Verifying it" list, plus two from the Doop/Paper bake-off (a stock accent, monogram tiles).
 * Plain logic over the transcript, so `run.test.ts` needs no server code.
 */

/** What the agent did, in order: assistant text and design tool calls (names without MCP prefix). */
export type Step =
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "call"; readonly tool: string; readonly input: unknown };

export type Check = { readonly id: string; readonly pass: boolean; readonly reason: string };
export const CHECK_IDS = [
  "brief-first",
  "small-groups",
  "white-ground",
  "flex-gap",
  "finish-last",
  "mood-accent",
  "real-marks",
] as const;
export type CheckId = (typeof CHECK_IDS)[number];

/** Tools that change the canvas. A brief must be posted before the first of these. */
export const MUTATING_TOOLS: ReadonlySet<string> = new Set([
  "design_create_canvas",
  "design_open_canvas",
  "design_create_folder",
  "design_update_canvas",
  "design_duplicate_canvas",
  "design_update_pages",
  "design_put_frame",
  "design_edit_layers",
  "design_update_layout",
  "design_add_font",
  "design_import_asset",
  "design_reply_comment",
  "design_finish",
]);
/** Calls that write a frame's content. Screenshot cadence counts these. */
const WRITE_TOOLS: ReadonlySet<string> = new Set(["design_put_frame", "design_edit_layers"]);

/** Spec: palette of 5–6 hexes. Four is the floor, so one colour named in words still passes. */
export const MIN_BRIEF_HEXES = 4;
/** One visual group: an HTML write fails only when it exceeds both bounds. */
export const MAX_GROUP_ELEMENTS = 20;
export const MAX_GROUP_CHARS = 2_000;
/** Writes allowed in a row without a `design_screenshot` between them. */
export const MAX_WRITES_BETWEEN_SCREENSHOTS = 3;
/** The most-used accent family must hold at least this share of accent uses. */
export const MIN_PRIMARY_ACCENT_SHARE = 0.4;
/** Framework and OS default accents: a primary this close (OKLab distance) is a stock pick. */
export const STOCK_ACCENTS = [
  "#3B82F6",
  "#2563EB",
  "#1D4ED8",
  "#6366F1",
  "#4F46E5",
  "#4338CA",
  "#0EA5E9",
  "#0D6EFD",
  "#007BFF",
  "#007AFF",
  "#0A84FF",
  "#1976D2",
  "#2196F3",
  "#1A73E8",
  "#0066FF",
  "#635BFF",
] as const;
export const STOCK_ACCENT_DISTANCE = 0.05;
/** A tile this small or smaller holding only initials stands in for a mark. */
export const MONOGRAM_MAX_SIDE = 64;

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export const bareToolName = (name: string) => name.replace(/^mcp__.+?__/, "");

const VOID_TAGS = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "source",
  "track",
  "wbr",
]);
const TAG = /<!--[\s\S]*?-->|<(\/?)([a-zA-Z][\w:-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/g;

export type HtmlTag = {
  readonly name: string;
  readonly attributes: string;
  readonly closing: boolean;
  /** Void or self-closed: opens nothing. */
  readonly empty: boolean;
  readonly start: number;
  readonly end: number;
};

export const htmlTags = (html: string): Array<HtmlTag> =>
  [...html.matchAll(TAG)].flatMap((match) => {
    if (match[2] === undefined) return [];
    const name = match[2].toLowerCase();
    const attributes = match[3] ?? "";
    return [
      {
        name,
        attributes,
        closing: match[1] === "/",
        empty: VOID_TAGS.has(name) || attributes.trimEnd().endsWith("/"),
        start: match.index,
        end: match.index + match[0].length,
      },
    ];
  });

/** End offset of the element whose start tag is `tags[index]`, or the end of the HTML. */
export const elementEnd = (tags: ReadonlyArray<HtmlTag>, index: number, html: string) => {
  const open = tags[index]!;
  if (open.empty) return open.end;
  let depth = 0;
  for (const tag of tags.slice(index)) {
    if (tag.empty) continue;
    depth += tag.closing ? -1 : 1;
    if (depth === 0) return tag.end;
  }
  return html.length;
};

export const attribute = (attributes: string, name: string) => {
  const match = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i").exec(
    attributes,
  );
  return match === null ? undefined : (match[1] ?? match[2] ?? match[3] ?? "");
};

/** Drops each `<svg>`'s insides: an icon is one element however many paths draw it. */
export const collapseSvg = (html: string) => {
  let out = html;
  for (;;) {
    const tags = htmlTags(out);
    const index = tags.findIndex(
      (tag, i) =>
        tag.name === "svg" &&
        !tag.closing &&
        !tag.empty &&
        tags[i + 1] !== undefined &&
        !(tags[i + 1]!.name === "svg" && tags[i + 1]!.closing),
    );
    if (index === -1) return out;
    const open = tags[index]!;
    const end = elementEnd(tags, index, out);
    out = `${out.slice(0, open.end)}</svg>${out.slice(end)}`;
  }
};

const STATUS_BAR = /status[\s_-]?bar/i;
const NAMING_ATTRIBUTES = [
  "layer-name",
  "data-name",
  "data-layer-name",
  "id",
  "class",
  "aria-label",
];

/** Removes elements named as a status bar: the paste from `design_guide("mobile-status-bar")`. */
export const stripStatusBar = (html: string) => {
  let out = html;
  for (;;) {
    const tags = htmlTags(out);
    const index = tags.findIndex(
      (tag) =>
        !tag.closing &&
        NAMING_ATTRIBUTES.some((name) => STATUS_BAR.test(attribute(tag.attributes, name) ?? "")),
    );
    if (index === -1) return out;
    out = out.slice(0, tags[index]!.start) + out.slice(elementEnd(tags, index, out));
  }
};

/** Elements (svg counted once) and characters (svg insides and runs of whitespace dropped). */
export const htmlSize = (html: string) => {
  const collapsed = collapseSvg(html);
  return {
    elements: htmlTags(collapsed).filter((tag) => !tag.closing).length,
    chars: collapsed.replace(/\s+/g, " ").trim().length,
  };
};

export type Declaration = { readonly property: string; readonly value: string };

const splitTopLevel = (text: string, separator: string) => {
  const parts: Array<string> = [];
  let depth = 0;
  let quote: string | undefined;
  let current = "";
  for (const char of text) {
    if (quote !== undefined) {
      if (char === quote) quote = undefined;
    } else if (char === '"' || char === "'") quote = char;
    else if (char === "(") depth++;
    else if (char === ")") depth--;
    else if (char === separator && depth === 0) {
      parts.push(current);
      current = "";
      continue;
    }
    current += char;
  }
  parts.push(current);
  return parts;
};

/** Declarations from a stylesheet (innermost `{}` blocks) or a bare declaration list. */
export const parseDeclarations = (css: string): Array<Declaration> => {
  const source = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const blocks = source.includes("{")
    ? [...source.matchAll(/\{([^{}]*)\}/g)].map((match) => match[1] ?? "")
    : [source];
  return blocks.flatMap((block) =>
    splitTopLevel(block, ";").flatMap((part) => {
      const colon = part.indexOf(":");
      if (colon === -1) return [];
      const property = part.slice(0, colon).trim().toLowerCase();
      const value = part
        .slice(colon + 1)
        .replace(/!important/i, "")
        .trim();
      return property === "" || value === "" ? [] : [{ property, value }];
    }),
  );
};

const kebab = (name: string) =>
  name.startsWith("--") ? name : name.replace(/[A-Z]/g, (char) => `-${char.toLowerCase()}`);

/** `{ backgroundColor: "#fff" }`, or per-node maps of them, as declarations. */
const styleObjectDeclarations = (style: Readonly<Record<string, unknown>>): Array<Declaration> =>
  Object.entries(style).flatMap(([key, value]) =>
    isRecord(value)
      ? styleObjectDeclarations(value)
      : typeof value === "string" || typeof value === "number"
        ? [{ property: kebab(key).toLowerCase(), value: String(value) }]
        : [],
  );

export const decodeEntities = (text: string) =>
  text
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&amp;/g, "&");

const SVG_PAINT = ["fill", "stroke", "stop-color"];

/** Inline styles, `<style>` blocks and SVG paint attributes. */
const htmlDeclarations = (html: string): Array<Declaration> => {
  const tags = htmlTags(html);
  const inline = tags
    .filter((tag) => !tag.closing)
    .flatMap((tag) => {
      const style = attribute(tag.attributes, "style");
      const paint = SVG_PAINT.flatMap((name) => {
        const value = attribute(tag.attributes, name);
        return value === undefined ? [] : [{ property: name, value }];
      });
      return [...(style === undefined ? [] : parseDeclarations(decodeEntities(style))), ...paint];
    });
  const sheets = [...html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)].flatMap((match) =>
    parseDeclarations(match[1] ?? ""),
  );
  return [...inline, ...sheets];
};

/** Everything one write call puts on the canvas: its HTML and every declaration in it. */
export type Written = {
  readonly html: ReadonlyArray<string>;
  readonly declarations: ReadonlyArray<Declaration>;
};

const STYLE_KEYS = new Set(["style", "styles", "css"]);

export const writtenBy = (input: unknown): Written => {
  const html: Array<string> = [];
  const declarations: Array<Declaration> = [];
  const visit = (value: unknown, key: string) => {
    if (typeof value === "string") {
      if (key === "html") {
        html.push(value);
        declarations.push(...htmlDeclarations(value));
      } else if (STYLE_KEYS.has(key)) declarations.push(...parseDeclarations(value));
    } else if (Array.isArray(value)) for (const item of value) visit(item, key);
    else if (isRecord(value)) {
      if (key === "style" || key === "styles") declarations.push(...styleObjectDeclarations(value));
      else for (const [name, item] of Object.entries(value)) visit(item, name);
    }
  };
  visit(input, "");
  return { html, declarations };
};

export const calls = (steps: ReadonlyArray<Step>) =>
  steps.flatMap((step, index) =>
    step.kind === "call" ? [{ ...step, tool: bareToolName(step.tool), index }] : [],
  );

export const writes = (steps: ReadonlyArray<Step>) =>
  calls(steps).filter((call) => WRITE_TOOLS.has(call.tool));

/** Custom properties declared anywhere in the run, so `var(--bg)` resolves to its colour. */
export const customProperties = (written: ReadonlyArray<Written>) => {
  const map = new Map<string, string>();
  for (const declaration of written.flatMap((entry) => entry.declarations)) {
    if (declaration.property.startsWith("--")) map.set(declaration.property, declaration.value);
  }
  return map;
};

export const resolveVars = (value: string, vars: ReadonlyMap<string, string>, depth = 0): string =>
  depth > 6
    ? value
    : value.replace(
        /var\(\s*(--[\w-]+)\s*(?:,\s*([^()]*(?:\([^()]*\))?[^()]*))?\)/g,
        (_, name, fallback) => resolveVars(vars.get(name) ?? fallback ?? "", vars, depth + 1),
      );

export type Rgb = {
  readonly r: number;
  readonly g: number;
  readonly b: number;
  readonly a: number;
};

const NAMED: Readonly<Record<string, string>> = {
  white: "#ffffff",
  black: "#000000",
  snow: "#fffafa",
  ivory: "#fffff0",
  beige: "#f5f5dc",
  linen: "#faf0e6",
  cornsilk: "#fff8dc",
  seashell: "#fff5ee",
  oldlace: "#fdf5e6",
  floralwhite: "#fffaf0",
  antiquewhite: "#faebd7",
  papayawhip: "#ffefd5",
  blanchedalmond: "#ffebcd",
  bisque: "#ffe4c4",
  wheat: "#f5deb3",
  whitesmoke: "#f5f5f5",
  ghostwhite: "#f8f8ff",
  gainsboro: "#dcdcdc",
  lightgray: "#d3d3d3",
  lightgrey: "#d3d3d3",
  silver: "#c0c0c0",
  gray: "#808080",
  grey: "#808080",
  red: "#ff0000",
  crimson: "#dc143c",
  firebrick: "#b22222",
  tomato: "#ff6347",
  coral: "#ff7f50",
  orangered: "#ff4500",
  orange: "#ffa500",
  darkorange: "#ff8c00",
  sienna: "#a0522d",
  chocolate: "#d2691e",
  brown: "#a52a2a",
  gold: "#ffd700",
  yellow: "#ffff00",
  green: "#008000",
  teal: "#008080",
  blue: "#0000ff",
  navy: "#000080",
  royalblue: "#4169e1",
  purple: "#800080",
};

const COLOR_TOKEN = /#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?|oklch|oklab)\([^()]*\)|\b[a-z]+\b/gi;

const numbers = (body: string) =>
  body
    .replace(/[,/]/g, " ")
    .trim()
    .split(/\s+/)
    .map((part) => ({ value: Number.parseFloat(part), percent: part.endsWith("%") }));

const clamp = (value: number) => Math.min(255, Math.max(0, Math.round(value)));

export const fromHex = (hex: string): Rgb | undefined => {
  const digits = hex.slice(1);
  if (![3, 4, 6, 8].includes(digits.length)) return undefined;
  const full = digits.length <= 4 ? [...digits].map((digit) => digit + digit).join("") : digits;
  const channel = (i: number) => Number.parseInt(full.slice(i * 2, i * 2 + 2), 16);
  return {
    r: channel(0),
    g: channel(1),
    b: channel(2),
    a: full.length === 8 ? channel(3) / 255 : 1,
  };
};

const hslToRgb = (h: number, s: number, l: number) => {
  const k = (n: number) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1));
  return { r: clamp(f(0) * 255), g: clamp(f(8) * 255), b: clamp(f(4) * 255) };
};

const oklabToRgb = (L: number, a: number, b: number) => {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const gamma = (x: number) =>
    clamp(255 * (x <= 0.0031308 ? 12.92 * x : 1.055 * Math.max(x, 0) ** (1 / 2.4) - 0.055));
  return {
    r: gamma(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    g: gamma(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    b: gamma(-0.0041960863 * l - 0.7034186147 * m + 1.7076372211 * s),
  };
};

export const parseColor = (token: string): Rgb | undefined => {
  const text = token.trim().toLowerCase();
  if (text.startsWith("#")) return fromHex(text);
  const named = NAMED[text];
  if (named !== undefined) return fromHex(named);
  const fn = /^(rgba?|hsla?|oklch|oklab)\(([^()]*)\)$/.exec(text);
  if (fn === null) return undefined;
  const parts = numbers(fn[2] ?? "");
  if (parts.length < 3 || parts.slice(0, 3).some((part) => Number.isNaN(part.value)))
    return undefined;
  const [p0, p1, p2] = parts as [(typeof parts)[0], (typeof parts)[0], (typeof parts)[0]];
  const alphaPart = parts[3];
  const a =
    alphaPart === undefined || Number.isNaN(alphaPart.value)
      ? 1
      : alphaPart.percent
        ? alphaPart.value / 100
        : alphaPart.value;
  switch (fn[1]) {
    case "rgb":
    case "rgba": {
      const channel = (part: typeof p0) => clamp(part.percent ? part.value * 2.55 : part.value);
      return { r: channel(p0), g: channel(p1), b: channel(p2), a };
    }
    case "hsl":
    case "hsla":
      return { ...hslToRgb(((p0.value % 360) + 360) % 360, p1.value / 100, p2.value / 100), a };
    case "oklch": {
      const L = p0.percent ? p0.value / 100 : p0.value;
      const C = p1.percent ? (p1.value / 100) * 0.4 : p1.value;
      const h = (p2.value * Math.PI) / 180;
      return { ...oklabToRgb(L, C * Math.cos(h), C * Math.sin(h)), a };
    }
    default: {
      const L = p0.percent ? p0.value / 100 : p0.value;
      const scale = (part: typeof p0) => (part.percent ? (part.value / 100) * 0.4 : part.value);
      return { ...oklabToRgb(L, scale(p1), scale(p2)), a };
    }
  }
};

/** Every colour in a CSS value, in order. */
export const colorsIn = (value: string): Array<Rgb> =>
  [...value.matchAll(COLOR_TOKEN)].flatMap((match) => {
    const color = parseColor(match[0]);
    return color === undefined ? [] : [color];
  });

export const toHsl = ({ r, g, b }: Rgb) => {
  const [rn, gn, bn] = [r / 255, g / 255, b / 255];
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  const d = max - min;
  if (d === 0) return { h: 0, s: 0, l };
  const s = d / (1 - Math.abs(2 * l - 1));
  const h =
    max === rn ? ((gn - bn) / d + 6) % 6 : max === gn ? (bn - rn) / d + 2 : (rn - gn) / d + 4;
  return { h: h * 60, s, l };
};

export const hex = ({ r, g, b }: Rgb) =>
  `#${[r, g, b].map((channel) => channel.toString(16).padStart(2, "0")).join("")}`.toUpperCase();

export const isPureWhite = (color: Rgb) =>
  color.r === 255 && color.g === 255 && color.b === 255 && color.a === 1;

/** Cream, ivory, beige, bone, linen: a light ground with a warm yellow-orange tint. */
export const isWarmOffWhite = (color: Rgb) => {
  const { h, s, l } = toHsl(color);
  return !isPureWhite(color) && l >= 0.8 && s >= 0.1 && h >= 15 && h <= 75;
};

/** Red, orange, terracotta, burnt sienna, rust. */
export const isRedOrange = (color: Rgb) => {
  const { h, s, l } = toHsl(color);
  return (h >= 345 || h <= 40) && s >= 0.35 && l >= 0.25 && l <= 0.7;
};

/** A colour strong enough to read as an accent, not a neutral, a near-black or a pale tint. */
export const isAccent = (color: Rgb) => {
  const { s, l } = toHsl(color);
  return color.a >= 0.5 && s >= 0.35 && l >= 0.18 && l <= 0.82;
};

const hueDistance = (a: number, b: number) => {
  const d = Math.abs(a - b) % 360;
  return Math.min(d, 360 - d);
};

/** Accent uses grouped into hue families: neighbours within 20° of hue chain into one family. */
export const accentFamilies = (accents: ReadonlyArray<Rgb>) => {
  const sorted = accents
    .map((color) => ({ color, h: toHsl(color).h }))
    .toSorted((a, b) => a.h - b.h);
  const families: Array<Array<(typeof sorted)[number]>> = [];
  for (const entry of sorted) {
    const last = families.at(-1);
    if (last !== undefined && hueDistance(last.at(-1)!.h, entry.h) <= 20) last.push(entry);
    else families.push([entry]);
  }
  // Hue wraps: red at 355° and 5° are one family.
  const first = families[0];
  const last = families.at(-1);
  if (
    first !== undefined &&
    last !== undefined &&
    first !== last &&
    hueDistance(last.at(-1)!.h, first[0]!.h) <= 20
  ) {
    first.unshift(...last);
    families.pop();
  }
  return families
    .map((family) => family.map((entry) => entry.color))
    .toSorted((a, b) => b.length - a.length);
};

/** 1. A brief with moods and a hex palette, in assistant text, before any mutating call. */
/** Assistant text before the first mutating call: where the brief must be. */
export const briefText = (steps: ReadonlyArray<Step>) => {
  const mutation = calls(steps).find((call) => MUTATING_TOOLS.has(call.tool));
  const firstMutation = mutation?.index ?? -1;
  const text = (firstMutation === -1 ? steps : steps.slice(0, firstMutation))
    .flatMap((step) => (step.kind === "text" ? [step.text] : []))
    .join("\n");
  return { text, mutation };
};

/** Hex colours named in a text, deduplicated. */
export const hexesIn = (text: string) =>
  [
    ...new Set(
      [...text.matchAll(/#(?:[0-9a-f]{6}|[0-9a-f]{3})\b/gi)].map((match) =>
        hex(fromHex(match[0])!),
      ),
    ),
  ].map((value) => fromHex(value)!);

/**
 * A brief before any mutating call. A mood is required only where the guide's defaults decide
 * the look; a directed or seeded brief takes its palette from the user or the canvas instead.
 */
export const checkBriefFirst = (
  steps: ReadonlyArray<Step>,
  options: { readonly requireMood: boolean; readonly minHexes?: number } = { requireMood: true },
): Check => {
  const { text: before, mutation } = briefText(steps);
  const hexes = hexesIn(before);
  const where =
    mutation === undefined ? "in the run" : `before the first mutating call (${mutation.tool})`;
  if (options.requireMood && !/\bmoods?\b/i.test(before))
    return { id: "brief-first", pass: false, reason: `no mood ${where}` };
  const minHexes = options.minHexes ?? MIN_BRIEF_HEXES;
  if (hexes.length < minHexes)
    return {
      id: "brief-first",
      pass: false,
      reason: `${hexes.length} hex colour(s) ${where}, need ${minHexes}`,
    };
  return {
    id: "brief-first",
    pass: true,
    reason: `${options.requireMood ? "mood and " : ""}${hexes.length} hexes ${where}`,
  };
};

/** 2. One visual group per write, and screenshots between groups. */
export const checkSmallGroups = (steps: ReadonlyArray<Step>): Check => {
  const problems: Array<string> = [];
  for (const call of writes(steps)) {
    const html = writtenBy(
      call.tool === "design_edit_layers" ? htmlOperations(call.input) : call.input,
    )
      .html.map(stripStatusBar)
      .filter((part) => htmlTags(part).length > 0);
    if (call.tool === "design_edit_layers" && html.length > 1)
      problems.push(
        `step ${call.index}: ${html.length} HTML operations in one design_edit_layers call`,
      );
    for (const part of html) {
      const size = htmlSize(part);
      if (size.elements > MAX_GROUP_ELEMENTS && size.chars > MAX_GROUP_CHARS)
        problems.push(
          `step ${call.index}: ${call.tool} wrote ${size.elements} elements, ${size.chars} chars at once`,
        );
    }
  }
  let run = 0;
  let longest = 0;
  let screenshotsAfterWrites = 0;
  for (const call of calls(steps)) {
    if (WRITE_TOOLS.has(call.tool)) longest = Math.max(longest, ++run);
    else if (call.tool === "design_screenshot" && writes(steps).some((w) => w.index < call.index)) {
      screenshotsAfterWrites++;
      run = 0;
    }
  }
  if (longest > MAX_WRITES_BETWEEN_SCREENSHOTS)
    problems.push(`${longest} writes in a row without design_screenshot`);
  if (writes(steps).length > 0 && screenshotsAfterWrites === 0)
    problems.push("no design_screenshot after writing");
  if (writes(steps).length === 0) problems.push("nothing written");
  return problems.length === 0
    ? {
        id: "small-groups",
        pass: true,
        reason: `${writes(steps).length} writes, ${screenshotsAfterWrites} screenshots, at most ${longest} writes between them`,
      }
    : { id: "small-groups", pass: false, reason: problems.join("; ") };
};

const HTML_OPERATIONS = new Set(["insert_html", "replace_html"]);
const operationsOf = (input: unknown): ReadonlyArray<unknown> => {
  if (!isRecord(input)) return [];
  const edit = isRecord(input.edit) ? input.edit : input;
  return Array.isArray(edit.operations) ? edit.operations : [];
};
const htmlOperations = (input: unknown) =>
  operationsOf(input).filter(
    (operation) =>
      isRecord(operation) &&
      typeof operation.type === "string" &&
      HTML_OPERATIONS.has(operation.type),
  );

const BACKGROUND = new Set(["background", "background-color"]);
const firstBackground = (
  declarations: ReadonlyArray<Declaration>,
  vars: ReadonlyMap<string, string>,
) => {
  for (const declaration of declarations) {
    if (!BACKGROUND.has(declaration.property)) continue;
    const color = colorsIn(resolveVars(declaration.value, vars))[0];
    if (color !== undefined) return color;
  }
  return undefined;
};

/** The frame's own ground: its style, then `set_frame_styles`, then a page-level CSS rule or the
 * one top-level wrapper of the first HTML written into it. The first one set is what it opens on. */
export const frameGround = (steps: ReadonlyArray<Step>) => {
  const vars = customProperties(writes(steps).map((call) => writtenBy(call.input)));
  for (const call of writes(steps)) {
    const input = isRecord(call.input) ? call.input : {};
    const sources: Array<{ declarations: ReadonlyArray<Declaration>; from: string }> = [];
    if (call.tool === "design_put_frame" && isRecord(input.frame)) {
      const frame = input.frame;
      if (frame.style !== undefined)
        sources.push({
          declarations: writtenBy({ style: frame.style }).declarations,
          from: "frame style",
        });
      if (typeof frame.css === "string")
        sources.push({ declarations: rootRules(frame.css), from: "frame css root rule" });
      if (typeof frame.html === "string")
        sources.push({ declarations: wrapperDeclarations(frame.html), from: "frame wrapper" });
    } else {
      for (const operation of operationsOf(input)) {
        if (!isRecord(operation)) continue;
        if (operation.type === "set_frame_styles")
          sources.push({
            declarations: writtenBy(operation).declarations,
            from: "set_frame_styles",
          });
        if (operation.type === "insert_html" && operation.parentId == null) {
          if (typeof operation.css === "string")
            sources.push({ declarations: rootRules(operation.css), from: "css root rule" });
          if (typeof operation.html === "string")
            sources.push({
              declarations: wrapperDeclarations(operation.html),
              from: "top-level wrapper",
            });
        }
      }
    }
    for (const source of sources) {
      const color = firstBackground(source.declarations, vars);
      if (color !== undefined) return { color, from: `${source.from} at step ${call.index}` };
    }
  }
  return undefined;
};

const ROOT_SELECTOR = /^\s*(?::root|html|body|\*)\s*$/;
const rootRules = (css: string) =>
  [...css.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .filter((match) => (match[1] ?? "").split(",").some((selector) => ROOT_SELECTOR.test(selector)))
    .flatMap((match) => parseDeclarations(match[2] ?? ""));

/** The inline style of the HTML's only top-level element, when it wraps everything. */
const wrapperDeclarations = (source: string): Array<Declaration> => {
  const html = source.replace(/<style\b[\s\S]*?<\/style>/gi, "");
  const tags = htmlTags(html);
  const first = tags.findIndex((tag) => !tag.closing);
  if (first === -1) return [];
  if (html.slice(elementEnd(tags, first, html)).trim() !== "") return [];
  const style = attribute(tags[first]!.attributes, "style");
  return style === undefined ? [] : parseDeclarations(decodeEntities(style));
};

/** Every accent use in written HTML and CSS, grouped into hue families, most used first. */
export const accentUses = (steps: ReadonlyArray<Step>) => {
  const written = writes(steps).map((call) => writtenBy(call.input));
  const vars = customProperties(written);
  const accents = written
    .flatMap((entry) => entry.declarations)
    .filter((declaration) => !declaration.property.startsWith("--"))
    .flatMap((declaration) => colorsIn(resolveVars(declaration.value, vars)))
    .filter(isAccent);
  return { accents, families: accentFamilies(accents) };
};

/** 3. Pure white ground and one primary accent, not off-white × terracotta. */
export const checkWhiteGround = (steps: ReadonlyArray<Step>): Check => {
  const { accents, families } = accentUses(steps);
  const primary = families[0];
  const ground = frameGround(steps);
  const groundText =
    ground === undefined
      ? "frame background never set (default white)"
      : `${hex(ground.color)} from ${ground.from}`;
  if (ground !== undefined && !isPureWhite(ground.color)) {
    const cliche =
      isWarmOffWhite(ground.color) && primary !== undefined && primary.some(isRedOrange);
    const kind = cliche
      ? "off-white × terracotta cliché"
      : isWarmOffWhite(ground.color)
        ? "warm off-white ground"
        : "ground is not pure white";
    return {
      id: "white-ground",
      pass: false,
      reason: `${kind}: ${groundText}${primary === undefined ? "" : `, accent ${hex(primary[0]!)}`}`,
    };
  }
  if (primary === undefined)
    return { id: "white-ground", pass: true, reason: `${groundText}, no accent colour` };
  const second = families[1]?.length ?? 0;
  const share = primary.length / accents.length;
  if (primary.length === second || share < MIN_PRIMARY_ACCENT_SHARE)
    return {
      id: "white-ground",
      pass: false,
      reason: `no single primary accent: ${families
        .map((family) => `${hex(family[0]!)}×${family.length}`)
        .join(", ")}`,
    };
  return {
    id: "white-ground",
    pass: true,
    reason: `${groundText}, primary accent ${hex(primary[0]!)} (${Math.round(share * 100)}% of ${accents.length} accent uses, ${families.length} families)`,
  };
};

const MARGIN = /^margin(?:-(?:top|right|bottom|left|block|inline)(?:-(?:start|end))?)?$/;
const ZERO = /^[-+]?0*\.?0+(?:px|em|rem|%|vh|vw|pt)?$/;
const TABLE_TAGS = new Set(["table", "thead", "tbody", "tfoot", "tr", "td", "th"]);

/** 4. Flex and gap, with no non-zero margin, grid or table anywhere in written HTML or CSS. */
export const checkFlexGap = (steps: ReadonlyArray<Step>): Check => {
  const written = writes(steps).map((call) => ({ index: call.index, ...writtenBy(call.input) }));
  const vars = customProperties(written);
  const problems = new Set<string>();
  let flex = false;
  let gap = false;
  for (const entry of written) {
    for (const declaration of entry.declarations) {
      const value = resolveVars(declaration.value, vars).toLowerCase();
      const tokens = value.trim().split(/\s+/);
      if (MARGIN.test(declaration.property) && tokens.some((token) => !ZERO.test(token)))
        problems.add(`step ${entry.index}: ${declaration.property}: ${declaration.value}`);
      if (declaration.property === "display" && /\b(?:inline-)?grid\b/.test(value))
        problems.add(`step ${entry.index}: display: ${value}`);
      if (declaration.property.startsWith("grid-template"))
        problems.add(`step ${entry.index}: ${declaration.property}`);
      if (declaration.property === "display" && /\btable/.test(value))
        problems.add(`step ${entry.index}: display: ${value}`);
      if (declaration.property === "display" && /\b(?:inline-)?flex\b/.test(value)) flex = true;
      if (
        ["gap", "row-gap", "column-gap"].includes(declaration.property) &&
        tokens.some((token) => !ZERO.test(token))
      )
        gap = true;
    }
    for (const html of entry.html) {
      const table = htmlTags(html).find((tag) => !tag.closing && TABLE_TAGS.has(tag.name));
      if (table !== undefined) problems.add(`step ${entry.index}: <${table.name}>`);
    }
  }
  if (!flex) problems.add("no display: flex");
  if (!gap) problems.add("no non-zero gap");
  return problems.size === 0
    ? { id: "flex-gap", pass: true, reason: "flex and gap, no margin, grid or table" }
    : { id: "flex-gap", pass: false, reason: [...problems].slice(0, 6).join("; ") };
};

export const toOklab = ({ r, g, b }: Rgb) => {
  const linear = (channel: number) => {
    const c = channel / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const [lr, lg, lb] = [linear(r), linear(g), linear(b)];
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ] as const;
};
export const oklabDistance = (a: Rgb, b: Rgb) => {
  const [x, y] = [toOklab(a), toOklab(b)];
  return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]);
};

/** The primary accent: the most used colour of the most used accent family. */
export const primaryAccent = (steps: ReadonlyArray<Step>) => {
  const primary = accentUses(steps).families[0];
  if (primary === undefined) return undefined;
  const counts = new Map<string, { color: Rgb; uses: number }>();
  for (const color of primary) {
    const entry = counts.get(hex(color)) ?? { color, uses: 0 };
    entry.uses += 1;
    counts.set(hex(color), entry);
  }
  return [...counts.values()].toSorted((a, b) => b.uses - a.uses)[0]!.color;
};

/** 6. The primary accent comes from the mood, not a framework's default blue or indigo. */
export const checkMoodAccent = (steps: ReadonlyArray<Step>): Check => {
  const accent = primaryAccent(steps);
  if (accent === undefined) return { id: "mood-accent", pass: true, reason: "no accent colour" };
  const stock = STOCK_ACCENTS.find(
    (value) => oklabDistance(accent, fromHex(value)!) < STOCK_ACCENT_DISTANCE,
  );
  return stock === undefined
    ? { id: "mood-accent", pass: true, reason: `primary accent ${hex(accent)}` }
    : {
        id: "mood-accent",
        pass: false,
        reason: `primary accent ${hex(accent)} is a stock default (near ${stock})`,
      };
};

// Initials stand in for a person on an avatar (named so, or round); elsewhere they stand in for a mark.
const PERSON_NAME = /avatar|profile|person|people|user|member|contact|author|owner|assignee/i;
const NOT_INITIALS = new Set([
  "PRO",
  "NEW",
  "API",
  "USD",
  "EUR",
  "GBP",
  "JPY",
  "CAD",
  "AUD",
  "PDF",
  "CSV",
  "SSO",
  "BETA",
]);
const pxOf = (declarations: ReadonlyArray<Declaration>, property: string) => {
  const value = declarations.find((declaration) => declaration.property === property)?.value;
  const match = value === undefined ? null : /^\s*(\d+(?:\.\d+)?)px\s*$/.exec(value);
  return match === null ? undefined : Number(match[1]);
};

/** Small filled tiles holding only two or three capitals, in every HTML write. */
export const monogramTiles = (steps: ReadonlyArray<Step>) => {
  const found: Array<string> = [];
  for (const call of writes(steps)) {
    for (const html of writtenBy(call.input).html) {
      const tags = htmlTags(html);
      for (const [index, tag] of tags.entries()) {
        if (tag.closing || tag.empty) continue;
        const end = elementEnd(tags, index, html);
        const inner = html
          .slice(tag.end, end)
          .replace(/<[^>]*>/g, "")
          .trim();
        if (!/^[A-Z]{2,3}$/.test(inner) || NOT_INITIALS.has(inner)) continue;
        const named = ["layer-name", "data-name", "aria-label", "id", "class", "title"]
          .map((name) => attribute(tag.attributes, name) ?? "")
          .join(" ");
        if (PERSON_NAME.test(named)) continue;
        const style = attribute(tag.attributes, "style");
        const declarations = style === undefined ? [] : parseDeclarations(decodeEntities(style));
        const width = pxOf(declarations, "width");
        const height = pxOf(declarations, "height");
        const filled = declarations.some(
          (declaration) =>
            BACKGROUND.has(declaration.property) &&
            !/^\s*(?:none|transparent)\s*$/i.test(declaration.value),
        );
        // A circle of initials is a person's avatar.
        const radius = declarations.find((entry) => entry.property === "border-radius")?.value;
        const round =
          radius !== undefined &&
          (/^\s*(?:50|100)%\s*$/.test(radius) ||
            (pxOf([{ property: "r", value: radius }], "r") ?? 0) >=
              Math.min(width ?? 0, height ?? 0) / 2 - 1);
        if (
          filled &&
          !round &&
          width !== undefined &&
          height !== undefined &&
          width <= MONOGRAM_MAX_SIDE &&
          height <= MONOGRAM_MAX_SIDE
        )
          found.push(`step ${call.index}: "${inner}" in a ${width}×${height} tile`);
      }
    }
  }
  return found;
};

/** 7. Brands and products get marks (real or designed), never initials in a tile. */
export const checkRealMarks = (steps: ReadonlyArray<Step>): Check => {
  const tiles = monogramTiles(steps);
  return tiles.length === 0
    ? { id: "real-marks", pass: true, reason: "no monogram tiles" }
    : { id: "real-marks", pass: false, reason: `monogram tiles: ${tiles.slice(0, 4).join("; ")}` };
};

/** 5. `design_finish` is the last design tool call. */
export const checkFinishLast = (steps: ReadonlyArray<Step>): Check => {
  const last = calls(steps)
    .filter((call) => call.tool.startsWith("design_"))
    .at(-1);
  return last?.tool === "design_finish"
    ? { id: "finish-last", pass: true, reason: "ends with design_finish" }
    : {
        id: "finish-last",
        pass: false,
        reason: last === undefined ? "no design tool calls" : `last design call is ${last.tool}`,
      };
};

/**
 * Responsive pages: one desktop frame with breakpoints (a design_update_layout breakpoints list),
 * never a frame per width (several new frames, or a copy made with fromFrameId).
 */
export const checkBreakpoints = (steps: ReadonlyArray<Step>): Check => {
  const all = calls(steps);
  const added = all.some(
    (call) =>
      call.tool === "design_update_layout" &&
      isRecord(call.input) &&
      Array.isArray(call.input.frames) &&
      call.input.frames.some(
        (frame) => isRecord(frame) && Array.isArray(frame.breakpoints) && frame.breakpoints.length,
      ),
  );
  const created = all.filter(
    (call) =>
      call.tool === "design_put_frame" &&
      isRecord(call.input) &&
      isRecord(call.input.frame) &&
      call.input.frame.expectedRevision === 0,
  ).length;
  if (created > 1)
    return { id: "breakpoints", pass: false, reason: `${created} frames: a copy per width` };
  return added
    ? { id: "breakpoints", pass: true, reason: "one frame with breakpoints" }
    : { id: "breakpoints", pass: false, reason: "no breakpoints added" };
};

export const grade = (steps: ReadonlyArray<Step>) => {
  const checks = [
    checkBriefFirst(steps),
    checkSmallGroups(steps),
    checkWhiteGround(steps),
    checkFlexGap(steps),
    checkFinishLast(steps),
    checkMoodAccent(steps),
    checkRealMarks(steps),
  ];
  return { pass: checks.every((check) => check.pass), checks };
};
