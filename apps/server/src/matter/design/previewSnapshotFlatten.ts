import type {
  PreviewSnapshot,
  PreviewSnapshotElement,
  PreviewSnapshotNode,
} from "@t3tools/contracts/matterDesign/previewSnapshot";
import { DESIGN_HTML_TAGS } from "@t3tools/shared/matterDesign/designCanvasLayers";
import { parseDeclarations } from "./designCanvasInline.ts";

/**
 * "Snapshot to canvas", step two: the captured page (untrusted, see previewSnapshotCapture.ts)
 * becomes inline-styled HTML for the canvas import, which sanitizes it like any agent HTML.
 * Pure, so it is tested on fixtures: style filtering and pruning, sizes, positions, images to
 * asset references, and the byte and layer budgets that keep the frame within canvas limits.
 */

/** Leaves room under the canvas's 192 KiB frame limit for what the import adds. */
export const SNAPSHOT_HTML_BUDGET = 176 * 1024;
/** Under the canvas's 3000 layers; form controls become several layers each. */
export const SNAPSHOT_LAYER_BUDGET = 2600;
const MAX_DEPTH = 60;
const MAX_VALUE = 2000;
const FRAME_STYLE_PROPERTIES = [
  "background-color",
  "background-image",
  "background-size",
  "background-position",
  "background-repeat",
];

/** What the canvas keeps from a computed style; everything else is dropped and counted. */
const ALLOWED = new Set(
  "color font-family font-size font-style font-weight font-variant-numeric font-feature-settings line-height letter-spacing word-spacing text-align text-transform text-indent text-shadow white-space word-break overflow-wrap list-style-type list-style-position border-collapse border-spacing display position top right bottom left z-index float clear box-sizing width height min-width min-height max-width max-height margin-top margin-right margin-bottom margin-left padding-top padding-right padding-bottom padding-left overflow-x overflow-y flex-direction flex-wrap justify-content align-items align-content align-self justify-items justify-self flex-grow flex-shrink flex-basis order row-gap column-gap grid-template-columns grid-template-rows grid-template-areas grid-auto-flow grid-auto-columns grid-auto-rows grid-column-start grid-column-end grid-row-start grid-row-end vertical-align object-fit object-position aspect-ratio background-color background-image background-size background-position background-repeat background-clip border-top-width border-right-width border-bottom-width border-left-width border-top-style border-right-style border-bottom-style border-left-style border-top-color border-right-color border-bottom-color border-left-color border-top-left-radius border-top-right-radius border-bottom-right-radius border-bottom-left-radius box-shadow opacity transform transform-origin filter backdrop-filter mix-blend-mode clip-path text-decoration-line text-decoration-color text-decoration-style text-decoration-thickness text-underline-offset text-overflow -webkit-line-clamp -webkit-box-orient table-layout".split(
    " ",
  ),
);

/**
 * Initial values no browser stylesheet changes for any tag the canvas keeps, so leaving them out
 * changes nothing. Margins, padding, borders, fonts and display are not here: a tag's own
 * default (an h1's margin, a th's weight) differs, and the capture already left out those.
 */
const INITIAL: Readonly<Record<string, readonly string[]>> = {
  opacity: ["1"],
  transform: ["none"],
  filter: ["none"],
  "backdrop-filter": ["none"],
  "box-shadow": ["none"],
  "text-shadow": ["none"],
  "background-image": ["none"],
  "z-index": ["auto"],
  top: ["auto"],
  right: ["auto"],
  bottom: ["auto"],
  left: ["auto"],
  "min-width": ["auto"],
  "min-height": ["auto"],
  "max-width": ["none"],
  "max-height": ["none"],
  "flex-grow": ["0"],
  "flex-shrink": ["1"],
  "flex-basis": ["auto"],
  order: ["0"],
  float: ["none"],
  clear: ["none"],
  "mix-blend-mode": ["normal"],
  "clip-path": ["none"],
  "letter-spacing": ["normal"],
  "word-spacing": ["0px"],
  "word-break": ["normal"],
  "overflow-wrap": ["normal"],
  "object-fit": ["fill"],
  "object-position": ["50% 50%"],
  "row-gap": ["normal"],
  "column-gap": ["normal"],
  "grid-template-columns": ["none"],
  "grid-template-rows": ["none"],
  "grid-template-areas": ["none"],
  "grid-auto-flow": ["row"],
  "grid-auto-columns": ["auto"],
  "grid-auto-rows": ["auto"],
  "grid-column-start": ["auto"],
  "grid-column-end": ["auto"],
  "grid-row-start": ["auto"],
  "grid-row-end": ["auto"],
  "align-self": ["auto"],
  "justify-self": ["auto"],
  "justify-items": ["normal", "legacy"],
  "align-items": ["normal"],
  "align-content": ["normal"],
  "justify-content": ["normal"],
  "flex-direction": ["row"],
  "flex-wrap": ["nowrap"],
  "text-overflow": ["clip"],
  "aspect-ratio": ["auto"],
  "-webkit-line-clamp": ["none"],
  "text-decoration-thickness": ["auto"],
  "text-underline-offset": ["auto"],
  "font-variant-numeric": ["normal"],
  "font-feature-settings": ["normal"],
  "text-indent": ["0px"],
  "table-layout": ["auto"],
};

