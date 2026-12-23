import { extractReplyExcerpt } from "@t3tools/client-runtime/matter/message-reply";
import { isCompleteTurnItemRow } from "@t3tools/client-runtime/state/threads";
import type { MatterChatArtifact } from "@t3tools/contracts";
import { loadOptionalChunk } from "../../lib/chunkReloadGuard";
import { compactDynamicToolOutput, isChatArtifactWrite } from "@t3tools/shared/toolOutput";

export type ChatArtifactTurnItemRow = Parameters<typeof isCompleteTurnItemRow>[0];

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

export function extractArtifactExcerpt(
  content: string,
  kind: Exclude<MatterChatArtifact["kind"], "ui">,
  title: string,
  maxChars = 160,
): string {
  if (!content) return "";
  const normalizedTitle = normalizeText(title).toLowerCase();
  let plain: string;
  if (kind === "html") {
    const cleaned = stripHtmlBlocks(content).replace(
      /<title\b[^>]*>([\s\S]*?)<\/title>/gi,
      (_match, inner: string) => {
        const decoded = normalizeText(decodeHtmlEntities(inner));
        return decoded.toLowerCase() === normalizedTitle ? " " : ` ${decoded} `;
      },
    );
    plain = decodeHtmlEntities(cleaned.replace(/<[^>]+>/g, " "));
  } else if (kind === "react") {
    plain = extractReactExcerpt(content, title);
  } else {
    const cleaned = stripHtmlBlocks(content)
      .replace(/^#+\s*/gm, "")
      .replace(/<[^>]+>/g, " ");
    plain = decodeHtmlEntities(cleaned);
  }
  return extractReplyExcerpt(plain, maxChars);
}

/** An artifact card's line of text. The generated-interface reader (its schema is large) loads for one. */
export async function readArtifactExcerpt(
  content: string,
  { kind, title }: Pick<MatterChatArtifact, "kind" | "title">,
): Promise<string> {
  if (kind !== "ui") return extractArtifactExcerpt(content, kind, title);
  try {
    const { extractMatterUiExcerpt } = await loadOptionalChunk(
      () => import("@t3tools/shared/matterJsonRenderCatalog"),
    );
    return extractMatterUiExcerpt(content, title);
  } catch {
    return "";
  }
}

export function chatArtifactCardsByRun(
  visibleTurnItems: ReadonlyArray<ChatArtifactTurnItemRow>,
  threadId: string,
  items: ReadonlyArray<MatterChatArtifact>,
): ReadonlyMap<string, ReadonlyArray<MatterChatArtifact>> {
  const byRun = new Map<string, MatterChatArtifact[]>();
  if (items.length === 0) return byRun;

  const itemsById = new Map<string, MatterChatArtifact>();
  for (const item of items) {
    itemsById.set(item.id, item);
  }

  const perRunMaps = new Map<string, Map<string, MatterChatArtifact>>();
  for (const row of visibleTurnItems) {
    if (!isCompleteTurnItemRow(row)) continue;
    const { item } = row;
    if (
      item.type !== "dynamic_tool" ||
      item.status !== "completed" ||
      !item.runId ||
      !isChatArtifactWrite(item.toolName) ||
      row.visibility !== "local" ||
      row.sourceThreadId !== threadId ||
      item.threadId !== threadId
    ) {
      continue;
    }
    const output = compactDynamicToolOutput(item.output, item.toolName);
    if (!output || output.isError || !output.artifact || output.artifact.threadId !== threadId) {
      continue;
    }
    const ref = output.artifact;
    const live = itemsById.get(ref.id);
    if (!live) continue;

    const turnItem: MatterChatArtifact = {
      ...live,
      version: ref.version,
      title: ref.title,
      kind: ref.kind,
    };
    let runMap = perRunMaps.get(item.runId);
    if (!runMap) {
      runMap = new Map();
      perRunMaps.set(item.runId, runMap);
    }
    const existing = runMap.get(ref.id);
    if (!existing || turnItem.version >= existing.version) {
      runMap.set(ref.id, turnItem);
    }
  }

  for (const [runId, runMap] of perRunMaps) {
    byRun.set(runId, Array.from(runMap.values()));
  }
  return byRun;
}
