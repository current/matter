// oxlint-disable effecttsgo/global-date -- The capture runs inside the previewed page, outside Effect.
import type {
  PreviewSnapshot,
  PreviewSnapshotElement,
  PreviewSnapshotNode,
} from "@t3tools/contracts/matterDesign/previewSnapshot";

/**
 * "Snapshot to canvas": the page script that reads the preview's visible DOM. It is embedded with
 * `toString()` and run inside the page, so it stays free of imports and outer references, and
 * typed through the few page shapes it reads (the server program has no DOM library).
 */

export interface PreviewSnapshotCaptureOptions {
  readonly maxNodes: number;
  readonly maxDepth: number;
  readonly maxImages: number;
  /** Base64 characters of every image together. */
  readonly maxImageChars: number;
  /** Longest edge an image is drawn at. */
  readonly maxImageEdge: number;
  /** Inline SVG markup above this many characters is drawn as an image instead. */
  readonly maxSvgChars: number;
  /** Time the image reads may take, from the start of the capture. */
  readonly deadlineMs: number;
}

export const PREVIEW_SNAPSHOT_CAPTURE_DEFAULTS: PreviewSnapshotCaptureOptions = {
  maxNodes: 2200,
  maxDepth: 56,
  maxImages: 40,
  maxImageChars: 5_400_000,
  maxImageEdge: 2048,
  maxSvgChars: 12_000,
  deadlineMs: 8000,
};

interface PageRect {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly width: number;
  readonly height: number;
}
interface PageStyle {
  getPropertyValue(name: string): string;
}
interface PageInlineStyle extends PageStyle {
  getPropertyPriority(name: string): string;
  setProperty(name: string, value: string, priority?: string): void;
  removeProperty(name: string): string;
}
interface PageNode {
  readonly nodeType: number;
  readonly nodeValue: string | null;
  readonly childNodes: ArrayLike<PageNode>;
}
interface PageElement extends PageNode {
  readonly localName: string;
  readonly namespaceURI: string | null;
  readonly shadowRoot?: PageNode | null;
  readonly style: PageInlineStyle;
  getBoundingClientRect(): PageRect;
  getAttribute(name: string): string | null;
  setAttribute(name: string, value: string): void;
  removeAttribute(name: string): void;
  cloneNode(deep: boolean): PageElement;
  querySelectorAll(selector: string): ArrayLike<PageElement>;
  appendChild(child: PageElement): void;
  insertBefore(child: PageElement, before: PageNode | null): void;
  contains(other: PageElement): boolean;
  remove(): void;
  readonly firstChild: PageNode | null;
  // Form controls, media and slots; absent on other elements.
  readonly value?: string;
  readonly checked?: boolean;
  readonly selected?: boolean;
  readonly disabled?: boolean;
  readonly selectedIndex?: number;
  readonly options?: ArrayLike<{ readonly text: string }>;
  readonly currentSrc?: string;
  readonly src?: string;
  readonly complete?: boolean;
  readonly naturalWidth?: number;
  readonly naturalHeight?: number;
  readonly videoWidth?: number;
  readonly videoHeight?: number;
  readonly readyState?: number;
  readonly width?: number;
  readonly height?: number;
  assignedNodes?(options: { flatten: boolean }): ArrayLike<PageNode>;
}
interface PageImage extends PageElement {
  crossOrigin: string | null;
  src: string;
  addEventListener(type: "load" | "error", listener: () => void): void;
}
interface PageCanvas extends PageElement {
  width: number;
  height: number;
  getContext(kind: "2d"): {
    drawImage(source: PageElement, x: number, y: number, width: number, height: number): void;
  } | null;
  toDataURL(type: string, quality?: number): string;
}
interface PageFrame extends PageElement {
  readonly contentDocument: PageDocument | null;
  readonly contentWindow: PageWindow | null;
}
interface PageDocument {
  readonly documentElement: PageElement & {
    readonly clientWidth: number;
    readonly clientHeight: number;
  };
  readonly body: PageElement | null;
  readonly title: string;
  readonly fonts?: { forEach(each: (face: { family: string; status: string }) => void): void };
  createElement(tag: string): PageElement;
  createRange(): { selectNodeContents(node: PageNode): void; getBoundingClientRect(): PageRect };
  getElementById(id: string): PageElement | null;
}
interface PageWindow {
  readonly document: PageDocument;
  readonly location: { readonly href: string; readonly origin: string };
  readonly scrollX: number;
  readonly scrollY: number;
  readonly devicePixelRatio: number;
  getComputedStyle(element: PageElement, pseudo?: string): PageStyle;
  setTimeout(run: () => void, ms: number): number;
  clearTimeout(id: number): void;
  readonly Image: new () => PageImage;
  readonly XMLSerializer: new () => { serializeToString(node: PageElement): string };
}

