import {
  summarizeMatterAiStatusPhases,
  type MatterAiStatusPhase,
  type MatterAiStatusPhaseCount,
} from "@t3tools/client-runtime/matter/ai-status";
import { parseMatterBotCardReceiptId, type MatterBotCardRef } from "@t3tools/contracts";
import { matterCardFromToolItem } from "@t3tools/shared/matterBotCardOutput";

/**
 * A bot card's tool call: a finished call whose output names a card (`matterCard`). A bot chat
 * keeps it as a row of its own, never inside a run's activity line.
 */
export function isMatterBotCardItem(item: {
  readonly type: string;
  readonly toolName?: string | null;
  readonly status?: string;
  readonly output?: unknown;
}): boolean {
  return botCardRefOfItem(item) !== undefined;
}

export function botCardRefOfItem(item: {
  readonly type: string;
  readonly toolName?: string | null;
  readonly status?: string;
  readonly output?: unknown;
}): MatterBotCardRef | undefined {
  return item.type === "dynamic_tool" && item.status === "completed"
    ? matterCardFromToolItem({ toolName: item.toolName, output: item.output })
    : undefined;
}

/** The queued message telling a bot what the user did on its card, drawn as a receipt line. */
export const isMatterBotCardReceipt = (item: {
  readonly type: string;
  readonly messageId?: string;
}) =>
  item.type === "user_message" &&
  item.messageId !== undefined &&
  parseMatterBotCardReceiptId(item.messageId) !== null;

/**
 * A run's activity as one string, so a row that carries it compares by value and a streamed token
 * re-renders nothing that didn't change ("reading:2,browsing:1").
 */
export function encodeBotActivity(phases: ReadonlyArray<MatterAiStatusPhase>): string {
  return summarizeMatterAiStatusPhases(phases)
    .map(({ phase, count }) => `${phase}:${count}`)
    .join(",");
}

export function decodeBotActivity(activity: string): ReadonlyArray<MatterAiStatusPhaseCount> {
  if (activity.length === 0) return [];
  return activity.split(",").flatMap((part) => {
    const [phase, count] = part.split(":");
    const value = Number(count);
    return phase && Number.isInteger(value) && value > 0
      ? [{ phase: phase as MatterAiStatusPhase, count: value }]
      : [];
  });
}

/** Bot messages within this long of the one before share its avatar and name, as rooms group them. */
export const BOT_GROUP_GAP_MS = 5 * 60_000;

/**
 * A " · " after a link stays on the link's line: a word joiner takes the space before it, so no
 * line of a bot's reply starts with the separator and the chip's own inset is its only gap.
 */
export function glueLinkSeparators(markdown: string): string {
  return markdown.replace(/(\]\([^()\s]*\))[ \t]+·(?=[ \t])/gu, "$1\u2060·");
}

/** Plain words only, maybe with inline code: the bubble can lay these out itself. */
export function isPlainBubbleText(text: string): boolean {
  const trimmed = text.trim();
  return trimmed.length > 0 && !/[\n`|*_<\\]|\]\(|^(?:[#>]|[-+]\s|\d+[.)]\s)/u.test(trimmed);
}

export interface BubbleRun {
  readonly text: string;
  readonly code: boolean;
}

/**
 * A reply React Native's own text can lay out to find its lines: plain words, or plain words with
 * inline code spans, as the runs to set. Null otherwise.
 */
export function bubbleMeasureRuns(text: string): readonly BubbleRun[] | null {
  const parts = text.trim().split(/(`[^`\n]+`)/u);
  const prose = parts.filter((_, index) => index % 2 === 0).join("x");
  if (!isPlainBubbleText(prose === "" ? "x" : prose)) return null;
  return parts
    .map((part, index) => ({
      text: index % 2 === 1 ? part.slice(1, -1) : part,
      code: index % 2 === 1,
    }))
    .filter((run) => run.text.length > 0);
}

/**
 * The runs of each laid-out line without the spaces it broke at, so the lines measured alone give
 * the ink a bubble ends on. `lines` are the laid-out lines' texts, which together spell the runs.
 */
export function bubbleInkLines(
  runs: readonly BubbleRun[],
  lines: readonly string[],
): readonly (readonly BubbleRun[])[] {
  let start = 0;
  return lines.map((line) => {
    const end = start + line.trimEnd().length;
    const out: BubbleRun[] = [];
    let at = 0;
    for (const run of runs) {
      const from = Math.max(start, at);
      const to = Math.min(end, at + run.text.length);
      if (to > from) out.push({ text: run.text.slice(from - at, to - at), code: run.code });
      at += run.text.length;
    }
    start += line.length;
    return out;
  });
}

/**
 * Narrowing a reply's bubble to its longest line: the markdown view reports its full width once its
 * text wraps, so a hidden copy is laid out at a few widths per frame, and the bubble takes the
 * narrowest one that keeps the copy's height, which is its longest line.
 */
export interface BubbleFitSearch {
  /** The copy's height at the bubble's full width, once laid out. */
  readonly height: number | null;
  /** The widest width known to wrap more lines. */
  readonly lo: number;
  /** The narrowest width known to keep the height. */
  readonly hi: number;
}

/** Probes per frame, and how close the search gets before it stops. */
const BUBBLE_FIT_PROBES = 3;
const BUBBLE_FIT_TOLERANCE = 0.5;

export function startBubbleFit(maxWidth: number): BubbleFitSearch {
  return { height: null, lo: 0, hi: maxWidth };
}

export function bubbleFitProbes(search: BubbleFitSearch): readonly number[] {
  const step = (search.hi - search.lo) / (BUBBLE_FIT_PROBES + 1);
  const inside = Array.from(
    { length: BUBBLE_FIT_PROBES },
    (_, index) => search.lo + step * (index + 1),
  );
  return search.height === null ? [search.hi, ...inside] : inside;
}

/** The next search from one frame's probes, or the width the bubble's text takes once it is close. */
export function advanceBubbleFit(
  search: BubbleFitSearch,
  probes: ReadonlyArray<{ readonly width: number; readonly height: number }>,
): BubbleFitSearch | number {
  const height = search.height ?? probes.find((probe) => probe.width === search.hi)?.height;
  if (height === undefined) return search;
  let { lo, hi } = search;
  for (const probe of [...probes].sort((a, b) => a.width - b.width)) {
    if (probe.height <= height + 0.5) hi = Math.min(hi, probe.width);
  }
  for (const probe of probes) {
    if (probe.width < hi && probe.height > height + 0.5) lo = Math.max(lo, probe.width);
  }
  return hi - lo <= BUBBLE_FIT_TOLERANCE ? Math.ceil(hi * 3) / 3 : { height, lo, hi };
}

/**
 * Code blocks, tables, images and links keep the bubble's full width (a link's chip shrinks to its
 * room instead of wrapping, so a narrower copy keeps its height); words and lists fit their lines.
 */
export function canFitBubble(markdown: string): boolean {
  return !/```|~~~|!\[|<img|\]\(|https?:\/\/|^\s*\|.*\|/mu.test(markdown);
}
