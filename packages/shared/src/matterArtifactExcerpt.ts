import type { MatterChatArtifact } from "@t3tools/contracts/matterChatArtifacts";

type Kind = MatterChatArtifact["kind"];
const NAMED_HTML_ENTITIES: Readonly<Record<string, string>> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  mdash: String.fromCodePoint(0x2014),
  ndash: String.fromCodePoint(0x2013),
};

function decodeHtmlEntities(text: string): string {
  return text.replace(
    /&(amp|lt|gt|quot|apos|nbsp|mdash|ndash|#39|#(\d+)|#x([0-9a-f]+));/gi,
    (match, name: string, dec: string | undefined, hex: string | undefined) => {
      if (dec !== undefined) {
        const code = Number.parseInt(dec, 10);
        return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
      }
      if (hex !== undefined) {
        const code = Number.parseInt(hex, 16);
        return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
      }
      const lower = name.toLowerCase();
      if (lower === "#39") return "'";
      return NAMED_HTML_ENTITIES[lower] ?? match;
    },
  );
}

function normalizeText(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function stripHtmlBlocks(content: string): string {
  return content
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<style\b[^>]*>[\s\S]*?(?:<\/style>|$)/gi, " ")
    .replace(/<script\b[^>]*>[\s\S]*?(?:<\/script>|$)/gi, " ");
}

function extractReactExcerpt(content: string, title: string): string {
  const withoutComments = stripHtmlBlocks(content)
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/^\s*\/\/.*$/gm, " ")
    .replace(/^\s*import\b[\s\S]*?(?:;|\n)/gm, " ");
  const normalizedTitle = normalizeText(title).toLowerCase();
  const segments: string[] = [];
  for (const match of withoutComments.matchAll(
    /<[a-zA-Z][a-zA-Z0-9._-]*(?:\s[^<>]*)?>([^<{}]+)<\/[a-zA-Z][a-zA-Z0-9._-]*>/g,
  )) {
    const raw = match[1];
    if (!raw) continue;
    const text = normalizeText(decodeHtmlEntities(raw));
    if (!text || !/[A-Za-z0-9]/.test(text)) continue;
    segments.push(text);
  }
  if (segments.length === 0) return "";
  if (segments.length > 1 && segments[0]?.toLowerCase() === normalizedTitle) {
    return segments.slice(1).join(" ");
  }
  return segments.join(" ");
}

const INLINE_DATA = /data:[\w.+/-]{1,80};base64,[A-Za-z0-9+/=]+/g;

/** The words a page or document shows, without its markup, styles, title or inline files. */
export function artifactPlainText(
  source: string,
  kind: Exclude<Kind, "ui">,
  title: string,
): string {
  // A card needs one line, so a huge page is read only at its start.
  const content = source
    .slice(0, 1_048_576)
    .replace(INLINE_DATA, "")
    .slice(0, 65_536)
    .replace(/<[^>]*$/, "");
  if (kind === "react") return extractReactExcerpt(content, title);
  if (kind === "doc") {
    return decodeHtmlEntities(
      stripHtmlBlocks(content)
        .replace(/^#+\s*/gm, "")
        .replace(/<[^>]+>/g, " "),
    );
  }
  const normalizedTitle = normalizeText(title).toLowerCase();
  const cleaned = stripHtmlBlocks(content).replace(
    /<title\b[^>]*>([\s\S]*?)<\/title>/gi,
    (_match, inner: string) => {
      const decoded = normalizeText(decodeHtmlEntities(inner));
      return decoded.toLowerCase() === normalizedTitle ? " " : ` ${decoded} `;
    },
  );
  return decodeHtmlEntities(cleaned.replace(/<[^>]+>/g, " "));
}
