import { exceedsMatterArtifactLimit } from "@t3tools/contracts/matterBotArtifacts";
import {
  ARTIFACT_HTML_TAGS,
  ARTIFACT_SVG_TAGS,
  isArtifactFrameScript,
} from "./matterArtifactFrame.ts";
import { foldArtifactMedia } from "./matterArtifactMedia.ts";
import { escapeHtml, type ReaderParts, type ReaderView } from "./matterArtifactReaderPage.ts";

/**
 * A page on its way to Matter's page host: one line of JSON, then its parts. The host trusts none of
 * it. It builds the page around the parts with its own scripts and policy, takes a part only when it
 * can't leave its place, and makes the source view from what Copy and Download hold.
 */

export interface HostedPageMeta {
  readonly name: string | null;
  readonly expiresAt: string | null;
  /** Ends the page later without signing in. The host keeps only its hash. */
  readonly key: string;
}
type Bytes = Uint8Array<ArrayBuffer>;
export interface HostedPageUpload extends HostedPageMeta {
  readonly page: ReaderParts<Bytes>;
}

/** A page of the largest size holds what its author wrote as its source and as its preview. */
export const HOSTED_PAGE_MAX_BYTES = 12 * 1024 * 1024;
const HEAD_BYTES = 4_096;
const KINDS = new Set(["doc", "html", "react", "ui"]);
const NAME = /^[a-z0-9][a-z0-9-]{1,62}[a-z0-9]$/;
const INSTANT = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/;
const STYLE_HASH = /^'sha256-[\w+/]{43}='$/;

// The formatting `documentBody` writes. Nothing in it loads, links, runs or carries an attribute of its own.
const NOT_DOCUMENT =
  /<(?!\/?(?:p|h[2-6]|strong|em|del|blockquote|ul|ol|li|table|thead|tbody|tr|th|td|pre|code|sup|aside|div)>|br>|hr>|ol start="\d{1,10}">|li class="task">|input type="checkbox" disabled(?: checked)?>|div class="scroll">)/;
