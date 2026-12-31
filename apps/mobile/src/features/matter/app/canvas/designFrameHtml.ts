import type {
  CanvasAsset,
  CanvasPage,
  CanvasWork,
} from "@t3tools/contracts/matterDesign/canvasLibrary";
import type { DesignFrame, DesignLayer } from "@t3tools/contracts/matterDesign/designCanvas";
import { designBreakpointWidthOfAttribute } from "@t3tools/shared/matterDesign/designCanvasBreakpoints";
import {
  declaredStyles,
  DESIGN_HTML_TAGS,
  DESIGN_LAYER_ATTRIBUTE,
  DESIGN_VOID_TAGS,
  designFontFamily,
  isDesignAttributeAllowed,
} from "@t3tools/shared/matterDesign/designCanvasLayers";
import {
  DESIGN_SHADER_TAG,
  readDesignShaderLayer,
  resolveDesignShaderParams,
} from "@t3tools/shared/matterDesign/designCanvasShaders";
import {
  DESIGN_SVG_ID_PREFIX,
  DESIGN_SVG_TAGS,
  DESIGN_SVG_TEXT_TAGS,
  designSvgScopedId,
  scopeDesignSvgAttribute,
} from "@t3tools/shared/matterDesign/designCanvasSvg";
import {
  designFrameTokenMode,
  designTokenDeclarations,
  designTokenModes,
  designWorkTokens,
} from "@t3tools/shared/matterDesign/designCanvasTokens";

/*
 * A frame as one standalone document for a WebView, by the web renderer's rules (lib/designCanvas.ts),
 * built from the layer model, never stored HTML. Its CSP allows only inline styles and data: images
 * and fonts, so a frame can't load or run anything. Shaders draw their colours' gradient; motion rests.
 */

/** An asset with its bytes, as `matterDesign.getAsset` returns them. */
export type LoadedDesignAsset = CanvasAsset & { readonly data: string };