const SIDES = ["top", "right", "bottom", "left"] as const;
const CORNERS = ["top-left", "top-right", "bottom-right", "bottom-left"] as const;
const BACKGROUND_DETAILS = [
  "background-size",
  "background-position",
  "background-repeat",
  "background-clip",
];
const REPLACED = new Set(["img", "svg", "input", "textarea", "select", "hr", "progress", "meter"]);
const CONTROLS = new Set(["input", "textarea", "select", "button"]);
const VOID_TAGS = new Set(["img", "input", "br", "hr", "col"]);
/** Never drawn, whatever the capture sent: their content would otherwise show as text. */
const REMOVED_TAGS = new Set(
  "script style noscript template iframe frame frameset object embed head meta link title base".split(
    " ",
  ),
);
/** Tags the canvas has no layer for that a browser lays out as blocks. */
const BLOCK_SOURCE_TAGS = new Set(
  "html body address center fieldset legend form dialog search hgroup menu dir listing xmp plaintext".split(
    " ",
  ),
);
/** A tag's display when the capture left it out (it equals the tag's own default). */
const DEFAULT_DISPLAY: Readonly<Record<string, string>> = {
  ...Object.fromEntries(
    "div p h1 h2 h3 h4 h5 h6 main section article header footer nav aside ul ol dl dt dd blockquote pre figure figcaption form fieldset details summary address center html body hr legend dialog menu dir"
      .split(" ")
      .map((tag) => [tag, "block"]),
  ),
  li: "list-item",
  table: "table",
  tr: "table-row",
  td: "table-cell",
  th: "table-cell",
  thead: "table-header-group",
  tbody: "table-row-group",
  tfoot: "table-footer-group",
  caption: "table-caption",
  button: "inline-block",
  input: "inline-block",
  select: "inline-block",
  textarea: "inline-block",
};
const ATTRIBUTES = new Set(
  "alt type placeholder colspan rowspan role aria-label min max step value checked selected disabled".split(
    " ",
  ),
);
const URL_IN_VALUE = /url\(/i;
const SNAPSHOT_IMAGE = /^url\(\s*["']?snapshot-image:([a-zA-Z0-9_-]{1,40})["']?\s*\)$/;

export type FlattenedPreviewSnapshot = {
  /** Inline-styled HTML of the page, for the canvas import. */
  html: string;
  /** The frame's own fill: the page canvas's background. */
  frameStyle: string;
  width: number;
  height: number;
  title: string;
  /** Snapshot image IDs the HTML references. */
  imageIds: string[];
  /** Font families the page's text uses, first family of each stack. */
  fonts: string[];
  dropped: string[];
  truncated: boolean;
};

type Style = Map<string, string>;
type Parent = {
  display: string;
  direction: string;
  alignItems: string;
  /** Width inside padding and border, or null where the box is unknown. */
  contentWidth: number | null;
};

const px = (value: string | undefined) => {
  const match = /^(-?\d*\.?\d+)px$/.exec(value?.trim() ?? "");
  return match ? Number(match[1]) : 0;
};
const escapeText = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const escapeAttribute = (text: string) => escapeText(text).replace(/"/g, "&quot;");
const serialize = (style: Style) =>
  [...style].map(([property, value]) => `${property}:${value}`).join(";");

/** Splits a list value at its top-level commas (inside no parentheses or quotes). */
function splitLayers(value: string): string[] {
  const layers: string[] = [];
  let depth = 0;
  let quote: string | null = null;
  let start = 0;
  for (let index = 0; index < value.length; index++) {
    const char = value[index]!;
    if (quote) {
      if (char === "\\") index++;
      else if (char === quote) quote = null;
    } else if (char === '"' || char === "'") quote = char;
    else if (char === "(") depth++;
    else if (char === ")") depth = Math.max(0, depth - 1);
    else if (char === "," && depth === 0) {
      layers.push(value.slice(start, index).trim());
      start = index + 1;
    }
  }
  layers.push(value.slice(start).trim());
  return layers;
}

/** A value the canvas parses as exactly this one declaration, or null. */
function validValue(property: string, value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > MAX_VALUE || /[<>{}]/.test(trimmed)) return null;
  try {
    const parsed = parseDeclarations(`${property}:${trimmed}`);
    return parsed.length === 1 && parsed[0]!.prop === property && parsed[0]!.value === trimmed
      ? trimmed
      : null;
  } catch {
    return null;
  }
}

function firstFamily(stack: string): string | null {
  const match = /^\s*(?:"([^"]+)"|'([^']+)'|([^,]+))/.exec(stack);
  const family = (match?.[1] ?? match?.[2] ?? match?.[3] ?? "").trim();
  return family || null;
}

/** All four sides present collapse into the shorthand, in the first longhand's place. */
function collapse(style: Style, shorthand: string, longhands: readonly string[]) {
  const values = longhands.map((property) => style.get(property));
  if (values.some((value) => value === undefined)) return;
  // An elliptical corner ("4px 8px") has no place in the radius shorthand's simple form.
  if (shorthand === "border-radius" && values.some((value) => value!.includes(" "))) return;
  const [top, right, bottom, left] = values as [string, string, string, string];
  const short =
    top === right && top === bottom && top === left
      ? top
      : top === bottom && right === left
        ? `${top} ${right}`
        : `${top} ${right} ${bottom} ${left}`;
  const entries = [...style].filter(([property]) => !longhands.includes(property));
  const at = [...style.keys()].indexOf(longhands[0]!);
  entries.splice(Math.min(at, entries.length), 0, [shorthand, short]);
  style.clear();
  for (const [property, value] of entries) style.set(property, value);
}

export function flattenPreviewSnapshot(
  snapshot: PreviewSnapshot,
  options: {
    /** Snapshot image ID → work asset ID, for the images that were stored. */
    readonly assetIds: ReadonlyMap<string, string>;
    readonly maxBytes?: number;
    readonly maxLayers?: number;
  },
): FlattenedPreviewSnapshot {
  const maxBytes = options.maxBytes ?? SNAPSHOT_HTML_BUDGET;
  const maxLayers = options.maxLayers ?? SNAPSHOT_LAYER_BUDGET;
  const width = Math.min(4096, Math.max(16, Math.round(snapshot.viewport.width)));
  const height = Math.min(16384, Math.max(16, Math.round(snapshot.viewport.height)));
  const counted = new Map<string, number>();
  const count = (line: string) => counted.set(line, (counted.get(line) ?? 0) + 1);
  const unkept = new Set<string>();
  const fonts: string[] = [];
  const imageIds = new Set<string>();
  let bytes = 0;
  let layers = 0;
  /** Bytes of the closing tags still owed, so a cut page still ends within the budget. */
  let closing = 0;
  const full = (extra = 0) => bytes + closing + extra > maxBytes * 0.92 || layers > maxLayers - 40;
  let truncated = snapshot.truncated;
  const parts: string[] = [];
  const hoisted: PreviewSnapshotElement[] = [];

  const addFont = (family: string | null) => {
    if (!family || fonts.includes(family) || fonts.length >= 32) return;
    if (
      /^(?:serif|sans-serif|monospace|cursive|fantasy|system-ui|ui-[a-z-]+|-apple-system|blinkmacsystemfont|emoji|math)$/i.test(
        family,
      )
    )
      return;
    fonts.push(family);
  };

  /** Rewrites background layers to stored assets; unreadable images and other URLs go. */
  const backgroundImage = (value: string): string | null => {
    const kept = splitLayers(value).filter((layer) => {
      if (!URL_IN_VALUE.test(layer)) return true;
      const match = SNAPSHOT_IMAGE.exec(layer);
      const asset = match ? options.assetIds.get(match[1]!) : undefined;
      if (asset === undefined) {
        if (!match || match[1] === "missing")
          count("background images that point outside the page");
        return false;
      }
      imageIds.add(match![1]!);
      return true;
    });
    if (kept.length === 0) return null;
    return kept
      .map((layer) => {
        const match = SNAPSHOT_IMAGE.exec(layer);
        return match ? `url(matter-asset:${options.assetIds.get(match[1]!)})` : layer;
      })
      .join(", ");
  };

  /** The canvas's declarations for one element, before sizes. */
  const cleanStyle = (raw: PreviewSnapshotElement["style"]): Style => {
    const style: Style = new Map();
    for (const [property, value] of Object.entries(raw ?? {})) {
      if (!ALLOWED.has(property)) {
        if (unkept.size < 12) unkept.add(property.slice(0, 40));
        continue;
      }
      if (INITIAL[property]?.includes(value.trim())) continue;
      let next: string | null = value;
      if (property === "background-image") next = backgroundImage(value);
      else if (URL_IN_VALUE.test(value)) {
        count(`${property} values that load a resource`);
        next = null;
      }
      const valid = next === null ? null : validValue(property, next);
      if (next !== null && valid === null)
        count(`CSS values the canvas cannot parse (${property})`);
      if (valid !== null) style.set(property, valid);
    }
    for (const side of SIDES) {
      const width = style.get(`border-${side}-width`);
      const lineStyle = style.get(`border-${side}-style`);
      if (
        (width === undefined || width === "0px") &&
        (lineStyle === undefined || lineStyle === "none")
      )
        style.delete(`border-${side}-color`);
    }
    if (!style.has("background-image"))
      for (const property of BACKGROUND_DETAILS) style.delete(property);
    if (!style.has("transform")) style.delete("transform-origin");
    const decoration = style.get("text-decoration-line");
    if (decoration === undefined || decoration === "none") {
      style.delete("text-decoration-color");
      style.delete("text-decoration-style");
    }
    if (style.get("display") !== "-webkit-box") {
      style.delete("-webkit-line-clamp");
      style.delete("-webkit-box-orient");
    }
    // Frames lay out border-box everywhere; a page's content-box has to say so.
    const sizing = style.get("box-sizing") ?? "content-box";
    if (sizing === "border-box") style.delete("box-sizing");
    else style.set("box-sizing", sizing);
    return style;
  };

  const displayOf = (tag: string, style: Style) =>
    style.get("display") ?? DEFAULT_DISPLAY[tag] ?? "inline";

  const outputTag = (tag: string, display: string) => {
    if (tag === "svg" || (DESIGN_HTML_TAGS.has(tag) && tag !== "html" && tag !== "body"))
      return tag;
    if (BLOCK_SOURCE_TAGS.has(tag)) return "div";
    return /^inline|^contents$/.test(display) ? "span" : "div";
  };

  /** Keeps a width or height only where the page set one, judged from the box it drew. */
  const applySizes = (node: PreviewSnapshotElement, style: Style, parent: Parent) => {
    const display = displayOf(node.tag, style);
    const position = style.get("position") ?? "static";
    for (const property of ["width", "height"])
      if (style.get(property) === "auto") style.delete(property);
    if (REPLACED.has(node.tag) || node.image !== undefined) return;
    if (display === "inline" || display === "contents") {
      style.delete("width");
      style.delete("height");
      return;
    }
    if (position === "absolute" || position === "fixed" || !node.rect) return;
    const rect = node.rect;
    const blockLevel = /^(?:block|flow-root|list-item|flex|grid)$/.test(display);
    const stretches =
      /^(?:block|flow-root|list-item)$/.test(parent.display) ||
      (/flex$/.test(parent.display) &&
        /^column/.test(parent.direction) &&
        /^(?:normal|stretch)$/.test(style.get("align-self") ?? parent.alignItems));
    const margins = px(style.get("margin-left")) + px(style.get("margin-right"));
    if (
      blockLevel &&
      stretches &&
      !style.has("float") &&
      parent.contentWidth !== null &&
      Math.abs(rect.width + margins - parent.contentWidth) <= 1
    )
      style.delete("width");
    const clips = [style.get("overflow-x"), style.get("overflow-y")].some(
      (value) => value !== undefined && value !== "visible",
    );
    const content = node.contentHeight;
    if (!clips && content !== undefined && rect.height <= content + 1.5) style.delete("height");
  };

  const contentWidthOf = (node: PreviewSnapshotElement, style: Style): number | null => {
    if (!node.rect) return null;
    let inner = node.rect.width;
    for (const side of ["left", "right"]) {
      inner -= px(style.get(`padding-${side}`));
      inner -= px(style.get(`border-${side}-width`));
    }
    return inner;
  };

  const spacerHtml = (node: PreviewSnapshotElement) => {
    if (!node.rect) return "";
    const style = node.style ?? {};
    const position = style.position;
    if (position === "absolute" || position === "fixed") return "";
    const display = style.display ?? DEFAULT_DISPLAY[node.tag] ?? "inline";
    const declarations = [
      `display:${/^inline/.test(display) ? "inline-block" : "block"}`,
      `width:${node.rect.width}px`,
      `height:${node.rect.height}px`,
      "flex-shrink:0",
    ];
    for (const side of SIDES) {
      const margin = style[`margin-${side}`];
      if (margin && validValue(`margin-${side}`, margin))
        declarations.push(`margin-${side}:${margin}`);
    }
    return `<div style="${escapeAttribute(declarations.join(";"))}"></div>`;
  };

  const emit = (html: string, layerCount: number) => {
    parts.push(html);
    bytes += html.length;
    layers += layerCount;
  };

  const element = (node: PreviewSnapshotElement, parent: Parent, depth: number, root = false) => {
    if (REMOVED_TAGS.has(node.tag)) return;
    if (node.layout === "fixed" && !root) {
      hoisted.push(node);
      return;
    }
    const overBudget = full() || depth > MAX_DEPTH;
    if (node.layout === "spacer" || overBudget) {
      if (overBudget && node.layout !== "spacer") truncated = true;
      const spacer = spacerHtml(node);
      if (bytes + closing + spacer.length <= maxBytes && layers < maxLayers) emit(spacer, 1);
      return;
    }
    const style = cleanStyle(node.style);
    const display = displayOf(node.tag, style);
    if (node.layout === "fixed") {
      // A fixed element is drawn where the viewport showed it, above the scrolled page.
      for (const property of [
        "position",
        "top",
        "right",
        "bottom",
        "left",
        "margin-top",
        "margin-right",
        "margin-bottom",
        "margin-left",
      ])
        style.delete(property);
      if (/^matrix\(1, 0, 0, 1, [-\d.e]+, [-\d.e]+\)$/.test(style.get("transform") ?? ""))
        style.delete("transform");
      style.set("position", "absolute");
      style.set("left", `${node.rect?.x ?? 0}px`);
      style.set("top", `${node.rect?.y ?? 0}px`);
      if (node.rect && !REPLACED.has(node.tag)) {
        style.set("width", `${node.rect.width}px`);
        style.set("height", `${node.rect.height}px`);
      }
    } else if (root) {
      // The page scrolled: the document moves up, so the frame shows what the viewport did.
      if (snapshot.scroll.y !== 0 || snapshot.scroll.x !== 0) {
        if ((style.get("position") ?? "static") === "static") style.set("position", "relative");
        style.set("top", `${-Math.round(snapshot.scroll.y)}px`);
        style.set("left", `${-Math.round(snapshot.scroll.x)}px`);
      }
      style.delete("width");
      style.delete("height");
    } else applySizes(node, style, parent);
    if (style.has("font-family")) addFont(firstFamily(style.get("font-family")!));
    const inner: Parent = {
      display,
      direction: style.get("flex-direction") ?? "row",
      alignItems: style.get("align-items") ?? "normal",
      contentWidth: contentWidthOf(node, style),
    };
    let tag = node.image !== undefined || node.tag === "img" ? "img" : outputTag(node.tag, display);
    const asset = node.image === undefined ? undefined : options.assetIds.get(node.image);
    if (tag === "img" && asset === undefined) {
      // An image the page did not let Matter read keeps its box, tinted.
      tag = "div";
      style.set("background-color", "rgba(127, 127, 127, 0.15)");
    }
    for (const [shorthand, longhands] of [
      ["margin", SIDES.map((side) => `margin-${side}`)],
      ["padding", SIDES.map((side) => `padding-${side}`)],
      ["border-width", SIDES.map((side) => `border-${side}-width`)],
      ["border-style", SIDES.map((side) => `border-${side}-style`)],
      ["border-color", SIDES.map((side) => `border-${side}-color`)],
      ["border-radius", CORNERS.map((corner) => `border-${corner}-radius`)],
    ] as const)
      collapse(style, shorthand, longhands);
    if (style.has("overflow-x") && style.get("overflow-x") === style.get("overflow-y")) {
      style.set("overflow", style.get("overflow-x")!);
      style.delete("overflow-x");
      style.delete("overflow-y");
    }

    const attributes: string[] = [];
    for (const [name, value] of Object.entries(node.attrs ?? {}))
      if (ATTRIBUTES.has(name))
        attributes.push(` ${name}="${escapeAttribute(value.slice(0, MAX_VALUE))}"`);
    const styleText = serialize(style);
    const styleAttribute = styleText ? ` style="${escapeAttribute(styleText)}"` : "";

    if (tag === "img") {
      imageIds.add(node.image!);
      emit(`<img src="matter-asset:${asset}"${attributes.join("")}${styleAttribute}>`, 1);
      return;
    }
    if (tag === "svg") {
      const markup = node.svg?.trim() ?? "";
      if (!/^<svg[\s>]/.test(markup) || !/<\/svg>$/.test(markup)) {
        emit(spacerHtml(node), 1);
        return;
      }
      emit(
        markup.replace(/^<svg/, `<svg${styleAttribute}`),
        (markup.match(/<[a-zA-Z]/g) ?? []).length,
      );
      return;
    }
    emit(`<${tag}${attributes.join("")}${styleAttribute}>`, CONTROLS.has(tag) ? 4 : 1);
    const close = VOID_TAGS.has(tag) ? "" : `</${tag}>`;
    closing += close.length;
    for (const child of node.children ?? []) visit(child, inner, depth + 1);
    closing -= close.length;
    emit(close, 0);
  };

  const visit = (child: PreviewSnapshotNode, parent: Parent, depth: number) => {
    if ("text" in child) {
      const text = escapeText(child.text);
      if (full(text.length)) {
        truncated = true;
        return;
      }
      emit(text, 1);
      return;
    }
    element(child, parent, depth);
  };

  const frame: Parent = {
    display: "block",
    direction: "row",
    alignItems: "normal",
    contentWidth: width,
  };
  element(snapshot.root, frame, 0, true);
  // Fixed elements found inside a fixed element join the list while it is walked.
  for (let index = 0; index < hoisted.length; index++) element(hoisted[index]!, frame, 1, true);

  // The page canvas's fill: html's background, else body's (as browsers propagate it).
  const body = snapshot.root.children?.find(
    (child): child is PreviewSnapshotElement => !("text" in child) && child.tag === "body",
  );
  const fill = (node: PreviewSnapshotElement | undefined) => {
    const style = cleanStyle(node?.style);
    const color = style.get("background-color");
    const transparent = color === undefined || /^(?:transparent|rgba\(0, 0, 0, 0\))$/.test(color);
    return transparent && !style.has("background-image") ? null : style;
  };
  const canvasFill = fill(snapshot.root) ?? fill(body);
  const frameStyle = canvasFill
    ? FRAME_STYLE_PROPERTIES.flatMap((property) =>
        canvasFill.has(property) ? [`${property}:${canvasFill.get(property)}`] : [],
      ).join(";")
    : "";

  for (const family of snapshot.fonts) addFont(firstFamily(family));
  const dropped0: string[] = [];
  let fallbackTitle = "Snapshot";
  try {
    const url = new URL(snapshot.url);
    fallbackTitle = `${url.host}${url.pathname === "/" ? "" : url.pathname}`;
  } catch {
    // A page without a parseable URL keeps the generic title.
  }
  if (unkept.size > 0)
    dropped0.push(`Left out CSS the canvas does not keep: ${[...unkept].join(", ")}`);
  const dropped = [
    ...snapshot.skipped,
    ...dropped0,
    ...[...counted].map(([line, times]) => `Dropped ${times} ${line}`),
  ];
  if (truncated)
    dropped.push(
      "Parts of the page became empty placeholders to fit the canvas's size limits; scroll the preview to snapshot them.",
    );
  return {
    html: parts.join(""),
    frameStyle,
    width,
    height,
    title: (snapshot.title.trim() || fallbackTitle).slice(0, 120),
    imageIds: [...imageIds],
    fonts,
    dropped: dropped.slice(0, 100),
    truncated,
  };
}
