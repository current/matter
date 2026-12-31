// oxlint-disable typescript/no-unsafe-enum-comparison -- css-what's token types and actions are these strings at runtime; the sanitizer matches them as written.
import { compile, type Options } from "css-select";
import { parse as parseSelector, SelectorType, type Selector } from "css-what";
import postcss, { type AtRule, type ChildNode, type Declaration, type Rule } from "postcss";
import {
  DESIGN_FRAME_MAX_KEYFRAMES,
  DESIGN_KEYFRAMES_MAX_STEPS,
  type DesignKeyframes,
  type DesignLayerTree,
} from "@t3tools/contracts/matterDesign/designCanvas";
import {
  DESIGN_GROUP_HOVER_STYLE_ATTRIBUTE,
  DESIGN_HOVER_GROUP_ATTRIBUTE,
  DESIGN_HOVER_STYLE_ATTRIBUTE,
  DESIGN_HOVER_STYLE_ATTRIBUTES,
  isDesignKeyframesName,
  mergeDesignKeyframes,
} from "@t3tools/shared/matterDesign/designCanvasMotion";
import {
  designBreakpointStyleAttribute,
  designBreakpointWidthOfAttribute,
} from "@t3tools/shared/matterDesign/designCanvasBreakpoints";
import { plainDesignCssValue } from "@t3tools/shared/matterDesign/designCssValue";
import { drawFormControls } from "./designCanvasFormControls.ts";

/**
 * Stylesheets resolve once, on import, into inline styles: `@keyframes` become the frame's, `:hover`
 * rules hover styles, max-width queries narrower than the frame `data-bp-style-N` overrides; other
 * live rules (focus, pseudo-elements, unknown media) are dropped and reported back.
 */

type ElementNode = {
  kind: "element";
  tag: string;
  attributes: Record<string, string>;
  children: LayerNode[];
  parent: ElementNode | DocumentNode;
  id: string | null;
};
type TextNode = { kind: "text"; text: string; parent: ElementNode };
type DocumentNode = { kind: "document"; children: ElementNode[] };
type LayerNode = ElementNode | TextNode;
type AnyNode = LayerNode | DocumentNode;

type CascadedDeclaration = {
  property: string;
  value: string;
  important: boolean;
  specificity: number;
  order: number;
  /** The rule applies where the frame renders at this width or narrower (Infinity: always). */
  below: number;
};

