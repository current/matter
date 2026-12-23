import { sha256 } from "@noble/hashes/sha2";
import {
  defaultTreeAdapter as tree,
  html,
  parse,
  serialize,
  type DefaultTreeAdapterTypes,
} from "parse5";
import { find, svg } from "property-information";
import { DESIGN_HTML_TAGS, isDesignAttributeAllowed } from "./matterDesign/designCanvasLayers.ts";
import { DESIGN_SVG_TAGS } from "./matterDesign/designCanvasSvg.ts";
import { artifactControls, artifactJsx } from "./matterArtifactJsx.ts";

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

const reactStyles =
  ":where(html){font-family:system-ui,sans-serif}:where(button,input,select,textarea){font:inherit}";

function prepareArtifact(kind: "html" | "react", content: string, mode: "editor" | "reader") {
  if (content.length > 262_144) return null;
  const source = kind === "react" ? artifactJsx(content) : { markup: content, interactive: false };
  if (!source || source.markup.length > 524_288) return null;

  // A DOM parser can start subresource requests before filtering. parse5 never touches the browser.
  const page = parse(source.markup);
  const styles = kind === "react" ? [reactStyles] : [];
  const inline: string[] = [];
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
        if (mode === "reader") styles.push(node.value);
      } else if (node.value.trim()) visible = true;
      return true;
    }
    if (!tree.isElementNode(node)) return false;
    const tag = node.tagName;
    const allowed = node.namespaceURI === html.NS.HTML ? htmlTags : svgTags;
    if (tag === "script") hasScript = true;
    if (!allowed.has(tag)) return false;
    if (
      mode === "reader" &&
      tag === "img" &&
      !node.attrs.some(({ name, value }) =>
        name === "src" ? allowedAttribute(tag, name, value) : name === "alt" && value.trim(),
      )
    )
      return false;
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
    node.attrs = node.attrs.filter((attr) => {
      const { name, value, namespace } = attr;
      if (namespace || !allowedAttribute(tag, name, value)) return false;
      if (mode === "reader") {
        if (name === "data-matter-style") return false;
        if (name === "style") {
          attr.name = "data-matter-style";
          attr.value = String(count);
          inline.push(`[data-matter-style="${count}"]{${value}}`);
        }
      }
      return true;
    });
    node.childNodes = node.childNodes.filter((child) => keep(child, depth + 1));
    return mode === "editor" || tag !== "style";
  }
  page.childNodes = page.childNodes.filter((node) => keep(node, 0));
  if (exceeded || !(visible || (styled && hasBodyContent && !hasScript))) return null;
  const css = styles.concat(inline).join("\n").replaceAll("<", "\\3c ").replaceAll(/\r\n?/g, "\n");
  return { markup: serialize(page), css, interactive: source.interactive };
}

function frameDocument(
  source: { markup: string; css: string; interactive: boolean },
  permissions: string,
  nonce?: string,
  bridge?: string,
): ArtifactDocument {
  const policy = `default-src 'none'; base-uri 'none'; form-action 'none'; connect-src 'none'; ${permissions}`;
  const sheet = source.css ? `<style>${source.css}</style>` : "";
  const controls = source.interactive
    ? `<script${nonce ? ` nonce="${nonce}"` : ""}>${artifactControls}</script>`
    : "";
  const extra = bridge ? `<script>${bridge}</script>` : "";
  return {
    sandbox: source.interactive || bridge ? "allow-scripts" : "",
    srcDoc: `<!doctype html><meta http-equiv="Content-Security-Policy" content="${policy}"><meta name="referrer" content="no-referrer">${sheet}${controls}${extra}${source.markup}`,
  };
}

export function buildArtifactDocument(
  kind: "html" | "react",
  content: string,
): ArtifactDocument | null {
  const source = prepareArtifact(kind, content, "editor");
  if (!source) return null;
  const nonce = source.interactive
    ? btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(16))))
    : undefined;
  const script = nonce ? `'nonce-${nonce}'` : "'none'";
  return frameDocument(
    source,
    `style-src 'unsafe-inline'; ${ARTIFACT_MEDIA_POLICY}; script-src ${script}`,
    nonce,
  );
}

/** Pictures a page may show: inline ones only. The page around a shared frame needs it too. */
export const ARTIFACT_MEDIA_POLICY = "img-src data:";

const cspHash = (value: string) => `'sha256-${btoa(String.fromCharCode(...sha256(value)))}'`;

// srcdoc inherits the reader's hash-only CSP. Fold style attributes and blocks into one
// stylesheet so the header stays bounded without allowing arbitrary inline styles.
export function buildReaderArtifactDocument(
  kind: "html" | "react",
  content: string,
  options?: { readonly bridge?: string },
) {
  const source = prepareArtifact(kind, content, "reader");
  if (!source) return null;
  const bridge = options?.bridge || undefined;
  const styleHash = source.css ? cspHash(source.css) : null;
  const scriptHashes = [
    ...(source.interactive ? [cspHash(artifactControls)] : []),
    ...(bridge ? [cspHash(bridge)] : []),
  ];
  const scriptHash = scriptHashes.length ? scriptHashes.join(" ") : null;
  const policy = `style-src ${styleHash ?? "'none'"}; ${ARTIFACT_MEDIA_POLICY}; script-src ${scriptHash ?? "'none'"}`;
  return { ...frameDocument(source, policy, undefined, bridge), styleHash, scriptHash };
}
