import {
  summarizeMatterAiStatusPhases,
  type MatterAiStatusPhase,
  type MatterAiStatusPhaseCount,
} from "@t3tools/client-runtime/matter/ai-status";
import {
  parseMatterBotCardReceiptId,
  type MatterBotCardRef,
} from "@t3tools/contracts/matterBotCards";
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