const MAX_REPORTED = 30;
const DYNAMIC_PSEUDOS = new Set([
  "hover",
  "focus",
  "focus-within",
  "focus-visible",
  "active",
  "visited",
  "link",
  "any-link",
  "target",
  "target-within",
  "placeholder-shown",
  "autofill",
  "valid",
  "invalid",
  "user-valid",
  "user-invalid",
  "in-range",
  "out-of-range",
  "playing",
  "paused",
  "fullscreen",
  "modal",
  "popover-open",
  "open",
  "closed",
  "defined",
  "host",
  "host-context",
  "state",
]);
// `app-region` turns an area into an Electron window-drag handle that swallows pointer input.
const BLOCKED_PROPERTIES = new Set([
  "behavior",
  "-moz-binding",
  "app-region",
  "-webkit-app-region",
]);
const UNSAFE_VALUE = /(?:image-set|attr|element|expression|paint|cross-fade|src)\s*\(/i;
const URL_PATTERN = /url\(\s*(["']?)(.*?)\1\s*\)/gi;
const ALLOWED_URL =
  /^(?:matter-asset:[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}|data:image\/(?:png|jpeg|gif|webp);base64,[a-zA-Z0-9+/=]+)$/;

const adapter: NonNullable<Options<AnyNode, ElementNode>["adapter"]> = {
  isTag: (node): node is ElementNode => node.kind === "element",
  getAttributeValue: (element, name) => element.attributes[name],
  getChildren: (node) => (node.kind === "text" ? [] : node.children),
  getName: (element) => element.tag,
  getParent: (node) => node.parent,
  getSiblings: (node) => (node.kind === "document" ? [node] : node.parent.children),
  getText: (node) => {
    if (node.kind === "text") return node.text;
    if (node.kind === "document") return "";
    return node.children.map((child) => adapter.getText(child)).join("");
  },
  hasAttrib: (element, name) => Object.hasOwn(element.attributes, name),
  removeSubsets: (nodes) =>
    nodes.filter((node) => {
      for (
        let parent = node.kind === "document" ? null : node.parent;
        parent && parent.kind === "element";
        parent = parent.parent
      )
        if (nodes.includes(parent)) return false;
      return true;
    }),
};

function specificityOf(selector: readonly Selector[]): number {
  let ids = 0,
    classes = 0,
    types = 0;
  const nested = (data: unknown) =>
    Array.isArray(data)
      ? Math.max(0, ...(data as Selector[][]).map((part) => specificityOf(part)))
      : 0;
  for (const token of selector) {
    if (token.type === "attribute") {
      if (token.name === "id" && token.action === "equals" && token.ignoreCase === "quirks") ids++;
      else classes++;
    } else if (token.type === "tag" || token.type === "pseudo-element") types++;
    else if (token.type === "pseudo") {
      if (token.name === "where") continue;
      if (["not", "is", "matches", "has", "any"].includes(token.name)) {
        const value = nested(token.data);
        ids += Math.floor(value / 1_000_000);
        classes += Math.floor(value / 1000) % 1000;
        types += value % 1000;
      } else classes++;
    }
  }
  return ids * 1_000_000 + classes * 1000 + types;
}

function unsupportedReason(selector: readonly Selector[], allowHover = false): string | null {
  for (const token of selector) {
    if (token.type === "pseudo-element") return "pseudo-elements are not layers";
    if (token.type === "column-combinator") return "unsupported combinator";
    if (token.type === "pseudo") {
      if (allowHover && token.name === "hover") continue;
      if (DYNAMIC_PSEUDOS.has(token.name))
        return "interactive states do not exist on a static frame";
      if (Array.isArray(token.data))
        for (const part of token.data as Selector[][]) {
          const reason = unsupportedReason(part);
          if (reason) return reason;
        }
    }
  }
  return null;
}

/** Media queries are evaluated against the frame, which has a fixed width and height. */
function evaluateMedia(params: string, width: number, height: number): boolean | null {
  const length = (value: string) => {
    const match = /^(-?\d*\.?\d+)(px|em|rem)?$/.exec(value.trim());
    if (!match) return null;
    return Number(match[1]) * (match[2] === "em" || match[2] === "rem" ? 16 : 1);
  };
  const feature = (source: string): boolean | null => {
    const [rawName, rawValue] = source.split(":").map((part) => part.trim().toLowerCase());
    const name = rawName ?? "";
    const value = rawValue ?? "";
    if (rawValue === undefined) return ["color", "hover", "pointer"].includes(name) ? true : null;
    if (name === "min-width" || name === "max-width" || name === "width") {
      const target = length(value);
      if (target === null) return null;
      return name === "min-width"
        ? width >= target
        : name === "max-width"
          ? width <= target
          : width === target;
    }
    if (name === "min-height" || name === "max-height") {
      const target = length(value);
      if (target === null) return null;
      return name === "min-height" ? height >= target : height <= target;
    }
    if (name === "orientation") return value === (width > height ? "landscape" : "portrait");
    if (name === "prefers-color-scheme") return value === "light";
    if (name === "prefers-reduced-motion") return value === "no-preference";
    if (name === "hover") return value === "hover";
    if (name === "pointer") return value === "fine";
    return null;
  };
  let any = false;
  for (const query of params.split(",")) {
    let text = query.trim().toLowerCase();
    let negate = false;
    if (text.startsWith("not ")) {
      negate = true;
      text = text.slice(4);
    }
    text = text.replace(/^only\s+/, "");
    let result = true;
    for (const part of text.split(/\s+and\s+/)) {
      const trimmed = part.trim();
      let value: boolean | null;
      if (trimmed.startsWith("(") && trimmed.endsWith(")")) value = feature(trimmed.slice(1, -1));
      else if (trimmed === "all" || trimmed === "screen") value = true;
      else if (trimmed === "print" || trimmed === "speech") value = false;
      else value = null;
      if (value === null) return null;
      result &&= value;
    }
    any ||= negate ? !result : result;
  }
  return any;
}

const lengthInPixels = (value: string) => {
  const match = /^(\d*\.?\d+)(px|em|rem)$/.exec(value.trim());
  return match ? Number(match[1]) * (match[2] === "px" ? 1 : 16) : null;
};

/**
 * The width a query applies at and below when it is exactly one max-width (`(max-width: 768px)`,
 * `screen and (max-width: 48em)`, `(width <= 768px)`; for `@container` an optional name first),
 * else null.
 */
function maxWidthQuery(params: string, container: boolean): number | null {
  let text = params.trim().toLowerCase();
  if (container) text = text.replace(/^[a-z_][a-z0-9_-]*\s+(?=\()/, "");
  else text = text.replace(/^(?:only\s+)?(?:screen|all)\s+and\s+/, "");
  const match =
    /^\(\s*max-width\s*:\s*([^)]+?)\s*\)$/.exec(text) ??
    /^\(\s*(?:inline-size|width)\s*<=\s*([^)]+?)\s*\)$/.exec(text) ??
    (container ? /^\(\s*max-inline-size\s*:\s*([^)]+?)\s*\)$/.exec(text) : null);
  const width = match ? lengthInPixels(match[1]!) : null;
  return width === null || width < 1 ? null : Math.floor(width);
}

/** Whether a media query reads the viewport's width. */
const readsWidth = (params: string) => /(?:^|[\s(])(?:min-|max-)?width\b/i.test(params);

export function parseDeclarations(source: string): Declaration[] {
  if (!source.trim()) return [];
  const root = postcss.parse(`a{${source}}`);
  const rule = root.first;
  if (root.nodes.length !== 1 || rule?.type !== "rule") throw new Error("Invalid inline CSS.");
  return rule.nodes.filter((node): node is Declaration => node.type === "decl");
}

/** Values are kept faithful except where a host-rendered frame would reach outside itself. */
export function sanitizeDeclarationValue(
  property: string,
  value: string,
  remBase = 16,
): { value: string } | { reason: string } {
  const key = property.startsWith("--") ? property : property.toLowerCase();
  if (BLOCKED_PROPERTIES.has(key)) return { reason: `${property} is not supported` };
  const plain = plainDesignCssValue(value);
  if (plain === null) return { reason: `${property} has an unreadable value` };
  if (UNSAFE_VALUE.test(plain)) return { reason: `${property} uses an unsupported CSS function` };
  const withoutAssets = plain.replace(URL_PATTERN, (url, _quote: string, target: string) =>
    ALLOWED_URL.test(target.trim()) ? "" : url,
  );
  if (/url\(/i.test(withoutAssets))
    return {
      reason: `${property} loads an external resource; import it with design_import_asset`,
    };
  // rem would follow the app's own root font size once frames render in the host document.
  // Quoted strings (content, font names) are left as written.
  const converted = plain
    .split(/("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')/)
    .map((part, index) =>
      index % 2 === 1
        ? part
        : part.replace(
            /(-?\d*\.?\d+)rem\b/g,
            (_, amount: string) => `${Number((Number(amount) * remBase).toFixed(3))}px`,
          ),
    )
    .join("");
  return { value: converted };
}

function serialize(declarations: readonly CascadedDeclaration[]): string {
  return declarations
    .map(
      ({ property, value, important }) => `${property}:${value}${important ? " !important" : ""}`,
    )
    .join(";");
}

/** rem follows the root element's font-size, which html or :root rules may change. */
function rootFontSize(nodes: readonly ChildNode[], width: number, height: number): number | null {
  let size: number | null = null;
  for (const node of nodes) {
    if (node.type === "atrule") {
      const name = node.name.toLowerCase();
      if (name === "media" && evaluateMedia(node.params, width, height) !== true) continue;
      if (name !== "media" && name !== "supports" && name !== "layer") continue;
      size = rootFontSize(node.nodes ?? [], width, height) ?? size;
      continue;
    }
    if (node.type !== "rule") continue;
    if (!node.selectors.some((selector) => /^(?:html|:root)$/i.test(selector.trim()))) continue;
    for (const declaration of node.nodes)
      if (declaration.type === "decl" && declaration.prop.toLowerCase() === "font-size") {
        const match = /^([\d.]+)(px|%)$/.exec(declaration.value.trim());
        if (match) size = Number(match[1]) * (match[2] === "%" ? 0.16 : 1) || size;
      }
  }
  return size;
}

export type InlinedDesign = {
  layers: DesignLayerTree;
  /** Declarations matched by html, body and :root, applied to the frame itself. */
  frameDeclarations: string;
  /** What those rules change at each narrower width, from max-width queries, widest first. */
  frameBreakpointDeclarations: { width: number; style: string }[];
  /** The stylesheet's `@keyframes` rules, sanitized; a later rule of the same name wins. */
  keyframes: DesignKeyframes[];
  dropped: string[];
};

const COMBINATORS = new Set(["child", "descendant", "sibling", "adjacent", "parent"]);

/**
 * A `:hover` on the subject (`.button:hover`) or on an ancestor (`.card:hover .title`): `target`
 * matches the subject without it, `anchor` that ancestor. Null without a hover; a reason when
 * the canvas cannot keep it (inside :not(), twice, across siblings).
 */
function hoverSelector(
  selector: readonly Selector[],
): { target: Selector[]; anchor: Selector[] | null } | { reason: string } | null {
  const at = selector.flatMap((token, index) =>
    token.type === "pseudo" && token.name === "hover" ? [index] : [],
  );
  const nested = (tokens: readonly Selector[]): boolean =>
    tokens.some(
      (token) =>
        token.type === "pseudo" &&
        Array.isArray(token.data) &&
        (token.data as Selector[][]).some(
          (part) =>
            part.some((item) => item.type === "pseudo" && item.name === "hover") || nested(part),
        ),
    );
  if (at.length === 0)
    return nested(selector)
      ? { reason: "a :hover inside another pseudo-class cannot be kept" }
      : null;
  if (at.length > 1 || nested(selector))
    return { reason: "only one :hover per selector can be kept" };
  const index = at[0]!;
  const without = (tokens: readonly Selector[]): Selector[] => {
    const result: Selector[] = [];
    tokens.forEach((token, position) => {
      if (position === index) return;
      result.push(token);
    });
    // A bare `:hover` compound means any element.
    const compoundStart = (list: Selector[]) =>
      list.length === 0 || COMBINATORS.has(list.at(-1)!.type);
    const fixed: Selector[] = [];
    for (const token of result) {
      if (COMBINATORS.has(token.type) && compoundStart(fixed))
        fixed.push({ type: SelectorType.Universal, namespace: null });
      fixed.push(token);
    }
    if (compoundStart(fixed)) fixed.push({ type: SelectorType.Universal, namespace: null });
    return fixed;
  };
  const after = selector.slice(index + 1);
  const next = after.findIndex((token) => COMBINATORS.has(token.type));
  if (next === -1) return { target: without(selector), anchor: null };
  const combinators = after.filter((token) => COMBINATORS.has(token.type));
  if (combinators.some((token) => token.type !== "descendant" && token.type !== "child"))
    return { reason: "a :hover can restyle the hovered layer and its descendants only" };
  return {
    target: without(selector),
    anchor: without(selector.slice(0, index + 1 + next)),
  };
}

/** One `@keyframes` rule as stored: identifier name, offsets as percentages, safe declarations. */
function keyframesOf(
  at: AtRule,
  remBase: number,
  report: (message: string) => void,
): DesignKeyframes | null {
  const name = at.params.trim().replace(/^(["'])(.*)\1$/, "$2");
  if (!isDesignKeyframesName(name)) {
    report(
      `Dropped @${at.name} ${at.params.trim()}: name it with a plain identifier (letters, digits, - and _) that is not an animation keyword`,
    );
    return null;
  }
  const steps: DesignKeyframes["steps"][number][] = [];
  for (const node of at.nodes ?? []) {
    if (node.type !== "rule") continue;
    const offsets = node.selectors.map((selector) => {
      const text = selector.trim().toLowerCase();
      if (text === "from") return "0%";
      if (text === "to") return "100%";
      const match = /^(\d+(?:\.\d+)?)%$/.exec(text);
      if (!match || Number(match[1]) > 100) return null;
      return `${Number(Number(match[1]).toFixed(3))}%`;
    });
    if (offsets.some((offset) => offset === null) || offsets.length > 10) {
      report(`Dropped step "${node.selector}" in @keyframes ${name}: use from, to or 0%–100%`);
      continue;
    }
    const declarations: string[] = [];
    for (const declaration of node.nodes) {
      if (declaration.type !== "decl") continue;
      const property = declaration.prop.startsWith("--")
        ? declaration.prop
        : declaration.prop.toLowerCase();
      if (
        (property.startsWith("animation") && property !== "animation-timing-function") ||
        property.startsWith("transition") ||
        declaration.important
      ) {
        report(`Dropped ${declaration.prop} in @keyframes ${name}: it has no effect in a keyframe`);
        continue;
      }
      const safe = sanitizeDeclarationValue(declaration.prop, declaration.value, remBase);
      if ("reason" in safe) {
        report(`Dropped ${declaration.prop} in @keyframes ${name}: ${safe.reason}`);
        continue;
      }
      declarations.push(`${declaration.prop}:${safe.value}`);
    }
    const style = declarations.join(";");
    if (style.length > 4096) {
      report(`Dropped step "${node.selector}" in @keyframes ${name}: over 4 KiB of declarations`);
      continue;
    }
    steps.push({ offsets: offsets.join(","), style });
  }
  if (steps.length > DESIGN_KEYFRAMES_MAX_STEPS) {
    report(`Dropped @keyframes ${name}: more than ${DESIGN_KEYFRAMES_MAX_STEPS} steps`);
    return null;
  }
  if (steps.length === 0) {
    report(`Dropped @keyframes ${name}: it has no steps`);
    return null;
  }
  return { name, steps };
}

/**
 * Keyframes from a stylesheet of `@keyframes` rules only (`set_keyframes`). Anything else is
 * reported, as it has no place there.
 */
export function parseDesignKeyframes(css: string): {
  keyframes: DesignKeyframes[];
  dropped: string[];
} {
  const dropped: string[] = [];
  const report = (message: string) => {
    if (!dropped.includes(message) && dropped.length < MAX_REPORTED) dropped.push(message);
  };
  let sheet: postcss.Root;
  try {
    sheet = postcss.parse(css);
  } catch (error) {
    throw new Error(`Invalid CSS: ${error instanceof Error ? error.message : String(error)}`, {
      cause: error,
    });
  }
  let keyframes: DesignKeyframes[] = [];
  for (const node of sheet.nodes) {
    if (node.type === "comment") continue;
    if (node.type === "atrule" && node.name.toLowerCase().endsWith("keyframes")) {
      const rule = keyframesOf(node, 16, report);
      if (rule) keyframes = mergeDesignKeyframes(keyframes, [rule]);
    } else
      report(
        "Ignored a rule that is not @keyframes in set_keyframes css; style layers with set_styles",
      );
  }
  return { keyframes: limitKeyframes(keyframes, report), dropped };
}

function limitKeyframes(keyframes: DesignKeyframes[], report: (message: string) => void) {
  if (keyframes.length <= DESIGN_FRAME_MAX_KEYFRAMES) return keyframes;
  report(`Dropped keyframes past the first ${DESIGN_FRAME_MAX_KEYFRAMES} rules`);
  return keyframes.slice(0, DESIGN_FRAME_MAX_KEYFRAMES);
}

/**
 * Resolve the cascade for the given forest. Normal inline declarations beat stylesheet rules,
 * important rules beat normal inline declarations, and important inline declarations win.
 * Form controls are then drawn as plain layers from their resolved styles.
 */
export function inlineDesignStyles(input: {
  layers: DesignLayerTree;
  css: string;
  width: number;
  height: number;
  /**
   * The tag the HTML used for layers stored under a neutral tag (`time` stored as `span`):
   * selectors match that tag, as they would in the HTML the design was written in.
   */
  sourceTags?: ReadonlyMap<string, string>;
  /** The frame's breakpoint widths: media queries that would differ there are reported. */
  breakpoints?: readonly number[];
}): InlinedDesign {
  const dropped: string[] = [];
  const report = (message: string) => {
    if (!dropped.includes(message) && dropped.length < MAX_REPORTED) dropped.push(message);
  };
  const nodes = new Map(input.layers.nodes.map((node) => [node.id, node]));
  const document: DocumentNode = { kind: "document", children: [] };
  const html: ElementNode = {
    kind: "element",
    tag: "html",
    attributes: {},
    children: [],
    parent: document,
    id: null,
  };
  const body: ElementNode = {
    kind: "element",
    tag: "body",
    attributes: {},
    children: [],
    parent: html,
    id: null,
  };
  document.children.push(html);
  html.children.push(body);
  const elements: ElementNode[] = [html, body];
  const byId = new Map<string, ElementNode>();
  const build = (id: string, parent: ElementNode): LayerNode => {
    const layer = nodes.get(id)!;
    if (layer.type === "text") return { kind: "text", text: layer.text, parent };
    const element: ElementNode = {
      kind: "element",
      tag: input.sourceTags?.get(layer.id) ?? layer.tag,
      attributes: layer.attributes,
      children: [],
      parent,
      id: layer.id,
    };
    elements.push(element);
    byId.set(layer.id, element);
    element.children = layer.children.map((child) => build(child, element));
    return element;
  };
  body.children = input.layers.roots.map((id) => build(id, body)) as ElementNode[];

  const matched = new Map<ElementNode, CascadedDeclaration[]>();
  const hovered = new Map<
    ElementNode,
    { self: CascadedDeclaration[]; group: CascadedDeclaration[] }
  >();
  const anchors = new Set<ElementNode>();
  /** Widths narrower than the frame that max-width rules apply at, widest first once sorted. */
  const tiers = new Set<number>();
  let keyframes: DesignKeyframes[] = [];
  let order = 0;
  let remBase = 16;

  /** A `:hover` rule: its declarations wait on the layers it reaches, as hover styles. */
  const applyHoverRule = (
    selectorText: string,
    hover: { target: Selector[]; anchor: Selector[] | null },
    specificity: number,
    declarations: readonly Declaration[],
  ) => {
    let target: (node: AnyNode) => boolean;
    let anchor: ((node: AnyNode) => boolean) | null = null;
    try {
      target = compile<AnyNode, ElementNode>([hover.target], { adapter });
      if (hover.anchor) anchor = compile<AnyNode, ElementNode>([hover.anchor], { adapter });
    } catch {
      report(`Dropped "${selectorText}": unsupported selector`);
      return;
    }
    for (const element of elements) {
      if (element.id === null || !target(element)) continue;
      if (anchor) {
        let found: ElementNode | null = null;
        for (let parent = element.parent; parent.kind === "element"; parent = parent.parent)
          if (anchor(parent)) {
            found = parent;
            break;
          }
        if (!found || found.id === null) continue;
        anchors.add(found);
      }
      const entry = hovered.get(element) ?? { self: [], group: [] };
      hovered.set(element, entry);
      for (const declaration of declarations) {
        const safe = sanitizeDeclarationValue(declaration.prop, declaration.value, remBase);
        if ("reason" in safe) {
          report(`Dropped ${declaration.prop} in "${selectorText}": ${safe.reason}`);
          continue;
        }
        (anchor ? entry.group : entry.self).push({
          property: declaration.prop,
          value: safe.value,
          important: declaration.important === true,
          specificity,
          order: order++,
          below: Infinity,
        });
      }
    }
  };

  const applyRule = (rule: Rule, below: number) => {
    const declarations = rule.nodes.filter((node): node is Declaration => node.type === "decl");
    for (const selectorText of rule.selectors) {
      let parsed: Selector[][];
      try {
        parsed = parseSelector(selectorText);
      } catch {
        report(`Dropped "${selectorText}": invalid selector`);
        continue;
      }
      for (const selector of parsed) {
        const hover = hoverSelector(selector);
        const reason =
          hover && "reason" in hover ? hover.reason : unsupportedReason(selector, hover !== null);
        if (reason) {
          report(
            `Dropped "${selectorText}": ${reason}; express it as real layers or inline styles`,
          );
          continue;
        }
        const specificity = specificityOf(selector);
        if (hover && "target" in hover) {
          if (below !== Infinity) {
            report(
              `Dropped "${selectorText}" under a ${below}px max-width query: a hover state is the same at every width`,
            );
            continue;
          }
          applyHoverRule(selectorText, hover, specificity, declarations);
          continue;
        }
        let test: (node: AnyNode) => boolean;
        try {
          test = compile<AnyNode, ElementNode>([selector], { adapter });
        } catch {
          report(`Dropped "${selectorText}": unsupported selector`);
          continue;
        }
        for (const element of elements) {
          if (!test(element)) continue;
          const list = matched.get(element) ?? [];
          matched.set(element, list);
          for (const declaration of declarations) {
            const safe = sanitizeDeclarationValue(declaration.prop, declaration.value, remBase);
            if ("reason" in safe) {
              report(`Dropped ${declaration.prop} in "${selectorText}": ${safe.reason}`);
              continue;
            }
            list.push({
              property: declaration.prop,
              value: safe.value,
              important: declaration.important === true,
              specificity,
              order: order++,
              below,
            });
          }
        }
      }
    }
  };
  const visit = (children: readonly ChildNode[], below: number) => {
    for (const node of children) {
      if (node.type === "rule") applyRule(node, below);
      else if (node.type === "atrule") {
        const at = node as AtRule;
        const name = at.name.toLowerCase();
        const maxWidth =
          name === "media" || name === "container"
            ? maxWidthQuery(at.params, name === "container")
            : null;
        if (maxWidth !== null) {
          // Desktop-first: the frame's width is the base, narrower widths are overrides.
          if (maxWidth >= input.width) visit(at.nodes ?? [], below);
          else {
            const narrowest = Math.min(below, maxWidth);
            tiers.add(narrowest);
            visit(at.nodes ?? [], narrowest);
          }
        } else if (name === "container")
          report(
            `Dropped @container ${at.params}: only a single (max-width: Npx) query becomes a breakpoint override`,
          );
        else if (name === "media") {
          const result = evaluateMedia(at.params, input.width, input.height);
          if (result === null)
            report(`Dropped @media ${at.params}: cannot be evaluated for a fixed frame`);
          else {
            if (
              readsWidth(at.params) &&
              (input.breakpoints ?? []).some(
                (width) => evaluateMedia(at.params, width, input.height) !== result,
              )
            )
              report(
                `@media ${at.params} was ${result ? "applied" : "left out"} as at the frame's ${input.width}px width at every breakpoint; write desktop-first @media (max-width: Npx) rules for narrower widths`,
              );
            if (result) visit(at.nodes ?? [], below);
          }
        } else if (name === "supports" || name === "layer") visit(at.nodes ?? [], below);
        else if (name === "font-face")
          report("Dropped @font-face: use design_add_font or design_import_asset");
        else if (name === "import")
          report("Dropped @import: frames cannot load external stylesheets");
        else if (name === "keyframes" || name.endsWith("keyframes")) {
          const rule = keyframesOf(at, remBase, report);
          if (rule) keyframes = mergeDesignKeyframes(keyframes, [rule]);
        } else if (name !== "charset")
          report(`Dropped @${at.name}: not supported in static frames`);
      }
    }
  };
  if (input.css.trim()) {
    let sheet: postcss.Root;
    try {
      sheet = postcss.parse(input.css);
    } catch (error) {
      throw new Error(`Invalid CSS: ${error instanceof Error ? error.message : String(error)}`, {
        cause: error,
      });
    }
    remBase = rootFontSize(sheet.nodes, input.width, input.height) ?? 16;
    visit(sheet.nodes, Infinity);
  }
  const widths = [...tiers].toSorted((a, b) => b - a);

  /** The element's effective declarations where the frame renders at `width`. */
  const resolve = (
    element: ElementNode,
    own: readonly CascadedDeclaration[],
    width: number,
  ): Map<string, CascadedDeclaration> => {
    const fromRules = (matched.get(element) ?? [])
      .filter((item) => width <= item.below)
      .toSorted((a, b) => a.specificity - b.specificity || a.order - b.order);
    const ordered = [
      ...fromRules.filter((item) => !item.important),
      ...own.filter((item) => !item.important),
      ...fromRules.filter((item) => item.important),
      ...own.filter((item) => item.important),
    ];
    // Later declarations of the same property win; keep only the effective one.
    const last = new Map<string, CascadedDeclaration>();
    for (const item of ordered) {
      const key = item.property.startsWith("--") ? item.property : item.property.toLowerCase();
      last.delete(key);
      last.set(key, item);
    }
    return last;
  };
  /**
   * The element's style at the frame's width, and what changes at each narrower max-width
   * (only declarations that differ from the next wider width, so overrides stay small).
   */
  const cascade = (element: ElementNode, inline: string) => {
    const own: CascadedDeclaration[] = [];
    for (const declaration of parseDeclarations(inline)) {
      const safe = sanitizeDeclarationValue(declaration.prop, declaration.value, remBase);
      if ("reason" in safe) {
        report(`Dropped inline ${declaration.prop}: ${safe.reason}`);
        continue;
      }
      own.push({
        property: declaration.prop,
        value: safe.value,
        important: declaration.important === true,
        specificity: Number.MAX_SAFE_INTEGER,
        order: order++,
        below: Infinity,
      });
    }
    let previous = resolve(element, own, input.width);
    const style = serialize([...previous.values()]);
    const overrides = new Map<number, string>();
    if (matched.get(element)?.some((item) => item.below !== Infinity))
      for (const width of widths) {
        const current = resolve(element, own, width);
        const changed = [...current].filter(([key, item]) => {
          const wider = previous.get(key);
          return wider === undefined || serialize([wider]) !== serialize([item]);
        });
        if (changed.length > 0) overrides.set(width, serialize(changed.map(([, item]) => item)));
        previous = current;
      }
    return { style, overrides };
  };

  const layers: DesignLayerTree = {
    roots: input.layers.roots,
    nodes: input.layers.nodes.map((layer) => {
      if (layer.type === "text") return layer;
      const element = byId.get(layer.id)!;
      const { style, overrides } = cascade(element, layer.attributes.style ?? "");
      const { style: _previous, ...attributes } = layer.attributes;
      const motion = hoverAttributes(
        attributes,
        hovered.get(element),
        anchors.has(element),
        (from, written) => cascadeHover(from, written, remBase, report),
      );
      const sized = breakpointAttributes(motion, overrides, (written, width) =>
        cascadeHover([], written, remBase, report, `${width}px breakpoint`),
      );
      return { ...layer, attributes: style ? { ...sized, style } : sized };
    }),
  };
  const root = [cascade(html, ""), cascade(body, "")];
  const frameDeclarations = root
    .map((item) => item.style)
    .filter(Boolean)
    .join(";");
  return {
    layers: drawFormControls(layers, frameDeclarations),
    frameDeclarations,
    frameBreakpointDeclarations: widths.flatMap((width) => {
      const style = root
        .flatMap((item) => item.overrides.get(width) ?? [])
        .filter(Boolean)
        .join(";");
      return style ? [{ width, style }] : [];
    }),
    keyframes: limitKeyframes(keyframes, report),
    dropped,
  };
}

/**
 * A layer's hover attributes: the hover rules that reached it under the ones written on the
 * layer itself (as inline styles beat rules), every value through the same sanitizer. An
 * anchor of a `.group:hover .x` rule is marked as a hover group.
 */
function hoverAttributes(
  attributes: Readonly<Record<string, string>>,
  rules: { self: CascadedDeclaration[]; group: CascadedDeclaration[] } | undefined,
  anchor: boolean,
  cascade: (fromRules: readonly CascadedDeclaration[], written: string) => string,
): Record<string, string> {
  const result = { ...attributes };
  const lists = {
    [DESIGN_HOVER_STYLE_ATTRIBUTE]: rules?.self ?? [],
    [DESIGN_GROUP_HOVER_STYLE_ATTRIBUTE]: rules?.group ?? [],
  };
  for (const name of DESIGN_HOVER_STYLE_ATTRIBUTES) {
    const written = attributes[name];
    if (written === undefined && lists[name].length === 0) continue;
    const style = cascade(lists[name], written ?? "");
    if (style) result[name] = style;
    else delete result[name];
  }
  if (anchor) result[DESIGN_HOVER_GROUP_ATTRIBUTE] = "";
  return result;
}

/**
 * A layer's breakpoint overrides: what max-width rules change at each width, under the
 * overrides written on the layer itself (as inline styles beat rules), each value sanitized.
 */
function breakpointAttributes(
  attributes: Readonly<Record<string, string>>,
  fromRules: ReadonlyMap<number, string>,
  sanitize: (written: string, width: number) => string,
): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [name, value] of Object.entries(attributes))
    if (designBreakpointWidthOfAttribute(name) === null) result[name] = value;
  const names = new Set([
    ...[...fromRules.keys()].map(designBreakpointStyleAttribute),
    ...Object.keys(attributes).filter((name) => designBreakpointWidthOfAttribute(name) !== null),
  ]);
  for (const name of names) {
    const width = designBreakpointWidthOfAttribute(name)!;
    const style = sanitize(
      [fromRules.get(width), attributes[name]].filter((part) => part?.trim()).join(";"),
      width,
    );
    if (style) result[name] = style;
  }
  return result;
}

function cascadeHover(
  fromRules: readonly CascadedDeclaration[],
  written: string,
  remBase: number,
  report: (message: string) => void,
  /** What the attribute is, as reports name it. */
  what = "hover",
): string {
  const own: CascadedDeclaration[] = [];
  let declarations: Declaration[] = [];
  try {
    declarations = parseDeclarations(written);
  } catch {
    report(`Dropped a ${what} style that is not valid inline CSS`);
  }
  for (const declaration of declarations) {
    const safe = sanitizeDeclarationValue(declaration.prop, declaration.value, remBase);
    if ("reason" in safe) {
      report(`Dropped ${what} ${declaration.prop}: ${safe.reason}`);
      continue;
    }
    own.push({
      property: declaration.prop,
      value: safe.value,
      important: false,
      specificity: 0,
      order: 0,
      below: Infinity,
    });
  }
  const last = new Map<string, CascadedDeclaration>();
  for (const item of [
    ...fromRules.toSorted((a, b) => a.specificity - b.specificity || a.order - b.order),
    ...own,
  ]) {
    const key = item.property.startsWith("--") ? item.property : item.property.toLowerCase();
    last.delete(key);
    last.set(key, { ...item, important: false });
  }
  return serialize([...last.values()]);
}
