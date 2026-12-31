import {
  CANVAS_DEFAULT_TOKEN_MODES,
  type CanvasPage,
  type CanvasToken,
  type CanvasTokenKind,
  type CanvasTokenMode,
  type CanvasWork,
} from "@t3tools/contracts/matterDesign/canvasLibrary";
import type { DesignFrame } from "@t3tools/contracts/matterDesign/designCanvas";

type Tokens = readonly CanvasToken[] | undefined;
/** A mode ID; undefined is the default mode. */
type Mode = string | undefined;
type TokenWork = Pick<CanvasWork, "tokens" | "tokenModes" | "tokenTheme" | "tokenLibraries">;

/** The work's modes, default first. */
export const designTokenModes = (
  work: Pick<CanvasWork, "tokenModes">,
): readonly CanvasTokenMode[] => work.tokenModes ?? CANVAS_DEFAULT_TOKEN_MODES;

export const designTokenValue = (token: CanvasToken, mode: Mode): string =>
  (mode === undefined ? undefined : token.modes?.[mode]) ?? token.value;

/**
 * Every token a work renders with: its libraries' in link order, then its own, so its own
 * token wins over a library's of the same name (and keeps that library token's place).
 */
export function designWorkTokens(
  work: Pick<CanvasWork, "tokens" | "tokenLibraries">,
): CanvasToken[] {
  if (!work.tokenLibraries?.length) return [...(work.tokens ?? [])];
  const byName = new Map<string, CanvasToken>();
  for (const library of work.tokenLibraries)
    for (const token of library.tokens) byName.set(token.name, token);
  for (const token of work.tokens ?? []) byName.set(token.name, token);
  return [...byName.values()];
}

/** The mode a frame renders in: its own, else its page's, else the work's. */
export function designFrameTokenMode(
  work: Pick<CanvasWork, "tokenTheme">,
  page: Pick<CanvasPage, "tokenMode"> | undefined,
  frame: Pick<DesignFrame, "tokenMode"> | undefined,
): Mode {
  return frame?.tokenMode ?? page?.tokenMode ?? work.tokenTheme;
}

/** The declarations a frame root gets for the tokens in a mode: `--a:1;--b:2`. */
export function designTokenDeclarations(tokens: Tokens, mode: Mode): string {
  return (tokens ?? []).map((token) => `${token.name}:${designTokenValue(token, mode)}`).join(";");
}

/**
 * Root declarations per frame for one page: what a renderer that sees one frame at a time
 * declares first on that frame's root.
 */
export function designPageTokenDeclarations(
  work: TokenWork,
  page: Pick<CanvasPage, "tokenMode"> | undefined,
): (frame: Pick<DesignFrame, "tokenMode">) => string {
  const tokens = designWorkTokens(work);
  const byMode = new Map<string, string>();
  return (frame) => {
    const mode = designFrameTokenMode(work, page, frame) ?? "";
    let declarations = byMode.get(mode);
    if (declarations === undefined)
      byMode.set(mode, (declarations = designTokenDeclarations(tokens, mode || undefined)));
    return declarations;
  };
}

/** Root declarations for any frame of the work, found by ID on its page. */
export function designWorkTokenDeclarations(
  work: TokenWork & Pick<CanvasWork, "pages">,
): (frame: { readonly id?: string; readonly tokenMode?: string | undefined }) => string {
  const pages = new Map(work.pages.map((page) => [page, designPageTokenDeclarations(work, page)]));
  return (frame) => {
    const page =
      frame.id === undefined
        ? undefined
        : work.pages.find((item) => item.frames.some((other) => other.id === frame.id));
    return (page ? pages.get(page)! : designPageTokenDeclarations(work, undefined))(frame);
  };
}

/** A frame as it renders: the tokens first, so the frame's own custom properties win. */
export function withDesignTokenStyle<F extends { readonly style?: string | undefined }>(
  frame: F,
  declarations: string,
): F {
  if (!declarations) return frame;
  return { ...frame, style: frame.style ? `${declarations};${frame.style}` : declarations };
}

/** Every frame of the work with its tokens declared in its mode, for renders that only see frames. */
export function designWorkWithTokens<W extends TokenWork & Pick<CanvasWork, "pages">>(work: W): W {
  if (designWorkTokens(work).length === 0) return work;
  return {
    ...work,
    pages: work.pages.map((page) => {
      const declarations = designPageTokenDeclarations(work, page);
      return {
        ...page,
        frames: page.frames.map((frame) => withDesignTokenStyle(frame, declarations(frame))),
      };
    }),
  };
}