const BLOCKED_PROPERTIES = new Set([
  "pointer-events",
  "cursor",
  "user-select",
  "-webkit-user-select",
  "touch-action",
  "behavior",
  "-moz-binding",
  "view-transition-name",
  "anchor-name",
  "position-anchor",
  "app-region",
  "-webkit-app-region",
]);
const BLOCKED_FUNCTION = /(?:image-set|attr|element|paint|cross-fade|expression|src)\s*\(/i;
const URL_PATTERN = /url\(\s*(["']?)(.*?)\1\s*\)/gi;
const DATA_IMAGE = /^data:image\/(?:png|jpeg|gif|webp);base64,[a-zA-Z0-9+/=]+$/;
const ASSET_URL = /^matter-asset:([a-zA-Z0-9][a-zA-Z0-9_-]{0,79})$/;
const ASSET_REFERENCE = /matter-asset:([a-zA-Z0-9][a-zA-Z0-9_-]{0,79})/g;
const NATIVE_PAINTED_INPUT_TYPES = new Set(["checkbox", "radio", "range", "color"]);
const CONTROL_TAGS = new Set(["input", "textarea", "select", "button"]);
const INERT = "data-matter-inert";
const MAX_DEPTH = 64;

const escapeText = (value: string) =>
  value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
const escapeAttribute = (value: string) => escapeText(value).replaceAll('"', "&quot;");

type AssetUrl = (id: string) => string | null;

function rewriteValue(value: string, assetUrl: AssetUrl): string | null {
  if (BLOCKED_FUNCTION.test(value)) return null;
  let blocked = false;
  const withUrls = value.replace(URL_PATTERN, (_, _quote: string, raw: string) => {
    const target = raw.trim();
    const asset = ASSET_URL.exec(target);
    const url = asset ? assetUrl(asset[1]!) : DATA_IMAGE.test(target) ? target : null;
    if (url) return `url("${url}")`;
    blocked = true;
    return "none";
  });
  if (blocked) return null;
  // Viewport units mean the frame, which is the size container of its content.
  return withUrls
    .replace(/(-?\d*\.?\d+)(?:d|s|l)?vh\b/g, "$1cqh")
    .replace(/(-?\d*\.?\d+)(?:d|s|l)?vw\b/g, "$1cqw")
    .replace(/(-?\d*\.?\d+)vmin\b/g, "$1cqmin")
    .replace(/(-?\d*\.?\d+)vmax\b/g, "$1cqmax");
}

/** One inline style with blocked properties and values dropped, as `sanitizeDesignStyle` does. */
export function designStyleForWebView(style: string, assetUrl: AssetUrl): string {
  const kept: string[] = [];
  for (const [property, value] of declaredStyles(style)) {
    if (BLOCKED_PROPERTIES.has(property)) continue;
    const rewritten = rewriteValue(value, assetUrl);
    if (rewritten !== null) kept.push(`${property}:${rewritten}`);
  }
  return kept.join(";");
}

/** A gradient of a shader's colours: what the web shows before (or instead of) WebGL. */
function shaderFallback(attributes: Readonly<Record<string, string>>): string {
  const layer = readDesignShaderLayer(attributes);
  if (!layer) return "";
  const props = resolveDesignShaderParams(layer.type, layer.params);
  const colors = [
    ...(typeof props.colorBack === "string" ? [props.colorBack] : []),
    ...(Array.isArray(props.colors) ? props.colors : []),
    ...(typeof props.colorFront === "string" ? [props.colorFront] : []),
  ];
  if (colors.length === 0) return "";
  const stops = colors.length === 1 ? `${colors[0]},${colors[0]}` : colors.join(",");
  return `background-image:linear-gradient(${colors.length === 1 ? "" : "135deg,"}${stops})`;
}

type ElementLayer = Extract<DesignLayer, { type: "element" }>;

/** The frame's layers as markup. `layerIds` keeps each layer's ID, for comment pins. */
export function designLayersHtml(
  frame: Pick<DesignFrame, "layers">,
  assetUrl: AssetUrl,
  layerIds: boolean,
): string {
  const nodes = new Map(frame.layers.nodes.map((node) => [node.id, node]));
  const seen = new Set<string>();
  const element = (node: ElementLayer, svg: string | null, children: string): string => {
    const attributes = new Map<string, string>();
    let style = "";
    for (const [name, value] of Object.entries(node.attributes)) {
      if (!isDesignAttributeAllowed(node.tag, name, value)) continue;
      if (name === "style") style = value;
      else if (designBreakpointWidthOfAttribute(name) !== null) continue;
      else if (svg !== null)
        attributes.set(
          name,
          scopeDesignSvgAttribute((id) => designSvgScopedId(svg, id), name, value),
        );
      else if (name === "id" && value.startsWith(DESIGN_SVG_ID_PREFIX)) continue;
      else if (name === "src") {
        const asset = ASSET_URL.exec(value);
        const url = asset ? assetUrl(asset[1]!) : DATA_IMAGE.test(value) ? value : null;
        if (url) attributes.set("src", url);
      } else attributes.set(name, value);
    }
    if (layerIds && (svg === null || svg === node.id))
      attributes.set(DESIGN_LAYER_ATTRIBUTE, node.id);
    if (CONTROL_TAGS.has(node.tag)) {
      const designDisabled = attributes.has("disabled");
      const nativePainted =
        node.tag === "select" ||
        (node.tag === "input" &&
          NATIVE_PAINTED_INPUT_TYPES.has((node.attributes.type ?? "").trim().toLowerCase()));
      if (!designDisabled) attributes.set(INERT, "");
      if (designDisabled || !nativePainted) attributes.set("disabled", "");
      else attributes.set("tabindex", "-1");
    }
    let written = designStyleForWebView(style, assetUrl);
    if (node.tag === DESIGN_SHADER_TAG && svg === null) {
      const fallback = shaderFallback(node.attributes);
      if (fallback) written = written ? `${fallback};${written}` : fallback;
    }
    if (node.attributes["data-hidden"] === "true")
      written = written ? `${written};display:none!important` : "display:none!important";
    if (written) attributes.set("style", written);
    const open = `<${node.tag}${[...attributes]
      .map(([name, value]) => ` ${name}="${escapeAttribute(value)}"`)
      .join("")}>`;
    if (svg === null && DESIGN_VOID_TAGS.has(node.tag)) return open;
    // HTML strips the first newline in these elements; double it to keep the model's text.
    const prefix = ["pre", "textarea"].includes(node.tag) && children.startsWith("\n") ? "\n" : "";
    return `${open}${prefix}${children}</${node.tag}>`;
  };
  const render = (
    id: string,
    depth: number,
    svg: string | null,
    parentTag: string | null,
  ): string => {
    const node = nodes.get(id);
    if (!node || depth > MAX_DEPTH || seen.has(id)) return "";
    seen.add(id);
    if (node.type === "text") {
      if (svg !== null && !DESIGN_SVG_TEXT_TAGS.has(parentTag ?? "")) return "";
      return escapeText(node.text);
    }
    const scope = svg ?? (node.tag === "svg" ? node.id : null);
    if (scope === null ? !DESIGN_HTML_TAGS.has(node.tag) : !DESIGN_SVG_TAGS.has(node.tag))
      return "";
    if (scope !== null && DESIGN_SVG_TEXT_TAGS.has(parentTag ?? "")) return "";
    // A shader's content is its surface; void tags hold nothing.
    const children =
      (node.tag === DESIGN_SHADER_TAG && scope === null) ||
      (scope === null && DESIGN_VOID_TAGS.has(node.tag))
        ? ""
        : node.children.map((child) => render(child, depth + 1, scope, node.tag)).join("");
    return element(node, scope, children);
  };
  return frame.layers.roots.map((id) => render(id, 0, null, null)).join("");
}

/** Every asset a frame draws with: images it names and the work fonts its styles use. */
export function designFrameAssetIds(
  work: Pick<CanvasWork, "assets">,
  frame: Pick<DesignFrame, "layers" | "style">,
): string[] {
  const ids = new Set<string>();
  let text = (frame.style ?? "").toLowerCase();
  for (const node of frame.layers.nodes) {
    if (node.type !== "element") continue;
    for (const value of Object.values(node.attributes)) {
      for (const match of value.matchAll(ASSET_REFERENCE)) ids.add(match[1]!);
    }
    text += `;${(node.attributes.style ?? "").toLowerCase()}`;
  }
  for (const asset of work.assets ?? []) {
    if (asset.mimeType !== "font/woff2") continue;
    if (text.includes(designFontFamily(asset).toLowerCase())) ids.add(asset.id);
  }
  return [...ids].filter((id) => (work.assets ?? []).some((asset) => asset.id === id));
}

/** The token mode a frame renders in, read like the canvas does (frame, page, work, default). */
export function designFrameMode(
  work: Pick<CanvasWork, "tokenTheme" | "tokenModes">,
  page: Pick<CanvasPage, "tokenMode"> | undefined,
  frame: Pick<DesignFrame, "tokenMode"> | undefined,
): string {
  return designFrameTokenMode(work, page, frame) ?? designTokenModes(work)[0]?.id ?? "light";
}

/** Whether a mode reads as dark, by its ID or its label, so native controls paint to match. */
export function isDarkDesignMode(work: Pick<CanvasWork, "tokenModes">, mode: string): boolean {
  const label = designTokenModes(work).find((item) => item.id === mode)?.name ?? "";
  return /dark|night/i.test(`${mode} ${label}`);
}

const BASE_CSS = [
  "*,*::before,*::after{box-sizing:border-box;}",
  "html,body{margin:0;padding:0;background:transparent;-webkit-text-size-adjust:100%;}",
  // Static frames: nothing in them takes a touch, a selection or a callout.
  "body,body *{-webkit-user-select:none;user-select:none;-webkit-touch-callout:none;pointer-events:none;}",
  ".host{display:block;position:relative;overflow:clip;contain:strict;container-type:size;flex:none;}",
  ".root{position:relative;width:100%;height:100%;overflow:hidden;background:#fff;color:#000;font-family:system-ui,-apple-system,'Segoe UI',Roboto,sans-serif;font-size:16px;line-height:normal;-webkit-font-smoothing:antialiased;text-rendering:optimizeLegibility;}",
  ".root,.root *{animation:none!important;transition:none!important;}",
  ":where(button,input,select,textarea,optgroup,option){font:inherit;font-feature-settings:inherit;font-variation-settings:inherit;letter-spacing:inherit;}",
  `:where([${INERT}]):disabled{opacity:1;}`,
  `:where(button,input:is([type=button],[type=submit],[type=reset]))[${INERT}]:disabled{color:buttontext;background-color:buttonface;border-color:buttonborder;}`,
  `:where(input:not([type=button],[type=submit],[type=reset]),textarea)[${INERT}]:disabled{color:fieldtext;background-color:field;border-color:light-dark(#767676,#858585);}`,
  ":where(matter-shader){display:block;position:relative;overflow:hidden;background-size:100% 100%;}",
].join("");

// Font fields come from the work, so nothing in them may close the rule or the style element.
const cssValue = (value: string) => value.replace(/[<>{};"\\]/g, "");
const fontFace = (asset: LoadedDesignAsset) =>
  `@font-face{font-family:"${cssValue(designFontFamily(asset))}";src:url("data:font/woff2;base64,${cssValue(asset.data)}") format("woff2");font-weight:${cssValue(String(asset.font?.weight ?? "100 900"))};font-style:${cssValue(asset.font?.style ?? "normal")};${asset.font?.unicodeRange ? `unicode-range:${cssValue(asset.font.unicodeRange)};` : ""}}`;

export type DesignFrameDocumentLayout =
  /** The whole frame scaled into a box, centred: thumbnails. */
  | { readonly kind: "fit"; readonly width: number; readonly height: number }
  /**
   * The viewer: laid out at the frame's own size with a margin, opening fitted to the box and
   * zooming in by pinch from there.
   */
  | {
      readonly kind: "zoom";
      readonly width: number;
      readonly height: number;
      readonly margin: number;
    };

export interface DesignFrameDocumentInput {
  readonly work: Pick<CanvasWork, "tokens" | "tokenLibraries" | "tokenModes">;
  readonly frame: Pick<DesignFrame, "layers" | "style" | "width" | "height">;
  /** The token mode to render in (`designFrameMode`). */
  readonly mode: string;
  readonly dark: boolean;
  readonly assets: ReadonlyMap<string, LoadedDesignAsset>;
  readonly layout: DesignFrameDocumentLayout;
  /** Whether the app around it is dark, for the frame's edge. */
  readonly appDark: boolean;
  readonly layerIds?: boolean;
  /** The app's own rules, after the frame's (the viewer's pins). */
  readonly extraCss?: string;
}

/** The scale the viewer opens at: the whole frame inside the box with its margin. */
export function designFrameFitScale(
  frame: { readonly width: number; readonly height: number },
  box: { readonly width: number; readonly height: number },
  margin: number,
): number {
  return Math.min(
    1,
    (box.width - 2 * margin) / frame.width,
    (box.height - 2 * margin) / frame.height,
  );
}

export const DESIGN_FRAME_CSP =
  "default-src 'none'; img-src data:; font-src data:; style-src 'unsafe-inline'";

export function designFrameDocument(input: DesignFrameDocumentInput): string {
  const { frame, layout } = input;
  const assetUrl: AssetUrl = (id) => {
    const asset = input.assets.get(id);
    return asset && asset.mimeType !== "font/woff2"
      ? `data:${asset.mimeType};base64,${asset.data}`
      : null;
  };
  const tokens = designTokenDeclarations(designWorkTokens(input.work as CanvasWork), input.mode);
  const frameStyle = designStyleForWebView(
    tokens ? `${tokens};${frame.style ?? ""}` : (frame.style ?? ""),
    assetUrl,
  );
  const fonts = [...input.assets.values()]
    .filter((asset) => asset.mimeType === "font/woff2")
    .map(fontFace)
    .join("");
  const edge = input.appDark
    ? "0 0 0 1px rgba(255,255,255,.1)"
    : "0 0 0 0.5px rgba(0,0,0,.12),0 1px 2px rgba(0,0,0,.06),0 6px 20px rgba(0,0,0,.06)";
  let viewport: string;
  let stage: string;
  let hostTransform = "";
  if (layout.kind === "fit") {
    const scale = Math.min(layout.width / frame.width, layout.height / frame.height);
    viewport = "width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no";
    stage = `html,body{width:100%;height:100%;overflow:hidden;}.stage{width:100%;height:100%;display:flex;align-items:center;justify-content:center;}.frame{width:${frame.width * scale}px;height:${frame.height * scale}px;flex:none;}`;
    hostTransform = `transform:scale(${scale});transform-origin:0 0;`;
  } else {
    const scale = designFrameFitScale(frame, layout, layout.margin);
    const margin = layout.margin / scale;
    const pageWidth = frame.width + 2 * margin;
    const maxScale = Math.max(4, scale * 8);
    viewport = `width=${pageWidth},initial-scale=${scale},minimum-scale=${scale},maximum-scale=${maxScale},user-scalable=yes`;
    stage = `.stage{min-width:${pageWidth}px;min-height:${layout.height / scale}px;padding:${margin}px;display:flex;align-items:center;justify-content:center;}.frame{flex:none;}`;
  }
  return [
    '<!doctype html><html><head><meta charset="utf-8">',
    `<meta http-equiv="Content-Security-Policy" content="${DESIGN_FRAME_CSP}">`,
    `<meta name="viewport" content="${viewport}">`,
    `<style>:root{color-scheme:${input.dark ? "dark" : "light"};}${fonts}${BASE_CSS}${stage}.frame{position:relative;box-shadow:${edge};}${input.extraCss ?? ""}</style>`,
    '</head><body><div class="stage"><div class="frame">',
    `<div class="host" style="width:${frame.width}px;height:${frame.height}px;${hostTransform}">`,
    `<div class="root"${frameStyle ? ` style="${escapeAttribute(frameStyle)}"` : ""}>`,
    designLayersHtml(frame, assetUrl, input.layerIds ?? false),
    "</div></div></div></div></body></html>",
  ].join("");
}