const FRAME_TAG = `\\/?(?:${[...ARTIFACT_HTML_TAGS, ...ARTIFACT_SVG_TAGS].join("|")})(?:[\\s/]|&gt;)`;
const NOT_A_TAG = new RegExp(`&lt;(?!${FRAME_TAG})`, "gi");
// Escaped once for its attribute, with no element the reader doesn't allow. The policy already stops
// what such an element could do, bar a browser that looks up or connects to a host it only names.
const NOT_FRAMED = new RegExp(`["<]|&(?!(?:amp|gt|quot);|lt;${FRAME_TAG})`, "i");
const NOT_STYLE = /["<]|&(?!(?:amp|gt|quot);)/;

const LESS_THAN = 0x3c;
const text = (bytes: Bytes) => new TextDecoder().decode(bytes);

const partsOf = <T>({ data, view }: ReaderParts<T>): ReadonlyArray<T> => {
  switch (view.type) {
    case "doc":
      return [data, view.body];
    case "source":
      return [data];
    case "ui":
      return [data, view.spec];
    case "frame":
      return [data, view.css, view.markup];
  }
};

export function encodeHostedPage(
  page: ReaderParts<string>,
  { name, expiresAt, key }: HostedPageMeta,
): Bytes {
  const { kind, title, version, followLatest, view } = page;
  // A `<` that opens no tag is inside an attribute's text, where it reads the same escaped.
  const safe =
    view.type === "frame"
      ? { ...page, view: { ...view, markup: view.markup.replace(NOT_A_TAG, "&amp;lt;") } }
      : page;
  const encoder = new TextEncoder();
  const parts = partsOf(safe).map((part) => encoder.encode(part));
  const frame =
    view.type === "frame"
      ? { styleHash: view.styleHash, scripts: view.scripts, answer: view.answer }
      : {};
  const head = encoder.encode(
    `${JSON.stringify({
      kind,
      title,
      version,
      followLatest,
      name,
      expiresAt,
      key,
      view: {
        type: view.type,
        ...frame,
      },
      parts: parts.map(({ byteLength }) => byteLength),
    })}\n`,
  );
  return concatBytes([head, ...parts]);
}

export function concatBytes(parts: ReadonlyArray<Uint8Array>): Bytes {
  const whole = new Uint8Array(parts.reduce((size, part) => size + part.byteLength, 0));
  let at = 0;
  for (const part of parts) {
    whole.set(part, at);
    at += part.byteLength;
  }
  return whole;
}

type Head = Record<string, unknown> & { view?: Record<string, unknown> };

function readHead(line: Bytes): Head | null {
  try {
    const head: unknown = JSON.parse(text(line));
    return head && typeof head === "object" ? (head as Head) : null;
  } catch {
    return null;
  }
}

/** What its author wrote, or null when Matter would not have saved it. */
function readWritten(data: Bytes): string | null {
  try {
    const binary = atob(text(data));
    const bytes = new Uint8Array(binary.length);
    for (let at = 0; at < bytes.length; at++) bytes[at] = binary.charCodeAt(at);
    const written = new TextDecoder("utf-8", { fatal: false, ignoreBOM: true }).decode(bytes);
    return exceedsMatterArtifactLimit(written) ? null : written;
  } catch {
    return null;
  }
}
/** The source as `prepareReaderPage` shows it. */
const sourceOf = (written: string) =>
  new TextEncoder().encode(escapeHtml(foldArtifactMedia(written).text)) as Bytes;

function readView(view: Head["view"], parts: ReadonlyArray<Bytes>): ReaderView<Bytes> | null {
  const [data, first, second] = parts;
  const written = data ? readWritten(data) : null;
  if (!view || written === null) return null;
  const { type, styleHash, scripts, answer } = view;
  if (type === "doc")
    return first && parts.length === 2 && !NOT_DOCUMENT.test(text(first))
      ? { type, body: first }
      : null;
  if (type === "source") return parts.length === 1 ? { type, source: sourceOf(written) } : null;
  if (type === "ui")
    return first && parts.length === 2 && !first.includes(LESS_THAN)
      ? { type, source: sourceOf(written), spec: first }
      : null;
  if (
    type !== "frame" ||
    !first ||
    !second ||
    parts.length !== 3 ||
    !Array.isArray(scripts) ||
    !scripts.every(isArtifactFrameScript) ||
    new Set(scripts).size !== scripts.length ||
    (styleHash === null
      ? first.byteLength > 0
      : typeof styleHash !== "string" || !STYLE_HASH.test(styleHash)) ||
    NOT_STYLE.test(text(first)) ||
    NOT_FRAMED.test(text(second))
  )
    return null;
  return {
    type,
    source: sourceOf(written),
    css: first,
    markup: second,
    styleHash: styleHash as string | null,
    scripts,
    answer: answer === true,
  };
}

/** What was uploaded, or null when any of it is not what `encodeHostedPage` would send. */
export function decodeHostedPage(body: Bytes): HostedPageUpload | null {
  const end = body.subarray(0, HEAD_BYTES).indexOf(0x0a);
  const head = end < 0 ? null : readHead(body.subarray(0, end));
  if (!head || !Array.isArray(head.parts)) return null;
  const parts: Bytes[] = [];
  let at = end + 1;
  for (const size of head.parts) {
    if (!Number.isSafeInteger(size) || size < 0 || at + size > body.byteLength) return null;
    parts.push(body.subarray(at, at + size));
    at += size;
  }
  const [data] = parts;
  const { kind, title, version, followLatest, name, expiresAt, key } = head;
  if (
    at !== body.byteLength ||
    !data ||
    typeof kind !== "string" ||
    !KINDS.has(kind) ||
    typeof title !== "string" ||
    !title.trim() ||
    title.length > 160 ||
    typeof version !== "number" ||
    !Number.isSafeInteger(version) ||
    version < 1 ||
    (name !== null && (typeof name !== "string" || !NAME.test(name))) ||
    (expiresAt !== null &&
      (typeof expiresAt !== "string" ||
        !INSTANT.test(expiresAt) ||
        !Number.isFinite(Date.parse(expiresAt)))) ||
    typeof key !== "string" ||
    !/^[\w-]{43}$/.test(key)
  )
    return null;
  const view = readView(head.view, parts);
  if (!view) return null;
  return {
    page: {
      kind: kind as ReaderParts<Bytes>["kind"],
      title,
      version,
      followLatest: followLatest === true,
      data,
      view,
    },
    name,
    expiresAt,
    key,
  };
}
