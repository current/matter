import type {
  CanvasProjectTokenFormat,
  CanvasTokenKind,
} from "@t3tools/contracts/matterDesign/canvasLibrary";
import postcss, { type ChildNode } from "postcss";

/** A token as a project file declares it, before it is checked and merged into a work. */
export type ProjectToken = {
  name: string;
  value: string;
  /** The mode it belongs to: "light" is the base (the work's default mode). */
  theme: string;
  format: CanvasProjectTokenFormat;
  kind?: CanvasTokenKind;
  description?: string;
};

const NAME = /^--[a-zA-Z_][a-zA-Z0-9_-]{0,79}$/;

/** A token name from parts of a path (`colors.primary.DEFAULT` → `--color-primary`). */
function tokenName(prefix: string, parts: readonly string[]): string | null {
  const rest = parts
    .filter((part) => part !== "DEFAULT")
    .map((part) => part.replace(/\./g, "_").replace(/[^a-zA-Z0-9_-]+/g, "-"))
    .filter(Boolean);
  const name = `--${[prefix, ...rest].filter(Boolean).join("-")}`;
  return NAME.test(name) ? name : null;
}

const BASE_SELECTOR = /^(?::root|html|body|:host)?(?:\.light)?$/;
const MODE_SELECTOR =
  /^(?::root|html|body|:host)?(?:\.(dark)|\[data-(?:theme|mode|color-scheme)=["']?([a-zA-Z0-9_-]{1,32})["']?\])$/;

/** `Brand_B` as the mode ID `brand-b`; null when nothing is left. */
function modeId(text: string): string | null {
  const id = text
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^[^a-z]+|-+$/g, "")
    .slice(0, 32);
  return id || null;
}

/** The mode a rule's selectors declare tokens for ("light" is the base), or null. */
function selectorTheme(selectors: readonly string[]): string | null {
  const compact = selectors.map((selector) => selector.replace(/\s+/g, ""));
  if (compact.some((selector) => selector && BASE_SELECTOR.test(selector))) return "light";
  for (const selector of compact) {
    const match = MODE_SELECTOR.exec(selector);
    const mode = match ? modeId(match[1] ?? match[2]!) : null;
    if (mode) return mode;
  }
  return null;
}

/**
 * Custom properties on `:root`, `html`, `.dark`, `[data-theme]`/`[data-mode]` (any mode) and
 * dark colour-scheme media,
 * and Tailwind v4 `@theme` blocks. Rules on other selectors (components) are not tokens.
 */
export function parseCssTokens(source: string): ProjectToken[] {
  let root: postcss.Root;
  try {
    root = postcss.parse(source);
  } catch {
    return [];
  }
  const tokens: ProjectToken[] = [];
  const collect = (
    nodes: readonly ChildNode[] | undefined,
    theme: string,
    format: CanvasProjectTokenFormat,
  ) => {
    for (const node of nodes ?? []) {
      if (node.type !== "decl" || !node.prop.startsWith("--")) continue;
      const value = node.value.trim();
      if (!NAME.test(node.prop) || !value || value === "initial") continue;
      tokens.push({ name: node.prop, value, theme, format });
    }
  };
  const visit = (nodes: readonly ChildNode[] | undefined, dark: boolean) => {
    for (const node of nodes ?? []) {
      if (node.type === "rule") {
        const theme = selectorTheme(node.selectors);
        if (theme) collect(node.nodes, dark ? "dark" : theme, "css");
      } else if (node.type === "atrule") {
        const name = node.name.toLowerCase();
        if (name === "theme") collect(node.nodes, "light", "tailwind-v4");
        else if (name === "media") {
          if (/prefers-color-scheme\s*:\s*dark/i.test(node.params)) visit(node.nodes, true);
          else if (/prefers-color-scheme\s*:\s*light/i.test(node.params)) visit(node.nodes, false);
        } else if (name === "layer" || name === "supports") visit(node.nodes, dark);
      }
    }
  };
  visit(root.nodes, false);
  return tokens;
}

type Token =
  | { type: "string"; value: string }
  | { type: "number"; value: string }
  | { type: "word"; value: string }
  | { type: "mark"; value: string };

/** JavaScript as tokens, enough to read literal objects; never evaluated. */
function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  let index = 0;
  while (index < source.length && tokens.length < 200_000) {
    const char = source[index]!;
    if (/\s/.test(char)) index++;
    else if (source.startsWith("//", index)) {
      const end = source.indexOf("\n", index);
      index = end < 0 ? source.length : end;
    } else if (source.startsWith("/*", index)) {
      const end = source.indexOf("*/", index + 2);
      index = end < 0 ? source.length : end + 2;
    } else if (char === '"' || char === "'" || char === "`") {
      let value = "";
      let dynamic = false;
      index++;
      while (index < source.length && source[index] !== char) {
        if (source[index] === "\\") {
          value += source[index + 1] ?? "";
          index += 2;
          continue;
        }
        if (char === "`" && source.startsWith("${", index)) dynamic = true;
        value += source[index++];
      }
      index++;
      tokens.push(dynamic ? { type: "word", value: "`dynamic`" } : { type: "string", value });
    } else if (/[0-9.]/.test(char) && /[0-9]/.test(source[index + 1] ?? char)) {
      const match = /^[0-9]*\.?[0-9]+(?:e[+-]?\d+)?/i.exec(source.slice(index))!;
      tokens.push({ type: "number", value: match[0] });
      index += match[0].length;
    } else if (/[A-Za-z_$]/.test(char)) {
      const match = /^[A-Za-z_$][\w$]*/.exec(source.slice(index))!;
      tokens.push({ type: "word", value: match[0] });
      index += match[0].length;
    } else if (source.startsWith("...", index)) {
      tokens.push({ type: "mark", value: "..." });
      index += 3;
    } else {
      tokens.push({ type: "mark", value: char });
      index++;
    }
  }
  return tokens;
}

type Literal = string | Literal[] | { [key: string]: Literal };
/** A value that is not a literal (a call, a variable, a spread): it is left out. */
const UNKNOWN = Symbol("unknown");

function parseLiteral(tokens: readonly Token[], start: number): [Literal | typeof UNKNOWN, number] {
  const skip = (from: number): number => {
    let depth = 0;
    let index = from;
    for (; index < tokens.length; index++) {
      const token = tokens[index]!;
      if (token.type !== "mark") continue;
      if ("([{".includes(token.value)) depth++;
      else if (")]}".includes(token.value)) {
        if (depth === 0) return index;
        depth--;
      } else if (token.value === "," && depth === 0) return index;
    }
    return index;
  };
  const token = tokens[start];
  if (!token) return [UNKNOWN, start];
  const next = tokens[start + 1];
  const ends = (index: number) =>
    tokens[index]?.type === "mark" && [",", "}", "]"].includes(tokens[index]!.value);
  if (token.type === "string" || token.type === "number")
    return ends(start + 1) ? [token.value, start + 1] : [UNKNOWN, skip(start)];
  if (token.type === "mark" && token.value === "-" && next?.type === "number")
    return ends(start + 2) ? [`-${next.value}`, start + 2] : [UNKNOWN, skip(start)];
  if (token.type === "mark" && token.value === "[") {
    const items: Literal[] = [];
    let index = start + 1;
    let known = true;
    while (
      index < tokens.length &&
      !(tokens[index]!.type === "mark" && tokens[index]!.value === "]")
    ) {
      const [value, after] = parseLiteral(tokens, index);
      if (value === UNKNOWN) known = false;
      else items.push(value);
      index = after;
      if (tokens[index]?.value === ",") index++;
    }
    return [known ? items : UNKNOWN, index + 1];
  }
  if (token.type === "mark" && token.value === "{") {
    const object: Record<string, Literal> = {};
    let index = start + 1;
    while (
      index < tokens.length &&
      !(tokens[index]!.type === "mark" && tokens[index]!.value === "}")
    ) {
      const key = tokens[index]!;
      if (
        (key.type === "word" || key.type === "string" || key.type === "number") &&
        tokens[index + 1]?.value === ":"
      ) {
        const [value, after] = parseLiteral(tokens, index + 2);
        if (value !== UNKNOWN) object[key.value] = value;
        index = after;
      } else index = skip(index + 1);
      if (tokens[index]?.value === ",") index++;
    }
    return [object, index + 1];
  }
  return [UNKNOWN, skip(start)];
}

const isObject = (value: Literal | undefined): value is { [key: string]: Literal } =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const fontStack = (value: Literal): string | null => {
  const items = Array.isArray(value) ? value : [value];
  const names = items.flatMap((item) => (typeof item === "string" ? [item.trim()] : []));
  if (names.length === 0) return null;
  return names
    .map((name) =>
      /^["']/.test(name) || /^[a-z-]+$/i.test(name) ? name : `"${name.replace(/"/g, "")}"`,
    )
    .join(", ");
};

/** The first value of a Tailwind size entry (`['0.875rem', { lineHeight }]` → `0.875rem`). */
const firstValue = (value: Literal): string | null =>
  typeof value === "string"
    ? value
    : Array.isArray(value) && typeof value[0] === "string"
      ? value[0]
      : null;

const TAILWIND_KEYS: ReadonlyArray<[key: string, prefix: string, kind: CanvasTokenKind]> = [
  ["colors", "color", "color"],
  ["fontFamily", "font", "font-family"],
  ["fontSize", "text", "font-size"],
  ["borderRadius", "radius", "radius"],
  ["spacing", "spacing", "spacing"],
  ["boxShadow", "shadow", "shadow"],
];

/**
 * `theme` and `theme.extend` of a Tailwind v3 config, read as text: only literal strings,
 * numbers, arrays and objects count; calls, variables and spreads are skipped. Nothing runs.
 */
export function parseTailwindConfigTokens(source: string): ProjectToken[] {
  const tokens = tokenize(source);
  let theme: Literal | undefined;
  for (let index = 0; index < tokens.length - 2; index++) {
    const token = tokens[index]!;
    if (
      (token.type === "word" || token.type === "string") &&
      token.value === "theme" &&
      tokens[index + 1]!.value === ":" &&
      tokens[index + 2]!.value === "{"
    ) {
      const [value] = parseLiteral(tokens, index + 2);
      if (value !== UNKNOWN) theme = value;
      break;
    }
  }
  if (!isObject(theme)) return [];
  const result: ProjectToken[] = [];
  const seen = new Set<string>();
  const add = (name: string | null, value: string | null, kind: CanvasTokenKind) => {
    if (!name || !value || seen.has(name)) return;
    seen.add(name);
    result.push({
      name,
      value: value.replace(/<alpha-value>/g, "1"),
      theme: "light",
      format: "tailwind-v3",
      kind,
    });
  };
  const sections = [isObject(theme.extend) ? theme.extend : {}, theme];
  for (const [key, prefix, kind] of TAILWIND_KEYS)
    for (const section of sections) {
      const group = section[key];
      if (!isObject(group)) continue;
      const walk = (value: Literal, path: string[]) => {
        if (kind === "color" && isObject(value)) {
          for (const [child, inner] of Object.entries(value)) walk(inner, [...path, child]);
          return;
        }
        const text = kind === "font-family" ? fontStack(value) : firstValue(value);
        add(tokenName(prefix, path), text, kind);
      };
      for (const [child, value] of Object.entries(group)) walk(value, [child]);
    }
  return result;
}

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

const DTCG_KINDS: Readonly<Record<string, CanvasTokenKind>> = {
  color: "color",
  fontFamily: "font-family",
  shadow: "shadow",
};

const reference = (value: string) =>
  value.replace(/\{([^{}]+)\}/g, (_, path: string) => {
    const name = tokenName("", path.split("."));
    return name ? `var(${name})` : "";
  });

function dtcgValue(value: Json, type: string | undefined): string | null {
  if (typeof value === "string") return reference(value);
  if (typeof value === "number") return type === "dimension" ? `${value}px` : String(value);
  if (Array.isArray(value)) {
    if (type === "fontFamily") return fontStack(value.filter((item) => typeof item === "string"));
    if (type === "cubicBezier") return `cubic-bezier(${value.join(", ")})`;
    if (type === "shadow")
      return value
        .map((item) => dtcgValue(item, type))
        .filter(Boolean)
        .join(", ");
    return null;
  }
  if (value && typeof value === "object") {
    if (typeof value.hex === "string") return value.hex;
    if (typeof value.value === "number" && typeof value.unit === "string")
      return `${value.value}${value.unit}`;
    if (type === "shadow") {
      const part = (key: string) =>
        value[key] === undefined ? null : dtcgValue(value[key]!, "dimension");
      const color = value.color === undefined ? null : dtcgValue(value.color, "color");
      const parts = [part("offsetX"), part("offsetY"), part("blur"), part("spread"), color];
      if (parts.some((item) => item === null)) return null;
      return `${value.inset === true ? "inset " : ""}${parts.join(" ")}`;
    }
  }
  return null;
}

/** W3C Design Tokens (DTCG) JSON: every `$value` under its group path. */
export function parseDtcgTokens(source: string): ProjectToken[] {
  let json: Json;
  try {
    json = JSON.parse(source) as Json;
  } catch {
    return [];
  }
  const result: ProjectToken[] = [];
  const walk = (node: Json, path: string[], inherited: string | undefined, depth: number) => {
    if (!node || typeof node !== "object" || Array.isArray(node) || depth > 12) return;
    const type = typeof node.$type === "string" ? node.$type : inherited;
    if ("$value" in node) {
      const name = tokenName("", path);
      const value = dtcgValue(node.$value!, type);
      if (name && value)
        result.push({
          name,
          value,
          theme: "light",
          format: "dtcg",
          ...(type && DTCG_KINDS[type] ? { kind: DTCG_KINDS[type] } : {}),
          ...(typeof node.$description === "string"
            ? { description: node.$description.slice(0, 500) }
            : {}),
        });
      return;
    }
    for (const [key, child] of Object.entries(node))
      if (!key.startsWith("$")) walk(child, [...path, key], type, depth + 1);
  };
  walk(json, [], undefined, 0);
  return result;
}
