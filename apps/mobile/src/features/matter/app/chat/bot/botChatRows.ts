import {
  summarizeMatterAiStatusPhases,
  type MatterAiStatusPhase,
  type MatterAiStatusPhaseCount,
} from "@t3tools/client-runtime/matter/ai-status";

/**
 * Tools whose name starts with this draw a bot's generative-UI card; another package defines
 * their contract. A bot chat keeps them as rows of their own, never inside a run's activity line.
 */
export const MATTER_BOT_CARD_TOOL_PREFIX = "matter_bot_card";

/** A bot card's tool call, whether its harness names it bare or with its MCP server in front. */
export function isMatterBotCardItem(item: {
  readonly type: string;
  readonly toolName?: string | null;
}): boolean {
  if (item.type !== "dynamic_tool" || !item.toolName) return false;
  const bare = item.toolName.split(/__|\//u).at(-1) ?? item.toolName;
  return bare.startsWith(MATTER_BOT_CARD_TOOL_PREFIX);
}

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

/** A character's width in ems in the system font, rounded up so a guessed one-line bubble never wraps. */
function charEms(char: string): number {
  const code = char.codePointAt(0) ?? 0;
  if (code > 0x2e80) return 1;
  if (" ilj.,:;'!|()".includes(char)) return 0.32;
  if ("mwMW@%".includes(char)) return 0.86;
  if (char >= "A" && char <= "Z") return 0.68;
  return 0.56;
}

/** Plain words only: lists, code, tables, quotes, links and images take the bubble's full width. */
export function isPlainBubbleText(text: string): boolean {
  const trimmed = text.trim();
  return trimmed.length > 0 && !/[\n`|*_<\\]|\]\(|^(?:[#>]|[-+]\s|\d+[.)]\s)/u.test(trimmed);
}

/**
 * A reply the bubble can lay out itself to find its width: plain text, or plain text with inline
 * code spans, as the runs to set (keyed by where each starts). Null otherwise.
 */
export function bubbleMeasureRuns(
  text: string,
): readonly { readonly text: string; readonly code: boolean; readonly at: number }[] | null {
  const parts = text.trim().split(/(`[^`\n]+`)/u);
  const prose = parts.filter((_, index) => index % 2 === 0).join("x");
  if (!isPlainBubbleText(prose === "" ? "x" : prose)) return null;
  let at = 0;
  return parts
    .map((part, index) => {
      const run = { text: index % 2 === 1 ? part.slice(1, -1) : part, code: index % 2 === 1, at };
      at += part.length;
      return run;
    })
    .filter((run) => run.text.length > 0);
}
/**
 * A first guess at the width a short reply's bubble hugs, from its characters, until the text is
 * measured (the native markdown view takes the width it is given). Null when the reply could wrap
 * or holds anything past plain words.
 */
export function huggedBubbleTextWidth(
  text: string,
  metrics: { readonly fontSize: number; readonly maxWidth: number },
): number | null {
  if (!isPlainBubbleText(text)) return null;
  let ems = 0;
  for (const char of text.trim()) ems += charEms(char);
  const width = Math.ceil(ems * metrics.fontSize) + 2;
  return width <= metrics.maxWidth ? width : null;
}

/**
 * A " · " after a link stays on the link's line: a word joiner takes the space before it, so no
 * line of a bot's reply starts with the separator and the chip's own inset is its only gap.
 */
export function glueLinkSeparators(markdown: string): string {
  return markdown.replace(/(\]\([^()\s]*\))[ \t]+·(?=[ \t])/gu, "$1\u2060·");
}