type Mutable<T> = { -readonly [K in keyof T]: T[K] };
type CaptureElement = Mutable<PreviewSnapshotElement> & {
  style: Record<string, string>;
  children?: PreviewSnapshotNode[];
};

export async function capturePreviewSnapshotInPage(
  options: PreviewSnapshotCaptureOptions,
): Promise<PreviewSnapshot> {
  const win = globalThis as unknown as PageWindow;
  const doc = win.document;
  const started = Date.now();
  const viewportWidth = doc.documentElement.clientWidth;
  const viewportHeight = doc.documentElement.clientHeight;
  const skipped: string[] = [];
  const note = (line: string) => {
    if (skipped.length < 50 && skipped.indexOf(line) < 0) skipped.push(line);
  };
  let nodes = 0;
  let truncated = false;
  const round = (value: number) => Math.round(value * 100) / 100;

  const INHERITED =
    "color font-family font-size font-style font-weight font-variant-numeric font-feature-settings line-height letter-spacing word-spacing text-align text-transform text-indent text-shadow white-space word-break overflow-wrap list-style-type list-style-position border-collapse border-spacing".split(
      " ",
    );
  const OTHER =
    "display position top right bottom left z-index float clear box-sizing width height min-width min-height max-width max-height margin-top margin-right margin-bottom margin-left padding-top padding-right padding-bottom padding-left overflow-x overflow-y flex-direction flex-wrap justify-content align-items align-content align-self justify-items justify-self flex-grow flex-shrink flex-basis order row-gap column-gap grid-template-columns grid-template-rows grid-template-areas grid-auto-flow grid-auto-columns grid-auto-rows grid-column-start grid-column-end grid-row-start grid-row-end vertical-align object-fit object-position aspect-ratio background-color background-image background-size background-position background-repeat background-clip border-top-width border-right-width border-bottom-width border-left-width border-top-style border-right-style border-bottom-style border-left-style border-top-color border-right-color border-bottom-color border-left-color border-top-left-radius border-top-right-radius border-bottom-right-radius border-bottom-left-radius box-shadow opacity transform transform-origin filter backdrop-filter mix-blend-mode clip-path text-decoration-line text-decoration-color text-decoration-style text-decoration-thickness text-underline-offset text-overflow -webkit-line-clamp -webkit-box-orient table-layout".split(
      " ",
    );
  // Always sent: the canvas decides from the box whether a size was set, and frames default to
  // border-box where pages default to content-box.
  const ALWAYS = ["width", "height", "box-sizing"];
  const ROOT_ALWAYS = ["color", "font-family", "font-size", "font-weight", "line-height"];
  const SKIPPED_TAGS =
    "script style noscript template head meta link title base source track map area datalist".split(
      " ",
    );
  const EMBEDS = ["iframe", "frame", "object", "embed", "portal", "fencedframe"];
  const ATTRIBUTES = "alt type placeholder colspan rowspan role aria-label min max step".split(" ");
  const SVG_TAGS =
    "svg g defs path rect circle ellipse line polyline polygon linearGradient radialGradient stop clipPath mask title desc".split(
      " ",
    );
  const SVG_PAINT =
    "fill stroke stroke-width stroke-linecap stroke-linejoin stroke-dasharray stroke-miterlimit fill-rule clip-rule fill-opacity stroke-opacity".split(
      " ",
    );
  const HTML = "http://www.w3.org/1999/xhtml";
  const SVG = "http://www.w3.org/2000/svg";

  // Each tag's defaults, read from a clean element in a scratch document of this page.
  // oxlint-disable-next-line react/iframe-missing-sandbox -- set two lines down, as an attribute
  const scratch = doc.createElement("iframe") as PageFrame;
  scratch.setAttribute("aria-hidden", "true");
  // Same origin so its styles can be read; no scripts.
  scratch.setAttribute("sandbox", "allow-same-origin");
  scratch.setAttribute(
    "style",
    "position:fixed;left:-10000px;top:0;width:10px;height:10px;border:0;visibility:hidden",
  );
  doc.documentElement.appendChild(scratch);
  const defaults = new Map<string, Record<string, string>>();
  const defaultsFor = (tag: string): Record<string, string> => {
    const known = defaults.get(tag);
    if (known) return known;
    const found: Record<string, string> = {};
    const scratchDocument = scratch.contentDocument;
    const scratchWindow = scratch.contentWindow;
    if (scratchDocument?.body && scratchWindow) {
      try {
        const probe = scratchDocument.createElement(tag);
        scratchDocument.body.appendChild(probe);
        const computed = scratchWindow.getComputedStyle(probe);
        for (const property of INHERITED.concat(OTHER))
          found[property] = computed.getPropertyValue(property);
        probe.remove();
      } catch {
        // A tag the scratch document cannot make keeps no defaults: every value is sent.
      }
    }
    defaults.set(tag, found);
    return found;
  };

  const fonts: string[] = [];
  const addFont = (stack: string) => {
    const first = /^\s*(?:"([^"]+)"|'([^']+)'|([^,]+))/.exec(stack);
    const family = (first?.[1] ?? first?.[2] ?? first?.[3] ?? "").trim();
    if (family && fonts.length < 64 && fonts.indexOf(family) < 0) fonts.push(family);
  };

  type Job = {
    id: string;
    url: string | null;
    element: PageElement | null;
    width: number;
    height: number;
  };
  const jobs = new Map<string, Job>();
  const jobFor = (
    key: string,
    url: string | null,
    element: PageElement | null,
    width: number,
    height: number,
  ): string | null => {
    const known = jobs.get(key);
    if (known) {
      known.width = Math.max(known.width, width);
      known.height = Math.max(known.height, height);
      return known.id;
    }
    if (jobs.size >= options.maxImages) {
      note(`Left out images past the first ${options.maxImages}`);
      return null;
    }
    const job: Job = { id: `i${jobs.size}`, url, element, width, height };
    jobs.set(key, job);
    return job.id;
  };
  const absoluteUrl = (url: string) => {
    try {
      return new URL(url, win.location.href).href;
    } catch {
      return null;
    }
  };
  // Background images point at their capture: `url("snapshot-image:<id>")`.
  const backgroundImages = (value: string, rect: PageRect) =>
    value.replace(
      /url\(\s*(?:"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'|([^)]*))\s*\)/g,
      (_: string, a?: string, b?: string, c?: string) => {
        const raw = (a ?? b ?? c ?? "").replace(/\\(.)/g, "$1");
        const url = absoluteUrl(raw.trim());
        const id = url ? jobFor(`url:${url}`, url, null, rect.width, rect.height) : null;
        return `url("snapshot-image:${id ?? "missing"}")`;
      },
    );

  const pick = (
    computed: PageStyle,
    tag: string,
    parent: PageStyle | null,
    rect: PageRect | null,
  ): Record<string, string> => {
    const own = defaultsFor(tag);
    const base = defaultsFor("span");
    const style: Record<string, string> = {};
    for (const property of INHERITED) {
      const value = computed.getPropertyValue(property);
      if (!value) continue;
      const send = parent
        ? value !== parent.getPropertyValue(property) || own[property] !== base[property]
        : value !== own[property] || ROOT_ALWAYS.indexOf(property) >= 0;
      if (send) style[property] = value;
    }
    for (const property of OTHER) {
      const value = computed.getPropertyValue(property);
      if (value && (ALWAYS.indexOf(property) >= 0 || value !== own[property]))
        style[property] = value;
    }
    const background = style["background-image"];
    if (background && background.indexOf("url(") >= 0)
      style["background-image"] = backgroundImages(
        background,
        rect ?? { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 },
      );
    return style;
  };

  const rectOf = (rect: PageRect) => ({
    x: round(rect.left),
    y: round(rect.top),
    width: round(rect.width),
    height: round(rect.height),
  });
  const px = (value: string) => parseFloat(value) || 0;
  /** Keeps the space of a part left out, so what follows stays where the page drew it. */
  const spacer = (computed: PageStyle, rect: PageRect): CaptureElement => {
    const display = computed.getPropertyValue("display");
    const style: Record<string, string> = {
      display: /^inline/.test(display) ? "inline-block" : "block",
      width: `${round(rect.width)}px`,
      height: `${round(rect.height)}px`,
      "flex-shrink": "0",
      "box-sizing": "border-box",
    };
    for (const side of ["top", "right", "bottom", "left"]) {
      const margin = computed.getPropertyValue(`margin-${side}`);
      if (margin && margin !== "0px") style[`margin-${side}`] = margin;
    }
    const float = computed.getPropertyValue("float");
    if (float && float !== "none") style.float = float;
    return { tag: "div", layout: "spacer", style, rect: rectOf(rect) };
  };

  const svgNode = (element: PageElement, rect: PageRect, node: CaptureElement) => {
    const clone = element.cloneNode(true);
    const sources = [element].concat(Array.from(element.querySelectorAll("*")));
    const copies = [clone].concat(Array.from(clone.querySelectorAll("*")));
    let vector = true;
    const hidden: PageElement[] = [];
    for (let index = 0; index < sources.length; index++) {
      const source = sources[index]!;
      const copy = copies[index];
      if (!copy) continue;
      if (SVG_TAGS.indexOf(source.localName) < 0) vector = false;
      const computed = win.getComputedStyle(source);
      if (computed.getPropertyValue("display") === "none") hidden.push(copy);
      for (const property of SVG_PAINT) {
        const value = computed.getPropertyValue(property);
        if (value) copy.setAttribute(property, value);
      }
      const opacity = computed.getPropertyValue("opacity");
      if (opacity && opacity !== "1") copy.setAttribute("opacity", opacity);
      if (source.localName === "stop") {
        copy.setAttribute("stop-color", computed.getPropertyValue("stop-color"));
        copy.setAttribute("stop-opacity", computed.getPropertyValue("stop-opacity"));
      }
      copy.removeAttribute("class");
      copy.removeAttribute("style");
      // A <use> of a symbol elsewhere in the page gets that symbol copied in.
      if (source.localName === "use") {
        const href = source.getAttribute("href") ?? source.getAttribute("xlink:href") ?? "";
        const target = href.charAt(0) === "#" ? doc.getElementById(href.slice(1)) : null;
        if (target && !element.contains(target)) clone.appendChild(target.cloneNode(true));
      }
    }
    for (const copy of hidden) copy.remove();
    clone.setAttribute("width", String(round(rect.width)));
    clone.setAttribute("height", String(round(rect.height)));
    const markup = new win.XMLSerializer().serializeToString(clone);
    if (vector && markup.length <= options.maxSvgChars && sources.length <= 300) {
      node.svg = markup;
      return;
    }
    const id = jobFor(
      `svg:${markup}`,
      `data:image/svg+xml;charset=utf-8,${encodeURIComponent(markup)}`,
      null,
      rect.width,
      rect.height,
    );
    if (id) node.image = id;
    node.tag = "img";
  };

  const pseudo = (
    element: PageElement,
    which: string,
    parent: PageStyle,
  ): CaptureElement | null => {
    const computed = win.getComputedStyle(element, which);
    const content = computed.getPropertyValue("content");
    if (!content || content === "none" || content === "normal") return null;
    if (computed.getPropertyValue("display") === "none") return null;
    const quoted = /^"((?:[^"\\]|\\.)*)"$/.exec(content);
    const text = quoted
      ? quoted[1]!
          .replace(/\\([0-9a-fA-F]{1,6}) ?/g, (_, hex: string) =>
            String.fromCodePoint(parseInt(hex, 16)),
          )
          .replace(/\\(.)/g, "$1")
      : "";
    nodes++;
    return {
      tag: "span",
      style: pick(computed, "span", parent, null),
      children: text ? [{ text }] : [],
    };
  };

  const visit = (
    list: ArrayLike<PageNode>,
    parent: PageStyle,
    depth: number,
    out: PreviewSnapshotNode[],
    reach: { bottom: number },
  ) => {
    const range = doc.createRange();
    const flexOrGrid = /flex|grid/.test(parent.getPropertyValue("display"));
    const preserves = /^pre|break-spaces/.test(parent.getPropertyValue("white-space"));
    for (const child of Array.from(list)) {
      if (child === scratch) continue;
      if (child.nodeType === 3) {
        const text = child.nodeValue ?? "";
        if (!text) continue;
        if (!preserves && !text.trim()) {
          if (!flexOrGrid && out.length > 0 && !("text" in out[out.length - 1]!))
            out.push({ text: " " });
          continue;
        }
        if (nodes >= options.maxNodes) {
          truncated = true;
          continue;
        }
        nodes++;
        out.push({ text: text.length > 64_000 ? text.slice(0, 64_000) : text });
        range.selectNodeContents(child);
        const box = range.getBoundingClientRect();
        if (box.height > 0) reach.bottom = Math.max(reach.bottom, box.bottom);
        continue;
      }
      if (child.nodeType !== 1) continue;
      const element = child as PageElement;
      if (element.localName === "slot" && element.assignedNodes) {
        const assigned = element.assignedNodes({ flatten: true });
        visit(assigned.length > 0 ? assigned : element.childNodes, parent, depth, out, reach);
        continue;
      }
      const node = capture(element, parent, depth + 1);
      if (!node) continue;
      out.push(node);
      const position = node.style?.position;
      if (node.rect && node.layout !== "fixed" && position !== "absolute")
        reach.bottom = Math.max(reach.bottom, node.rect.y + node.rect.height);
    }
  };

  const capture = (
    element: PageElement,
    parent: PageStyle | null,
    depth: number,
  ): CaptureElement | null => {
    const tag = element.localName;
    if (SKIPPED_TAGS.indexOf(tag) >= 0) return null;
    if (element.namespaceURI !== HTML && !(element.namespaceURI === SVG && tag === "svg")) {
      note(`Left out <${tag.slice(0, 20)}> content`);
      return null;
    }
    const computed = win.getComputedStyle(element);
    const display = computed.getPropertyValue("display");
    if (display === "none") return null;
    const position = computed.getPropertyValue("position");
    const box = element.getBoundingClientRect();
    const flows = position !== "absolute" && position !== "fixed";
    const placeholder = () =>
      flows && (box.width > 0 || box.height > 0) ? spacer(computed, box) : null;
    const visibility = computed.getPropertyValue("visibility");
    if (visibility === "hidden" || visibility === "collapse") return placeholder();
    const outside =
      box.bottom < 0 || box.top > viewportHeight || box.right < 0 || box.left > viewportWidth;
    if (outside && parent) return flows ? placeholder() : null;
    if (EMBEDS.indexOf(tag) >= 0) {
      note(`Left out an embedded <${tag}>; its space is kept`);
      return placeholder();
    }
    if (nodes >= options.maxNodes || depth >= options.maxDepth) {
      truncated = true;
      return placeholder();
    }
    nodes++;
    const style = pick(computed, tag, position === "fixed" ? null : parent, box);
    addFont(style["font-family"] ?? "");
    const node: CaptureElement = { tag, style, rect: rectOf(box) };
    if (position === "fixed") node.layout = "fixed";
    if (position === "sticky") {
      const inline = element.style;
      const previous = inline.getPropertyValue("position");
      const priority = inline.getPropertyPriority("position");
      inline.setProperty("position", "static", "important");
      const resting = element.getBoundingClientRect();
      if (previous) inline.setProperty("position", previous, priority);
      else inline.removeProperty("position");
      style.position = "relative";
      style.top = `${round(box.top - resting.top)}px`;
      style.left = `${round(box.left - resting.left)}px`;
      delete style.right;
      delete style.bottom;
    }
    const attrs: Record<string, string> = {};
    for (const name of ATTRIBUTES) {
      const value = element.getAttribute(name);
      if (value !== null) attrs[name] = value.slice(0, 2000);
    }
    const children: PreviewSnapshotNode[] = [];
    if (tag === "svg") svgNode(element, box, node);
    else if (tag === "img") {
      const url = element.currentSrc || element.src || "";
      const id = url ? jobFor(`img:${url}`, url, element, box.width, box.height) : null;
      if (id) node.image = id;
    } else if (tag === "canvas" || tag === "video") {
      const id = jobFor(`el:${jobs.size}`, null, element, box.width, box.height);
      if (id) node.image = id;
      node.tag = "img";
    } else if (tag === "input" || tag === "textarea" || tag === "select") {
      const type = (element.getAttribute("type") ?? "").toLowerCase();
      const value = element.value ?? "";
      if (element.disabled) attrs.disabled = "";
      if (tag === "select") {
        const chosen = element.options?.[element.selectedIndex ?? -1]?.text ?? "";
        children.push({
          tag: "option",
          attrs: { selected: "" },
          children: chosen ? [{ text: chosen }] : [],
        });
      } else if (tag === "textarea") {
        if (value) children.push({ text: value.slice(0, 64_000) });
      } else if (type === "checkbox" || type === "radio") {
        if (element.checked) attrs.checked = "";
      } else if (value) {
        // A password never leaves the page: its dots are drawn instead.
        attrs.value =
          type === "password" ? "•".repeat(Math.min(value.length, 32)) : value.slice(0, 2000);
      }
    } else if (tag === "progress" || tag === "meter") {
      if (element.value !== undefined) attrs.value = String(element.value);
    } else {
      const reach = { bottom: -Infinity };
      const before = pseudo(element, "::before", computed);
      if (before) children.push(before);
      visit(
        element.shadowRoot ? element.shadowRoot.childNodes : element.childNodes,
        computed,
        depth,
        children,
        reach,
      );
      const after = pseudo(element, "::after", computed);
      if (after) children.push(after);
      if (reach.bottom > -Infinity)
        node.contentHeight = round(
          reach.bottom -
            box.top +
            px(computed.getPropertyValue("padding-bottom")) +
            px(computed.getPropertyValue("border-bottom-width")),
        );
      if (
        children.length === 0 &&
        (box.width === 0 || box.height === 0) &&
        tag !== "br" &&
        tag !== "hr" &&
        parent
      ) {
        nodes--;
        return null;
      }
    }
    if (children.length > 0) node.children = children;
    if (Object.keys(attrs).length > 0) node.attrs = attrs;
    return node;
  };

  const remaining = () => Math.max(0, options.deadlineMs - (Date.now() - started));
  const load = (url: string, cors: boolean) =>
    new Promise<PageImage | null>((resolve) => {
      const image = new win.Image();
      if (cors) image.crossOrigin = "anonymous";
      const timer = win.setTimeout(() => resolve(null), remaining());
      image.addEventListener("load", () => {
        win.clearTimeout(timer);
        resolve(image);
      });
      image.addEventListener("error", () => {
        win.clearTimeout(timer);
        resolve(null);
      });
      image.src = url;
    });
  let imageChars = 0;
  /** Draws a source no larger than the page shows it (at up to 2x), as WebP or PNG data. */
  const encode = (source: PageElement, naturalWidth: number, naturalHeight: number, job: Job) => {
    if (naturalWidth <= 0 || naturalHeight <= 0) return null;
    const ratio = Math.min(win.devicePixelRatio || 1, 2);
    let scale = Math.min(
      1,
      Math.max((job.width * ratio) / naturalWidth, (job.height * ratio) / naturalHeight) || 1,
      options.maxImageEdge / Math.max(naturalWidth, naturalHeight),
    );
    for (let attempt = 0; attempt < 4; attempt++) {
      const canvas = doc.createElement("canvas") as PageCanvas;
      canvas.width = Math.max(1, Math.round(naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(naturalHeight * scale));
      const context = canvas.getContext("2d");
      if (!context) return null;
      context.drawImage(source, 0, 0, canvas.width, canvas.height);
      let url = canvas.toDataURL("image/webp", 0.86);
      let mimeType: "image/webp" | "image/png" = "image/webp";
      if (url.indexOf("data:image/webp") !== 0) {
        url = canvas.toDataURL("image/png");
        mimeType = "image/png";
      }
      const data = url.slice(url.indexOf(",") + 1);
      if (data.length <= 2_700_000) return { mimeType, data };
      scale *= 0.7;
    }
    return null;
  };
  const sameOrigin = (url: string) => {
    if (/^(?:data|blob):/i.test(url)) return true;
    try {
      return new URL(url, win.location.href).origin === win.location.origin;
    } catch {
      return false;
    }
  };
  const read = async (job: Job) => {
    const element = job.element;
    try {
      if (element && element.localName === "canvas")
        return encode(element, element.width ?? 0, element.height ?? 0, job);
      if (element && element.localName === "video")
        return (element.readyState ?? 0) >= 2
          ? encode(element, element.videoWidth ?? 0, element.videoHeight ?? 0, job)
          : null;
      if (element && element.complete && (element.naturalWidth ?? 0) > 0) {
        try {
          return encode(element, element.naturalWidth ?? 0, element.naturalHeight ?? 0, job);
        } catch {
          // A cross-origin image taints the canvas: read it again below with CORS.
        }
      }
    } catch {
      return null;
    }
    if (!job.url) return null;
    const image = await load(job.url, !sameOrigin(job.url));
    if (!image) return null;
    try {
      return encode(image, image.naturalWidth ?? 0, image.naturalHeight ?? 0, job);
    } catch {
      return null;
    }
  };

  try {
    const root = capture(doc.documentElement, null, 0) ?? { tag: "html", style: {} };
    doc.fonts?.forEach((face) => {
      if (face.status === "loaded") addFont(face.family);
    });
    const images: Array<{ id: string; mimeType: "image/webp" | "image/png"; data: string }> = [];
    let unread = 0;
    let overBudget = 0;
    const results = await Promise.all(
      Array.from(jobs.values()).map(async (job) => ({ job, image: await read(job) })),
    );
    for (const { job, image } of results) {
      if (!image) unread++;
      else if (imageChars + image.data.length > options.maxImageChars) overBudget++;
      else {
        imageChars += image.data.length;
        images.push({ id: job.id, ...image });
      }
    }
    if (unread > 0)
      note(
        `Left out ${unread} image${unread === 1 ? "" : "s"} the page did not let Matter read (cross-origin without CORS, or not loaded)`,
      );
    if (overBudget > 0)
      note(
        `Left out ${overBudget} image${overBudget === 1 ? "" : "s"} over the snapshot's size budget`,
      );
    return {
      url: win.location.href.slice(0, 4096),
      title: doc.title.slice(0, 1000),
      viewport: { width: viewportWidth, height: viewportHeight },
      scroll: { x: win.scrollX, y: win.scrollY },
      root,
      fonts,
      images,
      skipped,
      truncated,
    };
  } finally {
    scratch.remove();
  }
}

