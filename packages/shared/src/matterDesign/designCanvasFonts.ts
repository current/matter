// Which font families a design's styles name that could be fetched for it: the first family of
// each stack, without generic families and the ones every Mac or Windows machine has.

import { declaredStyles } from "./designCanvasLayers.ts";

const GENERIC_FAMILIES = new Set(
  [
    "serif",
    "sans-serif",
    "monospace",
    "cursive",
    "fantasy",
    "system-ui",
    "ui-serif",
    "ui-sans-serif",
    "ui-monospace",
    "ui-rounded",
    "emoji",
    "math",
    "fangsong",
    "inherit",
    "initial",
    "unset",
    "revert",
    "-apple-system",
    "blinkmacsystemfont",
  ].map((name) => name.toLowerCase()),
);
/** Families every Mac or Windows machine has: never looked up, never reported. */
const SYSTEM_FAMILIES = new Set(
  [
    "Arial",
    "Helvetica",
    "Helvetica Neue",
    "Georgia",
    "Times",
    "Times New Roman",
    "Courier",
    "Courier New",
    "Verdana",
    "Tahoma",
    "Trebuchet MS",
    "Menlo",
    "Monaco",
    "Segoe UI",
    "Avenir",
    "Avenir Next",
    "Futura",
    "Gill Sans",
    "Optima",
    "Palatino",
    "Baskerville",
    "Didot",
    "American Typewriter",
    "Lucida Grande",
    "Apple Color Emoji",
  ].map((name) => name.toLowerCase()),
);

/** The first family of a font-family stack, unquoted. */
function firstFamily(stack: string): string | null {
  const match = /^\s*(?:"([^"]+)"|'([^']+)'|([^,]+))/.exec(stack);
  const name = (match?.[1] ?? match?.[2] ?? match?.[3] ?? "").replace(/!important/i, "").trim();
  return name || null;
}

/** The family a `font` shorthand names: everything after its size (and line height). */
function shorthandFamily(value: string): string | null {
  const match = /\d(?:px|pt|em|rem|%)(?:\s*\/\s*[^\s]+)?\s+(.+)$/i.exec(value);
  return match ? firstFamily(match[1]!) : null;
}

/** The first family of every font stack the styles declare, generic and system ones left out. */
export function declaredFontFamilies(styles: Iterable<string>): string[] {
  const found = new Map<string, string>();
  for (const style of styles) {
    const declared = declaredStyles(style);
    for (const name of [
      firstFamily(declared.get("font-family") ?? ""),
      shorthandFamily(declared.get("font") ?? ""),
    ]) {
      const key = name?.toLowerCase();
      if (!name || !key || GENERIC_FAMILIES.has(key) || SYSTEM_FAMILIES.has(key)) continue;
      if (/^canvas-/i.test(name) || /^var\(/i.test(name)) continue;
      if (!found.has(key)) found.set(key, name);
    }
  }
  return [...found.values()];
}
