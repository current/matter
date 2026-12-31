import type { MatterRoutineWatchExtract } from "@t3tools/contracts/matterRoutineTriggers";
import { parse, type DefaultTreeAdapterTypes } from "parse5";

type Node = DefaultTreeAdapterTypes.Node;
type Element = DefaultTreeAdapterTypes.Element;

const SKIPPED = new Set(["script", "style", "noscript", "template", "head", "svg"]);
const BLOCKS = new Set([
  "address",
  "article",
  "aside",
  "blockquote",
  "br",
  "dd",
  "div",
  "dl",
  "dt",
  "figcaption",
  "footer",
  "form",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "header",
  "hr",
  "li",
  "main",
  "nav",
  "ol",
  "p",
  "pre",
  "section",
  "table",
  "td",
  "th",
  "tr",
  "ul",
]);

const isElement = (node: Node): node is Element => "tagName" in node;
const children = (node: Node): ReadonlyArray<Node> => ("childNodes" in node ? node.childNodes : []);

function textOf(node: Node, out: string[]) {
  if (node.nodeName === "#text") {
    out.push((node as DefaultTreeAdapterTypes.TextNode).value);
    return;
  }
  if (isElement(node) && SKIPPED.has(node.tagName)) return;
  const block = isElement(node) && BLOCKS.has(node.tagName);
  if (block) out.push("\n");
  for (const child of children(node)) textOf(child, out);
  if (block) out.push("\n");
}

/** Visible text with one line per block, so small edits stay readable in a diff. */
function normalizeText(parts: ReadonlyArray<string>): string {
  return parts
    .join("")
    .split("\n")
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter((line) => line !== "")
    .join("\n");
}

interface Compound {
  readonly tag: string | null;
  readonly id: string | null;
  readonly classes: ReadonlyArray<string>;
  readonly attrs: ReadonlyArray<{ name: string; op: string | null; value: string }>;
}
interface Step {
  readonly compound: Compound;
  /** How this step relates to the previous one. */
  readonly combinator: " " | ">";
}