type VariableCall = { start: number; end: number; name: string; fallback: string | null };

/** Each top-level `var(--name[, fallback])` in a value, with its span. */
function variableCalls(value: string): VariableCall[] {
  const calls: VariableCall[] = [];
  const pattern = /var\(\s*(--[a-zA-Z_][a-zA-Z0-9_-]*)\s*/g;
  for (let match = pattern.exec(value); match; match = pattern.exec(value)) {
    let depth = 1;
    let index = match.index + match[0].length;
    let comma = -1;
    for (; index < value.length && depth > 0; index++) {
      const char = value[index];
      if (char === "(") depth++;
      else if (char === ")") depth--;
      else if (char === "," && depth === 1 && comma < 0) comma = index;
    }
    if (depth !== 0) break;
    calls.push({
      start: match.index,
      end: index,
      name: match[1]!,
      fallback: comma < 0 ? null : value.slice(comma + 1, index - 1).trim(),
    });
    pattern.lastIndex = index;
  }
  return calls;
}

/** Custom property names a value reads with `var()`, fallbacks included. */
export function designVariableReferences(value: string): string[] {
  const names = new Set<string>();
  const visit = (text: string) => {
    for (const call of variableCalls(text)) {
      names.add(call.name);
      if (call.fallback) visit(call.fallback);
    }
  };
  visit(value);
  return [...names];
}

/** Replaces `var(--name)` with the variable's value; unknown names keep their fallback. */
export function substituteDesignVariables(
  value: string,
  lookup: (name: string) => string | undefined,
  depth = 0,
): string {
  if (depth > 16) return value;
  let result = "";
  let last = 0;
  for (const call of variableCalls(value)) {
    const own = lookup(call.name);
    const replacement =
      own !== undefined
        ? substituteDesignVariables(own, lookup, depth + 1)
        : call.fallback !== null
          ? substituteDesignVariables(call.fallback, lookup, depth + 1)
          : value.slice(call.start, call.end);
    result += value.slice(last, call.start) + replacement;
    last = call.end;
  }
  return result + value.slice(last);
}

/** Every value a token has: its default and each mode's. */
export const designTokenValues = (token: CanvasToken): string[] => [
  token.value,
  ...Object.values(token.modes ?? {}),
];

/** A token's value with its aliases followed, in a mode; null when it is not a token. */
export function resolveDesignToken(tokens: Tokens, name: string, mode: Mode): string | null {
  const byName = new Map((tokens ?? []).map((token) => [token.name, token]));
  const token = byName.get(name);
  if (!token) return null;
  return substituteDesignVariables(designTokenValue(token, mode), (other) => {
    const target = byName.get(other);
    return target ? designTokenValue(target, mode) : undefined;
  });
}

/** Names that alias each other in a loop, so they never resolve; empty when there is none. */
export function designTokenCycles(tokens: Tokens): string[] {
  const byName = new Map((tokens ?? []).map((token) => [token.name, token]));
  const state = new Map<string, "visiting" | "done">();
  const looped = new Set<string>();
  const visit = (name: string, path: string[]) => {
    const token = byName.get(name);
    if (!token) return;
    if (state.get(name) === "visiting") {
      for (const item of path.slice(path.indexOf(name))) looped.add(item);
      return;
    }
    if (state.get(name) === "done") return;
    state.set(name, "visiting");
    const references = new Set(designTokenValues(token).flatMap(designVariableReferences));
    for (const next of references) visit(next, [...path, name]);
    state.set(name, "done");
  };
  for (const name of byName.keys()) visit(name, []);
  return [...looped];
}

const COLOR_FUNCTION = /^(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color|color-mix|light-dark)\(/i;
const HEX = /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;

/** What a token is for, from its name first and its value second. */
export function inferDesignTokenKind(name: string, value: string): CanvasTokenKind {
  const key = name.replace(/^--/, "").toLowerCase();
  const text = value.trim();
  if (/(?:^|-)shadow(?:-|$)/.test(key)) return "shadow";
  if (/(?:^|-)(?:radius|rounded)(?:-|$)/.test(key)) return "radius";
  if (/^(?:font-size|text)-/.test(key) && !/--|line-height|letter-spacing|weight/.test(key))
    return "font-size";
  if (/^(?:font|font-family|family)(?:-|$)/.test(key) && !/size|weight|leading|tracking/.test(key))
    return /^[\d.]/.test(text) ? "other" : "font-family";
  if (/^(?:spacing|space|gap|gutter)(?:-|$)/.test(key)) return "spacing";
  if (HEX.test(text) || COLOR_FUNCTION.test(text) || /^color-/.test(key)) return "color";
  if (
    /(?:^|-)(?:colou?r|background|foreground|bg|fg|surface|border|ring|accent|primary|secondary|muted|destructive|success|warning|danger|info|brand|ink|paper)(?:-|$)/.test(
      key,
    ) &&
    !/^[\d.]+(?:px|rem|em|%)?$/.test(text)
  )
    return "color";
  return "other";
}

const NAMED_COLORS: Readonly<Record<string, string>> = {
  black: "#000000ff",
  white: "#ffffffff",
  red: "#ff0000ff",
  green: "#008000ff",
  blue: "#0000ffff",
  yellow: "#ffff00ff",
  orange: "#ffa500ff",
  purple: "#800080ff",
  gray: "#808080ff",
  grey: "#808080ff",
  silver: "#c0c0c0ff",
  maroon: "#800000ff",
  navy: "#000080ff",
  teal: "#008080ff",
  olive: "#808000ff",
  lime: "#00ff00ff",
  aqua: "#00ffffff",
  cyan: "#00ffffff",
  fuchsia: "#ff00ffff",
  magenta: "#ff00ffff",
  pink: "#ffc0cbff",
  brown: "#a52a2aff",
  transparent: "#00000000",
};

const channel = (value: number) =>
  Math.round(Math.min(255, Math.max(0, value)))
    .toString(16)
    .padStart(2, "0");

function number(part: string, percentOf: number): number | null {
  const match = /^(-?\d*\.?\d+)(%?)$/.exec(part.trim());
  if (!match) return null;
  return match[2] ? (Number(match[1]) / 100) * percentOf : Number(match[1]);
}

function hueToRgb(h: number, s: number, l: number): [number, number, number] {
  const k = (n: number) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return [f(0) * 255, f(8) * 255, f(4) * 255];
}

/**
 * A colour as `#rrggbbaa`, so equal colours written differently compare equal: hex, rgb(),
 * hsl() and the basic named colours. Other notations return null.
 */
export function designColorKey(text: string): string | null {
  const value = text.trim().toLowerCase();
  if (NAMED_COLORS[value]) return NAMED_COLORS[value];
  if (HEX.test(value)) {
    const hex = value.slice(1);
    const full =
      hex.length <= 4
        ? hex
            .split("")
            .map((char) => char + char)
            .join("")
        : hex;
    return `#${full}${full.length === 6 ? "ff" : ""}`;
  }
  const fn = /^(rgba?|hsla?)\(([^()]*)\)$/.exec(value);
  if (!fn) return null;
  const parts = fn[2]!
    .replace(/\s*\/\s*/, " / ")
    .split(/\s*,\s*|\s+/)
    .filter((part) => part && part !== "/");
  if (parts.length < 3 || parts.length > 4) return null;
  const alpha = parts[3] === undefined ? 1 : number(parts[3], 1);
  if (alpha === null) return null;
  let rgb: [number, number, number];
  if (fn[1]!.startsWith("rgb")) {
    const values = parts.slice(0, 3).map((part) => number(part, 255));
    if (values.some((item) => item === null)) return null;
    rgb = values as [number, number, number];
  } else {
    const hue = number(parts[0]!.replace(/deg$/, ""), 360);
    const saturation = number(parts[1]!, 1);
    const lightness = number(parts[2]!, 1);
    if (hue === null || saturation === null || lightness === null) return null;
    rgb = hueToRgb(((hue % 360) + 360) % 360, saturation, lightness);
  }
  return `#${rgb.map(channel).join("")}${channel(alpha * 255)}`;
}

/** The colours written in a value (`1px solid #fff`), as `designColorKey` keys. */
export function designColorKeysIn(value: string): string[] {
  const keys: string[] = [];
  const pattern = /#[0-9a-f]{3,8}\b|(?:rgba?|hsla?)\([^()]*\)|\b[a-z]+\b/gi;
  // Variable names (`var(--red)`) are not colours.
  for (const match of value.replace(/var\([^()]*\)/g, " ").matchAll(pattern)) {
    const key = designColorKey(match[0]);
    if (key) keys.push(key);
  }
  return keys;
}

const TAILWIND_NAMESPACES: Partial<Record<CanvasTokenKind, string>> = {
  color: "color",
  "font-family": "font",
  "font-size": "text",
  spacing: "spacing",
  radius: "radius",
  shadow: "shadow",
};

const block = (selector: string, lines: readonly string[]) =>
  lines.length > 0 ? [`${selector} {`, ...lines.map((line) => `  ${line}`), "}"] : [];

const modeSelector = (mode: string) => `[data-mode="${mode}"]`;

/** One block per mode after the default: the tokens whose value differs there. */
function modeBlocks(
  list: readonly CanvasToken[],
  modes: readonly CanvasTokenMode[],
  include: (token: CanvasToken) => boolean = () => true,
) {
  return modes.slice(1).flatMap((mode) =>
    block(
      modeSelector(mode.id),
      list.flatMap((token) => {
        const value = token.modes?.[mode.id];
        return value === undefined || !include(token) ? [] : [`${token.name}: ${value};`];
      }),
    ),
  );
}

/**
 * Tokens as plain CSS: default values on `:root` (and the default mode's `[data-mode]`, so a
 * nested section can switch back), each other mode's on its `[data-mode="id"]`.
 */
export function designTokensCss(
  tokens: Tokens,
  modes: readonly CanvasTokenMode[] = CANVAS_DEFAULT_TOKEN_MODES,
): string {
  const list = tokens ?? [];
  return [
    ...block(
      `:root, ${modeSelector(modes[0]!.id)}`,
      list.map((token) => `${token.name}: ${token.value};`),
    ),
    ...modeBlocks(list, modes),
  ].join("\n");
}

/**
 * Tokens as a Tailwind v4 stylesheet: tokens already named in a theme namespace
 * (`--color-brand`) go in `@theme`, others stay on `:root` and are mapped into the namespace
 * of their kind with `@theme inline`, so mode values keep switching. Each other mode gets a
 * `[data-mode]` block and a variant of its name (`dark:`).
 */
export function designTokensTailwindTheme(
  tokens: Tokens,
  modes: readonly CanvasTokenMode[] = CANVAS_DEFAULT_TOKEN_MODES,
): string {
  const list = tokens ?? [];
  const namespaced = (token: CanvasToken) => {
    const space = TAILWIND_NAMESPACES[token.kind];
    return space !== undefined && token.name.startsWith(`--${space}-`);
  };
  const plain = list.filter((token) => !namespaced(token));
  const mapped = plain.flatMap((token) => {
    const space = TAILWIND_NAMESPACES[token.kind];
    const bare = token.name.slice(2).replace(new RegExp(`^${space}-`), "");
    return space === undefined || bare === space ? [] : [`--${space}-${bare}: var(${token.name});`];
  });
  const switching = modes
    .slice(1)
    .filter((mode) => list.some((token) => token.modes?.[mode.id] !== undefined));
  return [
    ...switching.map(
      (mode) =>
        `@custom-variant ${mode.id} (&:where(${modeSelector(mode.id)}, ${modeSelector(mode.id)} *));`,
    ),
    ...block(
      "@theme",
      list.filter(namespaced).map((token) => `${token.name}: ${token.value};`),
    ),
    ...block("@theme inline", mapped),
    ...block(
      `:root, ${modeSelector(modes[0]!.id)}`,
      plain.map((token) => `${token.name}: ${token.value};`),
    ),
    ...modeBlocks(list, modes),
  ].join("\n");
}

/** The tokens the values read, with the tokens those alias, in the work's order. */
export function designTokensUsedBy(tokens: Tokens, values: Iterable<string>): CanvasToken[] {
  const byName = new Map((tokens ?? []).map((token) => [token.name, token]));
  const used = new Set<string>();
  const visit = (value: string) => {
    for (const name of designVariableReferences(value)) {
      const token = byName.get(name);
      if (!token || used.has(name)) continue;
      used.add(name);
      for (const value of designTokenValues(token)) visit(value);
    }
  };
  for (const value of values) visit(value);
  return (tokens ?? []).filter((token) => used.has(token.name));
}
