import { botPinKey } from "@t3tools/client-runtime/matter/bot-pins";
import {
  matterBotRoomMentions,
  matterBotRoomRecipients,
  type MatterBotRoomDelivery,
  type MatterBotRoomMessage,
} from "@t3tools/contracts/matterBotRooms";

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
  heldBotIds: readonly string[] = [],
  defaultResponder?: string,
) {
  const onHold = members.filter((bot) => heldBotIds.includes(bot.id));
  const active = members.filter((bot) => bot.enabled && !heldBotIds.includes(bot.id));
  const paused = members.filter((bot) => !bot.enabled && !heldBotIds.includes(bot.id));
  const ids = matterBotRoomRecipients(
    "user",
    text,
    [...active, ...onHold],
    heldBotIds,
    defaultResponder,
  );
  return {
    active,
    onHold,
    paused,
    recipientIds: ids,
    recipients: active.filter((bot) => ids.includes(bot.id)),
    /** Handles the draft mentions that match no active member, lowercased. */
    unknown: matterBotRoomMentions(text, active).unknown,
    /** True only while every member can receive; otherwise the names say who does. */
    everyone: ids.length === members.length && retired === 0,
    /** No member can receive a send. */
    nobody: ids.length === 0 && (members.length > 0 || retired > 0),
    /**
     * Active members the draft is not sent to. They are not woken, but any bot in a room can
     * read all of it (`matter_room_read`), so the To line says so.
     */
    unaddressed: active.length - new Set(ids).size,
    /** Those and the paused members, who can read it once they are resumed. */
    readers: members.length - new Set(ids).size,
  };
}

/**
 * What the composer may do with a draft. A machine that can't check a send (`hostChecks` false)
 * routes it by its own reading and drops waiting replies unasked, so nothing is sent to it,
 * to one bot or to the room, and the typo note gives way to the note that asks for its update.
 */
export function roomSendGate(input: {
  /** The room's bots are read: who a send reaches is known. */
  readonly ready: boolean;
  readonly hostChecks: boolean;
  readonly sending: boolean;
  readonly empty: boolean;
  readonly nobody: boolean;
  /** Handles in the draft that match no active member. */
  readonly unknown: number;
  /** Those of them that are not still being typed. */
  readonly flagged: number;
}) {
  const outdated = input.ready && !input.hostChecks && !input.nobody;
  const sendable = !input.sending && input.ready && !input.empty && !input.nobody && !outdated;
  return {
    outdated,
    /** The draft can go, if only on purpose from the typo note. */
    sendable,
    /** Send itself is on. */
    ready: sendable && input.unknown === 0,
    /** The typo note shows. */
    held: input.flagged > 0 && !outdated,
  };
}

/** A send that failed comes back to the field; beside a follow-up typed meanwhile it waits. */
export function giveBackDraft(text: string, unsent: ReadonlyArray<string>, failed: string) {
  return text.length === 0 ? { text: failed, unsent } : { text, unsent: [...unsent, failed] };
}

/**
 * The oldest unsent message trades places with what is typed now, so each keeps its own words,
 * and with them its own bots. Null when nothing waits.
 */
export function putBackDraft(text: string, unsent: ReadonlyArray<string>) {
  const [first, ...rest] = unsent;
  if (first === undefined) return null;
  return { text: first, unsent: text.trim().length === 0 ? rest : [...rest, text] };
}

/**
 * Splits the room over the keyboard among the composer's panels. Each keeps its least: the notes
 * whole, one mention, and the typo note with its first fix and the row that sends anyway. The
 * rest goes to the fixes (up to three and a half), then the mentions (four and a half). With
 * less room than the least, the stack scrolls. A panel that isn't showing has no height.
 */
export function roomStackHeights(input: {
  readonly room: number;
  readonly unsent: number;
  readonly pending?: number;
  readonly outdated: number;
  readonly mentions: number;
  readonly mentionRow: number;
  readonly held: boolean;
  readonly note: number;
  readonly fixes: number;
  readonly fixRow: number;
  readonly anyway: number;
}) {
  const mentionFloor = input.mentions > 0 ? input.mentionRow : 0;
  const fixFloor = input.note + (input.fixes > 0 ? input.fixRow : 0);
  const floors = [
    input.unsent,
    input.pending ?? 0,
    mentionFloor,
    input.outdated,
    input.held ? fixFloor + input.anyway : 0,
  ].filter((height) => height > 0);
  // Each panel has 8 pt under it.
  const floor = floors.reduce((sum, height) => sum + height, 0) + 8 * floors.length;
  const spare = Math.max(0, input.room - floor);
  const fixSpare = input.held
    ? Math.min(spare, input.fixRow * Math.min(Math.max(input.fixes - 1, 0), 2.5))
    : 0;
  return {
    scrolls: floor > input.room,
    mentionHeight: Math.min(input.mentionRow * 4.5 + 4, mentionFloor + spare - fixSpare),
    fixHeight: fixFloor + fixSpare,
  };
}