const COMPOUND =
  /^(\*|[a-zA-Z][\w-]*)?((?:#[\w-]+|\.[\w-]+|\[\s*[\w-]+\s*(?:[~^$*|]?=\s*(?:"[^"]*"|'[^']*'|[^\]\s]+)\s*)?\])*)$/;
const PART =
  /#([\w-]+)|\.([\w-]+)|\[\s*([\w-]+)\s*(?:([~^$*|]?=)\s*("[^"]*"|'[^']*'|[^\]\s]+)\s*)?\]/g;

/** A small CSS subset: tags, ids, classes, attributes, descendant and child combinators. */
function parseSelector(selector: string): ReadonlyArray<ReadonlyArray<Step>> | null {
  const groups: Step[][] = [];
  for (const group of selector.split(",")) {
    const tokens = group
      .trim()
      .replace(/\s*>\s*/g, " > ")
      .split(/\s+/)
      .filter(Boolean);
    if (tokens.length === 0) return null;
    const steps: Step[] = [];
    let combinator: " " | ">" = " ";
    for (const token of tokens) {
      if (token === ">") {
        if (steps.length === 0 || combinator === ">") return null;
        combinator = ">";
        continue;
      }
      const match = COMPOUND.exec(token);
      if (!match || token === "") return null;
      const compound: Compound = { tag: null, id: null, classes: [], attrs: [] };
      const classes: string[] = [];
      const attrs: Array<{ name: string; op: string | null; value: string }> = [];
      let id: string | null = null;
      for (const part of (match[2] ?? "").matchAll(PART)) {
        if (part[1]) id = part[1];
        else if (part[2]) classes.push(part[2]);
        else
          attrs.push({
            name: part[3]!.toLowerCase(),
            op: part[4] ?? null,
            value: (part[5] ?? "").replace(/^["']|["']$/g, ""),
          });
      }
      steps.push({
        compound: {
          ...compound,
          tag: match[1] && match[1] !== "*" ? match[1].toLowerCase() : null,
          id,
          classes,
          attrs,
        },
        combinator,
      });
      combinator = " ";
    }
    if (combinator === ">") return null;
    groups.push(steps);
  }
  return groups;
}

const attr = (element: Element, name: string) =>
  element.attrs.find((entry) => entry.name === name)?.value;

function matchesCompound(element: Element, compound: Compound): boolean {
  if (compound.tag !== null && element.tagName !== compound.tag) return false;
  if (compound.id !== null && attr(element, "id") !== compound.id) return false;
  if (compound.classes.length > 0) {
    const classes = (attr(element, "class") ?? "").split(/\s+/);
    if (!compound.classes.every((name) => classes.includes(name))) return false;
  }
  return compound.attrs.every(({ name, op, value }) => {
    const actual = attr(element, name);
    if (actual === undefined) return false;
    switch (op) {
      case null:
        return true;
      case "=":
        return actual === value;
      case "~=":
        return actual.split(/\s+/).includes(value);
      case "^=":
        return actual.startsWith(value);
      case "$=":
        return actual.endsWith(value);
      case "*=":
        return actual.includes(value);
      case "|=":
        return actual === value || actual.startsWith(`${value}-`);
      default:
        return false;
    }
  });
}

const parentElement = (element: Element): Element | null => {
  const parent = element.parentNode;
  return parent && isElement(parent) ? parent : null;
};

function matchesSteps(element: Element, steps: ReadonlyArray<Step>, index: number): boolean {
  const step = steps[index]!;
  if (!matchesCompound(element, step.compound)) return false;
  if (index === 0) return true;
  if (step.combinator === ">") {
    const parent = parentElement(element);
    return parent !== null && matchesSteps(parent, steps, index - 1);
  }
  for (let ancestor = parentElement(element); ancestor; ancestor = parentElement(ancestor)) {
    if (matchesSteps(ancestor, steps, index - 1)) return true;
  }
  return false;
}

function collect(node: Node, groups: ReadonlyArray<ReadonlyArray<Step>>, out: Element[]) {
  if (isElement(node)) {
    if (SKIPPED.has(node.tagName) && node.tagName !== "head") return;
    if (groups.some((steps) => matchesSteps(node, steps, steps.length - 1))) {
      out.push(node);
      // A match's own text already covers matching descendants.
      return;
    }
  }
  for (const child of children(node)) collect(child, groups, out);
}

/** Walks `a.b[].c` or `a.b[0].c`; `[]` maps the rest of the path over an array. */
export function lookupJson(root: unknown, path: string): unknown {
  const segments = path
    .replace(/^\$\.?/, "")
    .split(".")
    .filter((segment) => segment !== "");
  const walk = (current: unknown, index: number): unknown => {
    if (index === segments.length) return current;
    const match = /^([^[\]]*)((?:\[\d*\])*)$/.exec(segments[index]!);
    if (!match) return undefined;
    let value = current;
    if (match[1]) {
      if (value === null || typeof value !== "object" || !Object.hasOwn(value, match[1]))
        return undefined;
      value = (value as Record<string, unknown>)[match[1]];
    }
    const brackets = [...(match[2] ?? "").matchAll(/\[(\d*)\]/g)].map((entry) => entry[1]!);
    const step = (inner: unknown, bracket: number): unknown => {
      if (bracket === brackets.length) return walk(inner, index + 1);
      if (!Array.isArray(inner)) return undefined;
      const position = brackets[bracket]!;
      if (position === "") {
        return inner.flatMap((item) => {
          const result = step(item, bracket + 1);
          return result === undefined ? [] : [result];
        });
      }
      return step(inner[Number(position)], bracket + 1);
    };
    return step(value, 0);
  };
  return walk(root, 0);
}

export type ExtractResult =
  | { readonly value: string }
  | { readonly error: string; readonly permanent?: boolean };

/** The value a watch compares between checks. */
export function extractWatchValue(
  body: string,
  contentType: string,
  extract: MatterRoutineWatchExtract,
): ExtractResult {
  if (extract.kind === "json") {
    let parsed: unknown;
    try {
      parsed = JSON.parse(body);
    } catch {
      return { error: "The response is not JSON.", permanent: true };
    }
    const value = lookupJson(parsed, extract.path);
    if (value === undefined) return { error: `Nothing at ${extract.path}.` };
    return { value: typeof value === "string" ? value : JSON.stringify(value, null, 2) };
  }
  const isHtml = /html|xml/i.test(contentType) || /^\s*</.test(body);
  if (!isHtml) {
    if (extract.kind === "selector")
      return { error: "The response is not HTML, so a selector cannot match.", permanent: true };
    return { value: normalizeText([body]) };
  }
  const document = parse(body);
  if (extract.kind === "page") {
    const html = children(document).find((node) => isElement(node) && node.tagName === "html");
    const bodyNode = html ? children(html).find((n) => isElement(n) && n.tagName === "body") : null;
    const parts: string[] = [];
    textOf(bodyNode ?? document, parts);
    return { value: normalizeText(parts) };
  }
  const groups = parseSelector(extract.selector);
  if (groups === null)
    return { error: `Matter cannot read the selector ${extract.selector}.`, permanent: true };
  const matches: Element[] = [];
  collect(document, groups, matches);
  if (matches.length === 0) return { error: `Nothing matches ${extract.selector}.` };
  return {
    value: matches
      .map((element) => {
        const parts: string[] = [];
        textOf(element, parts);
        return normalizeText(parts);
      })
      .join("\n"),
  };
}