/** Keeps the capture in the page as ASCII-only JSON, read back in chunks by the agent tool. */
async function stashPreviewSnapshotInPage(
  pending: Promise<unknown>,
  key: string,
): Promise<{ length: number }> {
  const json = JSON.stringify(await pending).replace(
    /[\u007f-\uffff]/g,
    (char) => `\\u${`000${char.charCodeAt(0).toString(16)}`.slice(-4)}`,
  );
  (globalThis as unknown as Record<string, unknown>)[key] = json;
  return { length: json.length };
}

/** The desktop renderer's expression: resolves to the snapshot itself. */
export const previewSnapshotCaptureExpression = (
  options: PreviewSnapshotCaptureOptions = PREVIEW_SNAPSHOT_CAPTURE_DEFAULTS,
) => `(${capturePreviewSnapshotInPage.toString()})(${JSON.stringify(options)})`;

/** Characters per read: base64 of this many ASCII characters stays under evaluate's 64 KB. */
export const PREVIEW_SNAPSHOT_CHUNK_CHARS = 45_000;

/** The agent tool's expressions: capture into `window[key]`, read slices, then clean up. */
export const previewSnapshotStashExpression = (
  key: string,
  options: PreviewSnapshotCaptureOptions = PREVIEW_SNAPSHOT_CAPTURE_DEFAULTS,
) =>
  `(${stashPreviewSnapshotInPage.toString()})(${previewSnapshotCaptureExpression(options)}, ${JSON.stringify(key)})`;

export const previewSnapshotChunkExpression = (key: string, start: number, end: number) =>
  `(function(k,s,e){var v=window[k];return typeof v==="string"?btoa(v.slice(s,e)):null})(${JSON.stringify(key)},${start},${end})`;

export const previewSnapshotCleanupExpression = (key: string) =>
  `(function(k){delete window[k];return true})(${JSON.stringify(key)})`;
