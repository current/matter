// A catch-all `::highlight(name)` makes Chromium resolve that style on every element it restyles.
// Styled on one host, Chromium and WebKit hand it down to the subtree (highlight inheritance) at no
// cost; Gecko doesn't, so it keeps upstream's rules behind its own feature query.

const HIGHLIGHT_SELECTOR = /^::highlight\((t3-[a-z0-9-]+)\)$/;
const GECKO_ONLY = "@supports (-moz-appearance: none)";
export const GECKO_COMMENT = "/* Gecko has no highlight inheritance. */";

/**
 * Where each highlight's style resolves. The citation's opacity is animated on the cited
 * element (`AssistantCitationSource`), so its style must resolve there, not on the root.
 */
const HIGHLIGHT_HOSTS: Readonly<Record<string, string>> = {
  "t3-assistant-citation": "[data-citation-highlighted]",
};

const hostOf = (name: string) => HIGHLIGHT_HOSTS[name] ?? ":root";
const withoutComments = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, "");

function skipComment(css: string, index: number) {
  const end = css.indexOf("*/", index + 2);
  return end === -1 ? css.length : end + 2;
}

function skipString(css: string, index: number) {
  const quote = css[index];
  let i = index + 1;
  while (i < css.length && css[i] !== quote) i += css[i] === "\\" ? 2 : 1;
  return i + 1;
}

function blockEnd(css: string, open: number) {
  let depth = 0;
  for (let i = open; i < css.length;) {
    const char = css[i];
    if (char === "/" && css[i + 1] === "*") i = skipComment(css, i);
    else if (char === '"' || char === "'") i = skipString(css, i);
    else {
      if (char === "{") depth++;
      else if (char === "}" && --depth === 0) return i + 1;
      i++;
    }
  }
  return css.length;
}

interface HighlightRule {
  readonly start: number;
  readonly open: number;
  readonly end: number;
  readonly names: readonly string[];
  /** The `@layer` the rule sits in, if any. */
  readonly layer: string | null;
}

function findHighlightRules(
  css: string,
  from: number,
  to: number,
  layer: string | null,
  found: HighlightRule[],
) {
  let preludeStart = from;
  for (let i = from; i < to;) {
    const char = css[i];
    if (char === "/" && css[i + 1] === "*") {
      i = skipComment(css, i);
      if (withoutComments(css.slice(preludeStart, i)).trim() === "") preludeStart = i;
      continue;
    }
    if (char === '"' || char === "'") {
      i = skipString(css, i);
      continue;
    }
    if (char === ";" || char === "}") {
      preludeStart = ++i;
      continue;
    }
    if (char !== "{") {
      i++;
      continue;
    }
    const end = blockEnd(css, i);
    const prelude = css.slice(preludeStart, i);
    const trimmed = withoutComments(prelude).trim();
    if (layer === null && /^@layer\b/.test(trimmed)) {
      findHighlightRules(css, i + 1, end - 1, trimmed, found);
    } else {
      const names = trimmed.split(",").map((item) => item.trim().match(HIGHLIGHT_SELECTOR)?.[1]);
      if (names.every((name) => name !== undefined)) {
        const start = preludeStart + prelude.length - prelude.trimStart().length;
        found.push({ start, open: i, end, names: names as string[], layer });
      }
    }
    preludeStart = i = end;
  }
}

/** Moves catch-all `t3-*` highlight rules onto their host element; returns the names moved. */
export function scopeMatterHighlights(css: string): { css: string; names: string[] } {
  const rules: HighlightRule[] = [];
  findHighlightRules(css, 0, css.length, null, rules);
  if (rules.length === 0) return { css, names: [] };
  let out = "";
  let copied = 0;
  for (const rule of rules) {
    out += css.slice(copied, rule.start);
    out += rule.names.map((name) => `${hostOf(name)}::highlight(${name})`).join(",\n");
    out += " " + css.slice(rule.open, rule.end);
    copied = rule.end;
  }
  out += css.slice(copied);
  const gecko = rules.map((rule) => {
    const original = css.slice(rule.start, rule.end);
    return rule.layer === null ? original : `${rule.layer} {\n${original}\n}`;
  });
  out += `\n\n${GECKO_COMMENT}\n${GECKO_ONLY} {\n${gecko.join("\n\n")}\n}\n`;
  return { css: out, names: rules.flatMap((rule) => rule.names) };
}

export function isMatterHighlightsSource(id: string) {
  const path = id.split("?")[0] ?? id;
  return path.endsWith("/apps/web/src/index.css");
}
