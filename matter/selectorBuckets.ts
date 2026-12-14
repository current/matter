// Chromium tests a rule on every restyled element when its key compound's only filter is an
// `:is()`/`:where()` list; `:is(A)` with one argument is filed under A like a plain selector. With
// equal-specificity arguments, `X :is(A, B)` and `X :is(A), X :is(B)` are the same rule.

type Specificity = readonly [number, number, number];

const LEGACY_PSEUDO_ELEMENTS = new Set(["before", "after", "first-line", "first-letter"]);
const PLAIN_FUNCTIONAL_PSEUDO_CLASSES = new Set([
  "lang",
  "dir",
  "nth-of-type",
  "nth-last-of-type",
  "state",
]);
// Splitting a longer list costs more than it saves in rules Chromium keeps per bucket.
const MAX_ARGUMENTS = 24;

/** Index just past the token that starts at `index`, skipping strings, escapes and brackets. */
function skipBalanced(text: string, index: number): number {
  const open = text[index];
  if (open === '"' || open === "'") {
    let i = index + 1;
    while (i < text.length && text[i] !== open) i += text[i] === "\\" ? 2 : 1;
    return i + 1;
  }
  const close = open === "(" ? ")" : "]";
  let depth = 0;
  for (let i = index; i < text.length;) {
    const char = text[i]!;
    if (char === "\\") i += 2;
    else if (char === '"' || char === "'") i = skipBalanced(text, i);
    else {
      if (char === open) depth++;
      else if (char === close && --depth === 0) return i + 1;
      i++;
    }
  }
  return text.length;
}

/** Splits at top-level occurrences of `separator`, outside strings, escapes and brackets. */
function splitTop(text: string, separator: string): string[] {
  const parts: string[] = [];
  let start = 0;
  for (let i = 0; i < text.length;) {
    const char = text[i]!;
    if (char === "\\") i += 2;
    else if (char === '"' || char === "'" || char === "(" || char === "[")
      i = skipBalanced(text, i);
    else if (char === separator) {
      parts.push(text.slice(start, i));
      start = ++i;
    } else i++;
  }
  parts.push(text.slice(start));
  return parts;
}

function readIdent(text: string, index: number): number {
  let i = index;
  while (i < text.length) {
    const char = text[i]!;
    if (char === "\\") i += 2;
    else if (/[\w-]/.test(char) || char.charCodeAt(0) > 0x7f) i++;
    else break;
  }
  return i;
}

const add = (x: Specificity, y: Specificity): Specificity => [
  x[0] + y[0],
  x[1] + y[1],
  x[2] + y[2],
];
const compare = (x: Specificity, y: Specificity) => x[0] - y[0] || x[1] - y[1] || x[2] - y[2];

function maxOfList(list: string): Specificity | null {
  let best: Specificity = [0, 0, 0];
  for (const part of splitTop(list, ",")) {
    const spec = specificity(part);
    if (spec === null) return null;
    if (compare(spec, best) > 0) best = spec;
  }
  return best;
}

/** Selectors Level 4 specificity of one complex selector, or null for anything unrecognized. */
export function specificity(selector: string): Specificity | null {
  let total: Specificity = [0, 0, 0];
  const text = selector.trim();
  for (let i = 0; i < text.length;) {
    const char = text[i]!;
    if (" \t\n>+~*".includes(char)) {
      i++;
    } else if (char === "#") {
      i = readIdent(text, i + 1);
      total = add(total, [1, 0, 0]);
    } else if (char === ".") {
      i = readIdent(text, i + 1);
      total = add(total, [0, 1, 0]);
    } else if (char === "[") {
      i = skipBalanced(text, i);
      total = add(total, [0, 1, 0]);
    } else if (char === ":") {
      const element = text[i + 1] === ":";
      const nameStart = i + (element ? 2 : 1);
      const nameEnd = readIdent(text, nameStart);
      const name = text.slice(nameStart, nameEnd).toLowerCase();
      if (name === "") return null;
      if (text[nameEnd] !== "(") {
        i = nameEnd;
        total = add(total, element || LEGACY_PSEUDO_ELEMENTS.has(name) ? [0, 0, 1] : [0, 1, 0]);
        continue;
      }
      const end = skipBalanced(text, nameEnd);
      const inner = text.slice(nameEnd + 1, end - 1);
      i = end;
      if (element) {
        if (name !== "highlight" && name !== "part") return null;
        total = add(total, [0, 0, 1]);
      } else if (name === "is" || name === "not" || name === "has") {
        const spec = maxOfList(name === "has" ? inner.replace(/^\s*[>+~]/, "") : inner);
        if (spec === null) return null;
        total = add(total, spec);
      } else if (name === "where") {
        if (maxOfList(inner) === null) return null;
      } else if (name === "nth-child" || name === "nth-last-child") {
        if (/\sof\s/i.test(inner)) return null;
        total = add(total, [0, 1, 0]);
      } else if (PLAIN_FUNCTIONAL_PSEUDO_CLASSES.has(name)) {
        total = add(total, [0, 1, 0]);
      } else return null;
    } else if (/[a-zA-Z_\\-]/.test(char) || char.charCodeAt(0) > 0x7f) {
      i = readIdent(text, i);
      if (text[i] === "|") return null;
      total = add(total, [0, 0, 1]);
    } else return null;
  }
  return total;
}

