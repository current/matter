import type { MatterBotRoomDelivery, MatterBotRoomMessage } from "@t3tools/contracts";

const MENTION_AT_CARET = /(?:^|\s)@([a-z0-9-]*)$/i;

/** The handle being typed just before the caret (`@ra` → "ra"), or null when there is none. */
export function mentionQuery(text: string, caret: number): string | null {
  const match = MENTION_AT_CARET.exec(text.slice(0, Math.max(0, caret)));
  return match ? match[1]!.toLowerCase() : null;
}

/** The text with the handle at the caret completed, and where the caret lands after it. */
export function completeMention(
  text: string,
  caret: number,
  handle: string,
): { readonly text: string; readonly caret: number } {
  const before = text.slice(0, caret).replace(/@([a-z0-9-]*)$/i, `@${handle} `);
  return { text: before + text.slice(caret), caret: before.length };
}

/** Members whose handle or name starts with the query, then Everyone (`@all`). */
export function mentionOptions<Bot extends { readonly handle: string; readonly name: string }>(
  query: string | null,
  members: ReadonlyArray<Bot>,
  everyone: string,
): ReadonlyArray<{ readonly handle: string; readonly label: string; readonly bot: Bot | null }> {
  if (query === null) return [];
  return [
    ...members.map((bot) => ({ handle: bot.handle, label: bot.name, bot })),
    { handle: "all", label: everyone, bot: null },
  ].filter(
    (option) => option.handle.startsWith(query) || option.label.toLowerCase().startsWith(query),
  );
}

/** Each bot once, in the order its first delivery came. */
export function botsOf(deliveries: ReadonlyArray<MatterBotRoomDelivery>): ReadonlyArray<string> {
  return [...new Set(deliveries.map((delivery) => delivery.botId))];
}

/** Whether a message follows the one before from the same speaker within five minutes. */
export function continuesRun(
  previous: MatterBotRoomMessage | undefined,
  message: MatterBotRoomMessage,
): boolean {
  return (
    previous !== undefined &&
    previous.speaker === message.speaker &&
    Date.parse(message.createdAt) - Date.parse(previous.createdAt) < 5 * 60_000
  );
}
