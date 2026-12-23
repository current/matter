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
import { artifactPageScript, type ArtifactPageValues } from "./matterArtifactPage.ts";
import {
  isArtifactPlayer,
  isPlayableArtifactMedia,
  liftArtifactMedia,
} from "./matterArtifactMedia.ts";

export type ArtifactDocument = {
  sandbox: "" | "allow-scripts";
  srcDoc: string;
  /** The page has fields whose values this device keeps. */
  remembers: boolean;
  /** The page has a block whose text the app offers to copy. */
  answer: boolean;
};

const htmlTags = new Set([
  ...DESIGN_HTML_TAGS,
  ...(
    "html head body style form fieldset legend output dialog datalist time kbd abbr address cite q " +
    "bdi bdo del ins samp var ruby rt rp audio video"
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
  "audio button details dialog hr img input meter progress select svg textarea video".split(" "),
);

function allowedAttribute(tag: string, name: string, value: string) {
  if (isArtifactPlayer(tag) && name === "controls") return true;
  if (name === "src" && isArtifactPlayer(tag)) return isPlayableArtifactMedia(tag, value);
  if (name === "src")
    return value.startsWith("data:image/") && isDesignAttributeAllowed(tag, name, value);
  if (tag === "text" || tag === "tspan") {
    return svgTextAttributes.has(name) || isDesignAttributeAllowed("g", name, value);
  }
  return nativeAttributes.has(name) || isDesignAttributeAllowed(tag, name, value);
}

const isSource = (node: DefaultTreeAdapterTypes.ChildNode) =>
  tree.isElementNode(node) && node.tagName === "source";

/** One file, always with its controls: a player someone can't stop or start is never shown. */
function preparePlayer(node: DefaultTreeAdapterTypes.Element, restore: (value: string) => string) {
  const { tagName: tag } = node;
  if (!isArtifactPlayer(tag)) return;
  const src = [node, ...node.childNodes.filter(isSource)]
    .flatMap((from) => ("attrs" in from ? from.attrs : []))
    .find(({ name, value }) => name === "src" && isPlayableArtifactMedia(tag, restore(value)));
  node.childNodes = [];
  if (src) {
    const kept = node.attrs.filter(({ name }) => name !== "src" && name !== "controls");
    node.attrs = [...kept, { name: "controls", value: "" }, { name: "src", value: src.value }];
    return;
  }
  node.tagName = node.nodeName = "p";
  node.attrs = [];
  tree.insertText(node, UNPLAYABLE[tag]);
}

const UNPLAYABLE = {
  audio: "This sound can’t be played here.",
  video: "This video can’t be played here.",
};

/** A browser that can't decode a file says so in words, as the sanitizer does for other formats. */
export const artifactPlayers = `
document.addEventListener("error", event => {
  const node = event.target;
  if (!(node instanceof HTMLMediaElement)) return;
  const note = document.createElement("p");
  note.textContent = node instanceof HTMLVideoElement ? ${JSON.stringify(UNPLAYABLE.video)} : ${JSON.stringify(UNPLAYABLE.audio)};
  node.replaceWith(note);
}, true);
`;

/** What the app around a page adds so it can remember its fields and copy its answer. */
export interface ArtifactPageOptions {
  /** What this device kept from the last visit. Leave out where nothing can be kept. */
  readonly values?: ArtifactPageValues;
}

const pageFields = /^(?:input|select|textarea)$/;
const MAX_PAGE_LENGTH = 8_388_608;
const reactStyles =
  ":where(html){font-family:system-ui,sans-serif}:where(button,input,select,textarea){font:inherit}";

function prepareArtifact(kind: "html" | "react", content: string, mode: "editor" | "reader") {
  const { text, restore, restoredLength } = liftArtifactMedia(content);
  if (text.length > 262_144) return null;
  const source = kind === "react" ? artifactJsx(text) : { markup: text, interactive: false };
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
  let players = false;
  let fields = false;
  let answer = false;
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
    if (node.namespaceURI === html.NS.HTML) preparePlayer(node, restore);
    const tag = node.tagName;
    if (isArtifactPlayer(tag)) players = true;
    const allowed = node.namespaceURI === html.NS.HTML ? htmlTags : svgTags;
    if (pageFields.test(tag)) fields = true;
    if (tag === "script") hasScript = true;
    if (!allowed.has(tag)) return false;
    if (
      mode === "reader" &&
      tag === "img" &&
      !node.attrs.some(({ name, value }) =>
        name === "src"
          ? allowedAttribute(tag, name, restore(value))
          : name === "alt" && value.trim(),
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
      if (name === "data-answer") {
        // One block answers for the page: the first.
        const first = !answer;
        answer = true;
        return first;
      }
      if (namespace || !allowedAttribute(tag, name, name === "src" ? restore(value) : value))
        return false;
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
  const scripts = [
    ...(source.interactive ? [artifactControls] : []),
    ...(players ? [artifactPlayers] : []),
  ];
  const markup = serialize(page);
  if (restoredLength(markup) + restoredLength(css) > MAX_PAGE_LENGTH) return null;
  const interactive = fields || source.interactive;
  return { markup: restore(markup), css: restore(css), scripts, interactive, answer };
}

function frameDocument(
  source: NonNullable<ReturnType<typeof prepareArtifact>>,
  permissions: string,
  { nonce, page }: { nonce?: string | undefined; page?: ArtifactPageOptions | undefined },
): ArtifactDocument {
  const policy = `default-src 'none'; base-uri 'none'; form-action 'none'; connect-src 'none'; ${permissions}`;
  const sheet = source.css ? `<style>${source.css}</style>` : "";
  const saved = page
    ? `<script type="application/json">${JSON.stringify(page.values ?? {}).replaceAll("<", "\\u003c")}</script>`
    : "";
  const open = `<script${nonce ? ` nonce="${nonce}"` : ""}>`;
  return {
    sandbox: source.scripts.length ? "allow-scripts" : "",
    remembers: page?.values !== undefined && source.interactive,
    answer: page !== undefined && source.answer,
    srcDoc: `<!doctype html><meta http-equiv="Content-Security-Policy" content="${policy}"><meta name="referrer" content="no-referrer">${sheet}${source.scripts.map((script) => `${script === artifactPageScript ? saved : ""}${open}${script}</script>`).join("")}${source.markup}`,
  };
}

function withScripts(
  source: ReturnType<typeof prepareArtifact>,
  page: ArtifactPageOptions | undefined,
  bridge?: string,
) {
  if (!source) return null;
  const watch = page && (source.answer || (page.values !== undefined && source.interactive));
  return {
    ...source,
    scripts: [
      ...source.scripts,
      ...(watch ? [artifactPageScript] : []),
      ...(bridge ? [bridge] : []),
    ],
  };
}

export function buildArtifactDocument(
  kind: "html" | "react",
  content: string,
  page?: ArtifactPageOptions,
): ArtifactDocument | null {
  const source = withScripts(prepareArtifact(kind, content, "editor"), page);
  if (!source) return null;
  const nonce = source.scripts.length
    ? btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(16))))
    : undefined;
  const script = nonce ? `'nonce-${nonce}'` : "'none'";
  return frameDocument(
    source,
    `style-src 'unsafe-inline'; ${ARTIFACT_MEDIA_POLICY}; script-src ${script}`,
    { nonce, page },
  );
}

/** Pictures, sound and video a page may show: inline ones only. The page around a frame needs it too. */
export const ARTIFACT_MEDIA_POLICY = "img-src data:; media-src data:";

export const cspHash = (value: string) => `'sha256-${btoa(String.fromCharCode(...sha256(value)))}'`;

// srcdoc inherits the reader's hash-only CSP. Fold style attributes and blocks into one
// stylesheet so the header stays bounded without allowing arbitrary inline styles.
export function buildReaderArtifactDocument(
  kind: "html" | "react",
  content: string,
  options?: { readonly bridge?: string; readonly page?: ArtifactPageOptions },
) {
  const page = options?.page;
  const source = withScripts(prepareArtifact(kind, content, "reader"), page, options?.bridge);
  if (!source) return null;
  const styleHash = source.css ? cspHash(source.css) : null;
  const scriptHashes = source.scripts.map(cspHash);
  const scriptHash = scriptHashes.length ? scriptHashes.join(" ") : null;
  const policy = `style-src ${styleHash ?? "'none'"}; ${ARTIFACT_MEDIA_POLICY}; script-src ${scriptHash ?? "'none'"}`;
  return { ...frameDocument(source, policy, { page }), styleHash, scriptHash };
}
