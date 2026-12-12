import {
  DESIGN_HTML_TAGS,
  isDesignAttributeAllowed,
} from "@t3tools/shared/matterDesign/designCanvasLayers";
import { DESIGN_SVG_TAGS } from "@t3tools/shared/matterDesign/designCanvasSvg";
import {
  defaultTreeAdapter as tree,
  html,
  parse,
  serialize,
  type DefaultTreeAdapterTypes,
} from "parse5";
import { find, svg } from "property-information";
import { artifactControls, artifactJsx } from "./matterArtifactJsx";

export type ArtifactDocument = { sandbox: "" | "allow-scripts"; srcDoc: string };

const htmlTags = new Set([
  ...DESIGN_HTML_TAGS,
  ...(
    "html head body style form fieldset legend output dialog datalist time kbd abbr address cite q " +
    "bdi bdo del ins samp var ruby rt rp"
  ).split(" "),
]);
const svgTags = new Set([...DESIGN_SVG_TAGS, "text", "tspan"]);
const svgTextAttributes = new Set(
  "text-anchor dominant-baseline font-size font-family font-weight letter-spacing dx dy".split(" "),
);
const nativeAttributes = new Set(
  "aria-pressed aria-selected aria-expanded aria-controls hidden readonly required rows cols multiple list maxlength minlength popover popovertarget popovertargetaction".split(
    " ",
  ),
);
const visualElements = new Set(
  "button details dialog hr img input meter progress select svg textarea".split(" "),
);

function allowedAttribute(tag: string, name: string, value: string) {
  if (name === "src")
    return value.startsWith("data:image/") && isDesignAttributeAllowed(tag, name, value);
  if (tag === "text" || tag === "tspan") {
    return svgTextAttributes.has(name) || isDesignAttributeAllowed("g", name, value);
  }
  return nativeAttributes.has(name) || isDesignAttributeAllowed(tag, name, value);
}

export function buildArtifactDocument(
  kind: "html" | "react",
  content: string,
): ArtifactDocument | null {
  if (content.length > 262_144) return null;
  const source = kind === "react" ? artifactJsx(content) : { markup: content, interactive: false };
  if (!source || source.markup.length > 524_288) return null;

  // A DOM parser can start subresource requests before filtering. parse5 never touches the browser.
  const page = parse(source.markup);
  let visible = false;
  let styled = false;
  let hasScript = false;
  let hasBodyContent = false;
  let exceeded = false;
  let count = 0;
  function keep(node: DefaultTreeAdapterTypes.ChildNode, depth: number): boolean {
    if (depth > 96 || ++count > 20_000) {
      exceeded = true;
      return false;
    }
    if (tree.isTextNode(node)) {
      if (node.parentNode?.nodeName === "style") {
        if (node.value.trim()) styled = true;
        node.value = node.value.replaceAll("<", "\\3c ");
      } else if (node.value.trim()) visible = true;
      return true;
    }
    if (!tree.isElementNode(node)) return false;
    const tag = node.tagName;
    const allowed = node.namespaceURI === html.NS.HTML ? htmlTags : svgTags;
    if (tag === "script") hasScript = true;
    if (!allowed.has(tag)) return false;
    if (
      tag === "input" &&
      node.attrs.some(
        ({ name, value }) => name === "type" && /^(?:file|password|image)$/i.test(value),
      )
    )
      return false;
    if (tag !== "html" && tag !== "head" && tag !== "body" && tag !== "style")
      hasBodyContent = true;
    // Script-only pages commonly leave an empty mount point after filtering.
    if (visualElements.has(tag) || node.attrs.some(({ name }) => name === "style")) visible = true;
    if (kind === "react") {
      for (const attr of node.attrs) {
        if (attr.name === "classname") attr.name = "class";
        if (attr.name === "htmlfor") attr.name = "for";
        if (attr.name === "defaultvalue") attr.name = "value";
        if (attr.name === "defaultchecked") attr.name = "checked";
        if (node.namespaceURI === html.NS.SVG) {
          attr.name = find(svg, attr.name).attribute;
        }
      }
    }
    node.attrs = node.attrs.filter(
      ({ name, value, namespace }) => !namespace && allowedAttribute(tag, name, value),
    );
    node.childNodes = node.childNodes.filter((child) => keep(child, depth + 1));
    return true;
  }
  page.childNodes = page.childNodes.filter((node) => keep(node, 0));
  if (exceeded || !(visible || (styled && hasBodyContent && !hasScript))) return null;

  const nonce = source.interactive
    ? btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(16))))
    : null;
  const policy = [
    "default-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    "connect-src 'none'",
    "style-src 'unsafe-inline'",
    "img-src data:",
    nonce ? `script-src 'nonce-${nonce}'` : "script-src 'none'",
  ].join("; ");
  const defaults =
    kind === "react"
      ? "<style>:where(html){font-family:system-ui,sans-serif}:where(button,input,select,textarea){font:inherit}</style>"
      : "";
  const controls = nonce ? `<script nonce="${nonce}">${artifactControls}</script>` : "";
  return {
    sandbox: nonce ? "allow-scripts" : "",
    srcDoc: `<!doctype html><meta http-equiv="Content-Security-Policy" content="${policy}"><meta name="referrer" content="no-referrer">${defaults}${controls}${serialize(page)}`,
  };
}
