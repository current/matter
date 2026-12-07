import {
  matterBotRoomMentions,
  matterBotRoomRecipients,
  type MatterBotRoomDelivery,
  type MatterBotRoomMessage,
} from "@t3tools/contracts";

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
  // The rest of a handle the caret stood inside goes too, with the space the new one brings
  // (a line break after it stays).
  return { text: before + text.slice(caret).replace(/^[a-z0-9-]* ?/i, ""), caret: before.length };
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

type RoomMember = {
  readonly id: string;
  readonly handle: string;
  readonly name: string;
  readonly enabled: boolean;
};

/**
 * Who a draft reaches, by the server's own rule: paused bots are skipped, a known @handle
 * narrows it, and an @handle that matches nobody leaves it going to everyone, which is why
 * the composer holds such a draft back.
 */
export function roomDraftRouting<Bot extends RoomMember>(
  text: string,
  /** The room's members still on the machine, paused ones included. */
  members: ReadonlyArray<Bot>,
  /** Members the machine no longer lists. */
  retired: number,
) {
  const active = members.filter((bot) => bot.enabled);
  const paused = members.filter((bot) => !bot.enabled);
  const ids = matterBotRoomRecipients("user", text, active);
  return {
    active,
    paused,
    recipientIds: ids,
    recipients: active.filter((bot) => ids.includes(bot.id)),
    /** Handles the draft mentions that match no active member, lowercased. */
    unknown: matterBotRoomMentions(text, active).unknown,
    /** True only while every member can receive; otherwise the names say who does. */
    everyone: ids.length >= active.length && paused.length === 0 && retired === 0,
    /** No member can receive a send. */
    nobody: active.length === 0 && (paused.length > 0 || retired > 0),
  };
}

function editDistance(left: string, right: string): number {
  let row = Array.from({ length: right.length + 1 }, (_, index) => index);
  for (let i = 1; i <= left.length; i++) {
    const next = [i];
    for (let j = 1; j <= right.length; j++) {
      next[j] = Math.min(
        row[j]! + 1,
        next[j - 1]! + 1,
        row[j - 1]! + (left[i - 1] === right[j - 1] ? 0 : 1),
      );
    }
    row = next;
  }
  return row[right.length]!;
}

/**
 * The member a mistyped handle most likely meant: one it starts, or one within two edits. Never
 * a member whose handle the room reads as everyone (`@room`), which would widen the send.
 */
export function nearestMember<Bot extends { readonly handle: string }>(
  handle: string,
  members: ReadonlyArray<Bot>,
): Bot | null {
  let best: { bot: Bot; distance: number } | null = null;
  for (const bot of members) {
    const known = bot.handle.toLowerCase();
    if (matterBotRoomMentions(`@${known}`, []).all) continue;
    const distance = known.startsWith(handle) ? 0 : editDistance(handle, known);
    if (distance <= 2 && distance < known.length / 2 && (!best || distance < best.distance))
      best = { bot, distance };
  }
  return best?.bot ?? null;
}

/** The draft with every mention of one handle rewritten to another. */
export function replaceMention(text: string, from: string, to: string): string {
  return text.replace(
    /(^|[^\w@./-])@([a-z0-9]+(?:-[a-z0-9]+)*)/gi,
    (match, before: string, handle: string) =>
      handle.toLowerCase() === from ? `${before}@${to}` : match,
  );
}

/**
 * Who a past message of the user's was routed to, from its saved recipients, by the rule web's
 * `roomMessageAudience` keeps. Null when that is exactly the room's members now: a message
 * everyone here heard needs no line. A replaced member leaves the count alone, so ids decide.
 */
export function roomMessageAudience(
  recipients: ReadonlyArray<string>,
  memberIds: ReadonlyArray<string>,
): ReadonlyArray<string> | null {
  if (recipients.length === 0) return null;
  const members = new Set(memberIds);
  const everyone =
    new Set(recipients).size === members.size && recipients.every((id) => members.has(id));
  return everyone ? null : recipients;
}

/** The names behind saved bot ids, in order, and how many no longer resolve to a bot. */
export function roomAudienceNames(
  ids: ReadonlyArray<string>,
  nameOf: (id: string) => string | undefined,
): { readonly names: ReadonlyArray<string>; readonly former: number } {
  const names: string[] = [];
  let former = 0;
  for (const id of new Set(ids)) {
    const name = nameOf(id);
    if (name === undefined) former += 1;
    else names.push(name);
  }
  return { names, former };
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