/**
 * The nonce a send carries: one per text and audience until `sent` says it went through. The
 * same message tried again can't post twice, even after another was sent meanwhile, and the
 * same words to other bots are a new message. So are the same words typed again later.
 */
export function roomSendNonce(
  nonces: Map<string, string>,
  text: string,
  recipientIds: ReadonlyArray<string>,
  make: () => string,
  context: readonly (string | null)[] = [],
) {
  const key = `${JSON.stringify([[...recipientIds].sort(), context])}\n${text}`;
  const nonce = nonces.get(key) ?? make();
  nonces.set(key, nonce);
  return {
    nonce,
    /** `unsent` are the messages still waiting to be sent again; any other was given up. */
    sent: (unsent: ReadonlyArray<string>) => {
      const waiting = new Set(unsent.map((draft) => draft.trim()));
      for (const other of nonces.keys())
        // A waiting draft keeps the spaces typed around it; it is sent, and keyed, without them.
        if (other === key || !waiting.has(other.slice(other.indexOf("\n") + 1)))
          nonces.delete(other);
    },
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

/** Whether a message opens a new cluster, with its time over it: the first, one 20 minutes on, or a new day. */
export function startsCluster(
  previous: MatterBotRoomMessage | undefined,
  message: MatterBotRoomMessage,
): boolean {
  if (previous === undefined) return true;
  const [before, at] = [new Date(previous.createdAt), new Date(message.createdAt)];
  return (
    at.getTime() - before.getTime() >= 20 * 60_000 || before.toDateString() !== at.toDateString()
  );
}

/** A cluster's time, as a bot's own chat writes it. */
export function roomClusterTime(createdAt: string): string {
  return new Date(createdAt).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

/** An explicit reply always quotes. A bot needs the quote only once another conversation
 * intervenes. A null source keeps a missing message distinct from a reply needing no quote. */
export function roomReplySources<
  M extends Pick<MatterBotRoomMessage, "id" | "roomId" | "speaker" | "parentId">,
>(roomId: string, messages: readonly M[]) {
  const earlier = new Map<string, M>();
  const quotes = new Map<string, M | null>();
  let previous: M | undefined;
  let adjacent: string | null = null;
  for (const post of messages) {
    if (post.roomId !== roomId) continue;
    const parent = post.parentId;
    if (parent !== adjacent) adjacent = parent === previous?.id ? parent : null;
    if (parent && (post.speaker === "user" || parent !== adjacent)) {
      quotes.set(post.id, earlier.get(parent) ?? null);
    }
    earlier.set(post.id, post);
    previous = post;
  }
  return quotes;
}

/** Keep the selected post through a refresh, even when another hit arrives or older rows load. */
export function roomSearch(
  messages: readonly Pick<MatterBotRoomMessage, "id" | "text" | "speaker" | "attachments">[],
  query: string,
  selected: string | null,
  author: (speaker: string) => string,
) {
  const needle = query.trim().toLowerCase();
  const includes = (value: string) => value.toLowerCase().includes(needle);
  const matches = needle
    ? messages.filter(
        (post) =>
          includes(post.text) ||
          includes(author(post.speaker)) ||
          post.attachments?.some((file) => includes(file.name)),
      )
    : [];
  const count = matches.length;
  const index = matches.findIndex((post) => post.id === selected);
  const active = index < 0 ? count - 1 : index;
  const post = matches[active];
  const file = post?.attachments?.find((attachment) => includes(attachment.name));
  const offset = post?.text.toLowerCase().indexOf(needle) ?? -1;
  const excerpt =
    offset < 0 ? null : post?.text.slice(Math.max(0, offset - 12), offset + needle.length + 48);
  return {
    count,
    active,
    post,
    attachmentId: file?.id ?? null,
    hint: file?.name ?? excerpt ?? (post ? author(post.speaker) : null),
    previous: matches[active > 0 ? active - 1 : count - 1]?.id ?? null,
    next: matches[active + 1 === count ? 0 : active + 1]?.id ?? null,
  };
}

// Share the device's pin store with Crew. Only the scoped ids survive a room refresh.
export function roomPostPins(environmentId: string, roomId: string, pins: readonly string[]) {
  const prefix = `room-post:${botPinKey(environmentId, roomId)}:`;
  const ids = new Set(
    pins
      .filter((pin) => pin.startsWith(prefix))
      .map((pin) => pin.slice(prefix.length))
      .reverse(),
  );
  return {
    ids,
    key: (id: string) => prefix + id,
    rows<M extends Pick<MatterBotRoomMessage, "id" | "roomId">>(messages: readonly M[]) {
      const loaded = new Map<string, M>();
      for (const post of messages) {
        if (post.roomId === roomId && ids.has(post.id)) loaded.set(post.id, post);
      }
      return [...ids].map((id) => ({ id, post: loaded.get(id) }));
    },
  };
}
