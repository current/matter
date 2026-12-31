import { extractReplyExcerpt } from "@t3tools/client-runtime/matter/message-reply";
import { isCompleteTurnItemRow } from "@t3tools/client-runtime/state/threads";
import type { MatterChatArtifact } from "@t3tools/contracts/matterChatArtifacts";
import { artifactPlainText } from "@t3tools/shared/matterArtifactExcerpt";
import { chatArtifactFromToolItem } from "@t3tools/shared/toolOutput";

import { loadOptionalChunk } from "../../lib/chunkReloadGuard";

export type ChatArtifactTurnItemRow = Parameters<typeof isCompleteTurnItemRow>[0];

export function extractArtifactExcerpt(
  content: string,
  kind: Exclude<MatterChatArtifact["kind"], "ui">,
  title: string,
  maxChars = 160,
): string {
  return extractReplyExcerpt(artifactPlainText(content, kind, title), maxChars);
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

/** `excerpt` is absent when an older host left it for the client to read. */
export type ChatArtifactCard = Omit<MatterChatArtifact, "turns"> & { excerpt?: string };

/**
 * The cards each run leaves. The host records them as an artifact is saved; the turn's own tool
 * calls fill in for hosts and saves from before it did.
 */
export function chatArtifactCardsByRun(
  visibleTurnItems: ReadonlyArray<ChatArtifactTurnItemRow>,
  threadId: string,
  items: ReadonlyArray<MatterChatArtifact>,
): ReadonlyMap<string, ReadonlyArray<ChatArtifactCard>> {
  const byRun = new Map<string, ChatArtifactCard[]>();
  if (items.length === 0) return byRun;

  const itemsById = new Map(items.map(({ turns: _, ...item }) => [item.id, item]));
  const perRunMaps = new Map<string, Map<string, ChatArtifactCard>>();
  const add = (runId: string, card: ChatArtifactCard) => {
    const runMap = perRunMaps.get(runId) ?? new Map<string, ChatArtifactCard>();
    perRunMaps.set(runId, runMap);
    const existing = runMap.get(card.id);
    if (!existing || card.version > existing.version) runMap.set(card.id, card);
  };
  for (const { turns, ...item } of items) {
    for (const { runId, ...turn } of turns ?? []) add(runId, { ...item, ...turn });
  }
  for (const row of visibleTurnItems) {
    if (!isCompleteTurnItemRow(row)) continue;
    const { item } = row;
    if (
      item.type !== "dynamic_tool" ||
      item.status !== "completed" ||
      !item.runId ||
      row.visibility !== "local" ||
      row.sourceThreadId !== threadId ||
      item.threadId !== threadId
    ) {
      continue;
    }
    const ref = chatArtifactFromToolItem(item, threadId);
    if (!ref) continue;
    const live = itemsById.get(ref.id);
    if (!live) continue;

    add(item.runId, { ...live, version: ref.version, title: ref.title, kind: ref.kind });
  }

  for (const [runId, runMap] of perRunMaps) {
    byRun.set(runId, Array.from(runMap.values()));
  }
  return byRun;
}
