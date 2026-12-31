import type { OrchestrationV2TurnItem } from "@t3tools/contracts/orchestrationV2";

import { subagentCardDetail } from "../state/subagentDisplay.ts";

export type MatterSubagentTone = "running" | "done" | "failed" | "stopped" | "idle";

export function matterSubagentTone(status: OrchestrationV2TurnItem["status"]): MatterSubagentTone {
  switch (status) {
    case "pending":
    case "running":
    case "waiting":
      return "running";
    case "completed":
      return "done";
    case "failed":
      return "failed";
    case "idle":
      return "idle";
    case "cancelled":
    case "interrupted":
      return "stopped";
  }
}

const FILLER = new Set(["a", "an", "and", "for", "of", "the", "then", "to"]);
const TIME_UNIT = /^(s|secs?|seconds?|m|mins?|minutes?|h|hrs?|hours?)$/;

/** Content words, with "75s" and "75 seconds" both reduced to "75". */
function words(text: string): ReadonlyArray<string> {
  return text
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .map((word) => word.replace(/^(\d+)[a-z]+$/, "$1"))
    .filter((word) => word !== "" && !FILLER.has(word) && !TIME_UNIT.test(word));
}

// An absolute or home path of two segments or more, not part of a URL or a word ("and/or").
const ABSOLUTE_PATH = /(?<![\w:/.~])~?\/(?:[^\s/`'"()<>[\]]+\/)+([^\s/`'"()<>[\]]+)/g;

const TABLE_ROW = /^\s*\|.*\|\s*$/;
const TABLE_RULE = /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/;

/**
 * A subagent's progress or result as one plain line: upstream's card detail also drops tables,
 * headings, quotes and emphasis markers, which a one-line row would otherwise show raw, and
 * absolute paths shrink to their file name (the child's transcript keeps them whole).
 */
export function matterSubagentDetail(
  detail: string | null | undefined,
  title?: string,
): string | null {
  if (!detail) return null;
  const plain = detail
    .split(/\r?\n/)
    .filter((line) => !TABLE_ROW.test(line) && !TABLE_RULE.test(line))
    .map((line) => line.replace(/^\s{0,3}#{1,6}\s+/, "").replace(/^\s*>\s?/, ""))
    .join("\n")
    .replace(/(\*\*|__)(?=\S)([\s\S]*?\S)\1/g, "$2")
    .replace(/(^|[\s(])([*_])(?=\S)([^*_\n]*?\S)\2(?=[\s).,;:!?]|$)/gm, "$1$3")
    .replace(/~~(?=\S)([\s\S]*?\S)~~/g, "$1")
    .replace(ABSOLUTE_PATH, "$1");
  // Live progress arrives as "Running <step>"; the row's mark already says it runs.
  const line = subagentCardDetail(plain.replace(/^\s*Running\s+(?=\S)/, ""));
  if (line === null || title === undefined) return line;
  // A live step that only restates the task ("Sleep for 75 seconds") adds nothing; callers
  // pass no title for a settled result, so a reply such as "ok" still shows.
  const titleWords = new Set(words(title));
  return words(line).every((word) => titleWords.has(word)) ? null : line;
}

export interface MatterSubagentCounts {
  readonly running: number;
  readonly done: number;
  readonly failed: number;
  readonly stopped: number;
  readonly idle: number;
}

export function matterSubagentCounts(
  statuses: ReadonlyArray<OrchestrationV2TurnItem["status"]>,
): MatterSubagentCounts {
  const counts = { running: 0, done: 0, failed: 0, stopped: 0, idle: 0 };
  for (const status of statuses) counts[matterSubagentTone(status)] += 1;
  return counts;
}

export interface MatterSubagentBatchNames {
  readonly names: string;
  readonly overflow: number;
}

const MAX_BATCH_NAME_LENGTH = 30;

function trimBatchName(title: string, shorten: boolean): string {
  const collapsed = title.trim().replace(/\s+/g, " ");
  if (!shorten || collapsed.length <= MAX_BATCH_NAME_LENGTH) return collapsed;
  const slice = collapsed.slice(0, MAX_BATCH_NAME_LENGTH);
  const lastSpace = slice.lastIndexOf(" ");
  const cut =
    lastSpace >= Math.floor(MAX_BATCH_NAME_LENGTH * 0.55) ? slice.slice(0, lastSpace) : slice;
  return `${cut.replace(/[,:;.\-–—]+$/, "")}…`;
}

/**
 * Compact inline preview of a subagent batch's member titles ("Teardown Rakazo repo, Audit API",
 * with `overflow` for remaining members past `maxVisible`). Skips empty or generic fallback titles
 * so anonymous batches stay clean ("2 subagents") rather than repeating "Subagent".
 */
export function matterSubagentBatchNames(
  titles: ReadonlyArray<string>,
  options?: { readonly fallbackTitle?: string; readonly maxVisible?: number },
): MatterSubagentBatchNames | null {
  const maxVisible = options?.maxVisible ?? 2;
  const fallback = options?.fallbackTitle?.trim().toLowerCase();
  const meaningful: string[] = [];
  for (const raw of titles) {
    const trimmed = raw.trim().replace(/\s+/g, " ");
    if (!trimmed) continue;
    if (fallback && trimmed.toLowerCase() === fallback) continue;
    meaningful.push(trimmed);
  }
  if (meaningful.length === 0) return null;
  const shown = meaningful.slice(0, maxVisible);
  const shorten = shown.length > 1;
  return {
    names: shown.map((title) => trimBatchName(title, shorten)).join(", "),
    overflow: Math.max(0, titles.length - shown.length),
  };
}