/** Start of the selector's key (rightmost) compound. */
function keyCompoundStart(selector: string): number {
  let start = 0;
  for (let i = 0; i < selector.length;) {
    const char = selector[i]!;
    if (char === "\\") i += 2;
    else if (char === '"' || char === "'" || char === "(" || char === "[")
      i = skipBalanced(selector, i);
    else {
      if (" \t\n>+~".includes(char)) start = i + 1;
      i++;
    }
  }
  return start;
}

/** The selector split on its key compound's first `:is()`/`:where()` list, or null. */
function splitKeyList(selector: string): string[] | null {
  const keyStart = keyCompoundStart(selector);
  const key = selector.slice(keyStart);
  let list: { start: number; open: number; end: number } | null = null;
  for (let i = 0; i < key.length;) {
    const char = key[i]!;
    // Already filed under an id, class, attribute or tag.
    if (char === "#" || char === "." || char === "[") return null;
    if (i === 0 && /[a-zA-Z_\\]/.test(char)) return null;
    if (char === ":") {
      const element = key[i + 1] === ":";
      const nameStart = i + (element ? 2 : 1);
      const nameEnd = readIdent(key, nameStart);
      const name = key.slice(nameStart, nameEnd).toLowerCase();
      if (key[nameEnd] === "(") {
        const end = skipBalanced(key, nameEnd);
        if (list === null && !element && (name === "is" || name === "where"))
          list = { start: i, open: nameEnd, end };
        i = end;
      } else i = nameEnd;
    } else if (char === "\\") i += 2;
    else i++;
  }
  if (list === null) return null;
  const args = splitTop(key.slice(list.open + 1, list.end - 1), ",").map((arg) => arg.trim());
  if (args.length < 2 || args.length > MAX_ARGUMENTS || args.some((arg) => arg === "")) return null;
  const specs = args.map(specificity);
  const first = specs[0];
  if (first == null || specs.some((spec) => spec === null || compare(spec, first) !== 0))
    return null;
  const head = selector.slice(0, keyStart) + key.slice(0, list.open);
  const tail = key.slice(list.end);
  return args.map((arg) => `${head}(${arg})${tail}`);
}

function rewritePrelude(prelude: string): { prelude: string; split: number } {
  let split = 0;
  const selectors: string[] = [];
  for (const selector of splitTop(prelude, ",")) {
    const parts = splitKeyList(selector);
    if (parts === null) selectors.push(selector);
    else {
      split++;
      selectors.push(...parts);
    }
  }
  return split === 0 ? { prelude, split } : { prelude: [...new Set(selectors)].join(","), split };
}

const GROUPING_AT_RULES = new Set(["media", "supports", "container", "layer", "scope", "document"]);

/** Splits every key-compound `:is()`/`:where()` list the rewrite can prove exact. */
export function bucketSelectorLists(css: string): { css: string; split: number } {
  let out = "";
  let split = 0;
  let i = 0;
  const copyTo = (end: number) => {
    out += css.slice(i, end);
    i = end;
  };
  const walk = (stop: number) => {
    while (i < stop) {
      const char = css[i]!;
      if (char === "}") {
        copyTo(i + 1);
        return;
      }
      if (/\s/.test(char) || char === ";") {
        copyTo(i + 1);
        continue;
      }
      if (char === "/" && css[i + 1] === "*") {
        const end = css.indexOf("*/", i + 2);
        copyTo(end === -1 ? css.length : end + 2);
        continue;
      }
      // Prelude up to `{` or `;`.
      let j = i;
      while (j < stop && css[j] !== "{" && css[j] !== ";" && css[j] !== "}") {
        const c = css[j]!;
        if (c === "\\") j += 2;
        else if (c === '"' || c === "'" || c === "(" || c === "[") j = skipBalanced(css, j);
        else j++;
      }
      if (css[j] !== "{") {
        copyTo(Math.min(j + 1, stop));
        continue;
      }
      const prelude = css.slice(i, j);
      if (prelude.startsWith("@")) {
        const name = /^@([\w-]+)/.exec(prelude)?.[1]?.toLowerCase() ?? "";
        if (GROUPING_AT_RULES.has(name)) {
          copyTo(j + 1);
          walk(stop);
        } else {
          copyTo(blockEnd(css, j));
        }
        continue;
      }
      const rewritten = rewritePrelude(prelude);
      split += rewritten.split;
      out += rewritten.prelude;
      i = j;
      copyTo(blockEnd(css, j));
    }
  };
  walk(css.length);
  return { css: out, split };
}

function blockEnd(css: string, open: number): number {
  let depth = 0;
  for (let i = open; i < css.length;) {
    const char = css[i]!;
    if (char === "\\") i += 2;
    else if (char === '"' || char === "'") i = skipBalanced(css, i);
    else if (char === "/" && css[i + 1] === "*") {
      const end = css.indexOf("*/", i + 2);
      i = end === -1 ? css.length : end + 2;
    } else {
      if (char === "{") depth++;
      else if (char === "}" && --depth === 0) return i + 1;
      i++;
    }
  }
  return css.length;
}
