import * as Schema from "effect/Schema";
import { MatterMessageReaction } from "./matterBotReactions.ts";
import { EnvironmentId, ThreadId, TrimmedNonEmptyString } from "./baseSchemas.ts";
import { ChatFileAttachment, ChatImageAttachment } from "./chatAttachment.ts";

/**
 * A room shares 2–6 native Matter Bots across one or more discussions. The server keeps
 * each transcript separate. Each member’s new replies run in a thread dedicated to that discussion.
 */
export const MATTER_BOT_ROOM_MIN_MEMBERS = 2;
export const MATTER_BOT_ROOM_MAX_MEMBERS = 6;
export const MATTER_BOT_ROOM_DEFAULT_MAX_MESSAGES = 10;
export const MATTER_BOT_ROOM_DEFAULT_MAX_ROUNDS = 3;

const RoomId = Schema.String.check(Schema.isUUID());
export const MATTER_ROOM_THREAD_PREFIX = "matter-discussion-";

export const matterRoomThreadId = (roomId: string, botId: string) =>
  ThreadId.make(`${MATTER_ROOM_THREAD_PREFIX}${roomId}-${botId}`);

const roomUuid = Schema.is(RoomId);
export function matterRoomThreadBinding(threadId: string) {
  if (!threadId.startsWith(MATTER_ROOM_THREAD_PREFIX)) return null;
  const start = MATTER_ROOM_THREAD_PREFIX.length;
  if (threadId.length !== start + 73 || threadId[start + 36] !== "-") return null;
  const roomId = threadId.slice(start, start + 36);
  const botId = threadId.slice(start + 37);
  return roomUuid(roomId) && roomUuid(botId) ? { roomId, botId } : null;
}

const BotId = Schema.String.check(Schema.isUUID());
/** For human messages without mentions. A bot id means only that member can answer by default. */
const DefaultResponder = Schema.Union([
  Schema.Literal("everyone"),
  Schema.Literal("mentions"),
  BotId,
]);
const MemberIds = Schema.Array(BotId).check(
  Schema.isMinLength(MATTER_BOT_ROOM_MIN_MEMBERS),
  Schema.isMaxLength(MATTER_BOT_ROOM_MAX_MEMBERS),
);
/** Bot messages dispatched per human send (or per Continue). */
const MaxMessages = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 50 }));
/** Bot-to-bot hops per human send (or per Continue); a direct answer to the user is round 1. */
const MaxRounds = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 10 }));

/** `running` includes idle; `paused` holds deliveries a cap stopped until Continue. */
export const MatterBotRoomState = Schema.Literals(["running", "paused", "stopped"]);
export type MatterBotRoomState = typeof MatterBotRoomState.Type;

export const MatterBotRoomReadRequest = Schema.Struct({
  throughSeq: Schema.Int.check(Schema.isGreaterThan(0)),
});
export const MatterBotRoomReadState = Schema.Struct({
  throughSeq: Schema.Int,
  unreadCount: Schema.Int,
  firstUnreadSeq: Schema.NullOr(Schema.Int),
});
export type MatterBotRoomReadState = typeof MatterBotRoomReadState.Type;

export const MatterBotRoom = Schema.Struct({
  id: RoomId,
  title: Schema.String,
  memberIds: Schema.Array(BotId),
  /** Each discussion is addressed by its own room id. Only the root owns the membership and rules. */
  discussion: Schema.optionalKey(
    Schema.Struct({
      rootId: RoomId,
      roomTitle: Schema.String,
      linked: Schema.Boolean,
      hasOpenDiscussions: Schema.Boolean,
    }),
  ),
  defaultResponder: Schema.optionalKey(DefaultResponder),
  /** Present on hosts with member holds and targeted retries. Holds never replay missed work. */
  controls: Schema.optionalKey(
    Schema.Struct({
      revision: Schema.Int,
      heldBotIds: Schema.Array(BotId),
    }),
  ),
  state: MatterBotRoomState,
  maxMessages: MaxMessages,
  maxRounds: MaxRounds,
  /** Bot messages dispatched since the last human send or Continue. */
  used: Schema.Int,
  /** Deliveries waiting for a bot's answer (pending or dispatched). */
  inFlight: Schema.Int,
  /** Deliveries a cap is holding until Continue. */
  held: Schema.Int,
  lastSeq: Schema.Int,
  /** Present only in the authenticated reader's list and transcript. */
  read: Schema.optionalKey(MatterBotRoomReadState),
  lastMessageAt: Schema.NullOr(Schema.String),
  lastMessagePreview: Schema.NullOr(Schema.String),
  createdAt: Schema.String,
  archivedAt: Schema.NullOr(Schema.String),
});
export type MatterBotRoom = typeof MatterBotRoom.Type;

export const MATTER_ROOM_FILE_LIMIT = 10;
export const MatterBotRoomAttachments = Schema.Array(
  Schema.Union([ChatFileAttachment, ChatImageAttachment]),
).check(Schema.isMaxLength(MATTER_ROOM_FILE_LIMIT));
export type MatterBotRoomAttachments = typeof MatterBotRoomAttachments.Type;

export const MatterBotRoomMessage = Schema.Struct({
  id: Schema.String,
  roomId: Schema.String,
  seq: Schema.Int,
  /** `"user"` or the speaking bot's id. */
  speaker: Schema.String,
  text: Schema.String,
  attachments: Schema.optionalKey(MatterBotRoomAttachments),
  /** The message this one answers, if any. */
  parentId: Schema.NullOr(Schema.String),
  /** A goal names the only member asked for a final answer. */
  goalCoordinatorId: Schema.optionalKey(BotId),
  /** Bot ids this message was routed to. */
  recipients: Schema.Array(Schema.String),
  createdAt: Schema.String,
});
export type MatterBotRoomMessage = typeof MatterBotRoomMessage.Type;

export const MatterBotRoomDeliveryState = Schema.Literals([
  "pending",
  "held",
  "dispatched",
  "answered",
  "passed",
  "interrupted",
  "cancelled",
  "failed",
]);
export type MatterBotRoomDeliveryState = typeof MatterBotRoomDeliveryState.Type;

export const MatterBotRoomDelivery = Schema.Struct({
  id: Schema.String,
  messageId: Schema.String,
  botId: Schema.String,
  state: MatterBotRoomDeliveryState,
  threadId: Schema.NullOr(Schema.String),
  runId: Schema.NullOr(Schema.String),
  goal: Schema.optionalKey(Schema.Literal(true)),
});
export type MatterBotRoomDelivery = typeof MatterBotRoomDelivery.Type;

const RoomReplyRevision = Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/));

export const MATTER_ROOM_GOAL_MAX_LENGTH = 2000;
export const MatterBotRoomGoalRequest = Schema.Struct({
  environmentId: EnvironmentId,
  expectedRevision: RoomReplyRevision,
  clientNonce: Schema.String.check(Schema.isUUID()),
  text: TrimmedNonEmptyString.check(Schema.isMaxLength(MATTER_ROOM_GOAL_MAX_LENGTH)),
  coordinatorId: BotId,
  contributorIds: Schema.Array(BotId).check(Schema.isMaxLength(MATTER_BOT_ROOM_MAX_MEMBERS - 1)),
});
export type MatterBotRoomGoalRequest = typeof MatterBotRoomGoalRequest.Type;

export const MatterBotRoomGoal = Schema.Struct({
  messageId: Schema.String,
  coordinatorId: BotId,
  contributorIds: Schema.Array(BotId),
  answeredCount: Schema.Int,
  state: Schema.Literals(["gathering", "coordinating", "answered", "incomplete", "stopped"]),
  answerId: Schema.NullOr(Schema.String),
});
export type MatterBotRoomGoal = typeof MatterBotRoomGoal.Type;

export const MatterBotRoomDetail = Schema.Struct({
  /** The entire discussion, even when messages are read incrementally. Omitted by older hosts. */
  reactions: Schema.optionalKey(Schema.Array(MatterMessageReaction)),
  /** Present on hosts with bounded goal runs. Includes the 32 most recent in this discussion. */
  goals: Schema.optionalKey(Schema.Array(MatterBotRoomGoal)),
  room: MatterBotRoom,
  messages: Schema.Array(MatterBotRoomMessage),
  /** Unsettled deliveries (pending, held, dispatched), plus every one of the returned messages' deliveries that ended unanswered (interrupted, failed). */
  deliveries: Schema.Array(MatterBotRoomDelivery),
  /**
   * This machine refuses (409) a send that would reach other bots than its `recipientIds`. An
   * older one leaves this out and routes by its own reading, so a client must not rely on it.
   */
  checksRecipients: Schema.optionalKey(Schema.Literal(true)),
  acceptsContext: Schema.optionalKey(Schema.Literal(true)),
  /** Supports guarded Stop/Continue and looking up the receipt for a lost send response. */
  replyRevision: Schema.optionalKey(RoomReplyRevision),
});
export type MatterBotRoomDetail = typeof MatterBotRoomDetail.Type;

export const MatterBotRoomCreateRequest = Schema.Struct({
  defaultResponder: Schema.optionalKey(DefaultResponder),
  title: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(128))),
  memberIds: MemberIds,
  maxMessages: Schema.optionalKey(MaxMessages),
  maxRounds: Schema.optionalKey(MaxRounds),
});
export type MatterBotRoomCreateRequest = typeof MatterBotRoomCreateRequest.Type;

export const MatterBotDiscussionCreateRequest = Schema.Struct({
  environmentId: EnvironmentId,
  clientNonce: Schema.String.check(Schema.isUUID()),
  title: TrimmedNonEmptyString.check(Schema.isMaxLength(128)),
  expectedRevision: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
});
export type MatterBotDiscussionCreateRequest = typeof MatterBotDiscussionCreateRequest.Type;

export const MatterBotRoomUpdateRequest = Schema.Struct({
  /** Required on linked rooms so a client cannot silently change the policy of other discussions. */
  applyToRoom: Schema.optionalKey(RoomId),
  defaultResponder: Schema.optionalKey(DefaultResponder),
  expectedRevision: Schema.optionalKey(Schema.Int),
  title: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(128))),
  memberIds: Schema.optionalKey(MemberIds),
  maxMessages: Schema.optionalKey(MaxMessages),
  maxRounds: Schema.optionalKey(MaxRounds),
});
export type MatterBotRoomUpdateRequest = typeof MatterBotRoomUpdateRequest.Type;

export const MatterBotRoomReplyRequest = Schema.Struct({
  environmentId: EnvironmentId,
  action: Schema.Literals(["stop", "continue"]),
  expectedRevision: RoomReplyRevision,
});
export type MatterBotRoomReplyRequest = typeof MatterBotRoomReplyRequest.Type;

export const MatterBotRoomReceiptRequest = Schema.Struct({
  environmentId: EnvironmentId,
  clientNonce: Schema.String.check(Schema.isUUID()),
});
export type MatterBotRoomReceiptRequest = typeof MatterBotRoomReceiptRequest.Type;

export const MatterBotRoomControlRequest = Schema.Union([
  Schema.Struct({
    action: Schema.Literals(["hold", "resume"]),
    applyToRoom: Schema.optionalKey(RoomId),
    botId: BotId,
    revision: Schema.Int,
  }),
  Schema.Struct({
    action: Schema.Literal("retry"),
    botId: BotId,
    revision: Schema.Int,
    /** The failed attempt itself is the idempotency key. */
    deliveryId: Schema.String.check(Schema.isUUID()),
    confirm: Schema.Literal(true),
  }),
]);
export type MatterBotRoomControlRequest = typeof MatterBotRoomControlRequest.Type;

export function canRetryRoomDelivery(room: MatterBotRoom, delivery: MatterBotRoomDelivery) {
  return (
    room.controls !== undefined &&
    room.archivedAt === null &&
    room.state !== "stopped" &&
    delivery.state === "failed" &&
    !delivery.goal &&
    room.memberIds.includes(delivery.botId) &&
    !room.controls.heldBotIds.includes(delivery.botId)
  );
}

export const MatterBotRoomSendRequest = Schema.Struct({
  /** A lost-response retry that would create a post requires the discussion the user rechecked. */
  retryRevision: Schema.optionalKey(RoomReplyRevision),
  text: TrimmedNonEmptyString.check(Schema.isMaxLength(32000)),
  clientNonce: Schema.String.check(Schema.isUUID()),
  /** The bots the composer showed as recipients; the send is refused (409) if routing differs. */
  recipientIds: Schema.optionalKey(Schema.Array(Schema.String)),
  /**
   * The held deliveries the composer warned this send replaces (none when it showed no warning);
   * a send that would cancel any other is refused (409 `replies_waiting`) and cancels nothing.
   */
  heldIds: Schema.optionalKey(Schema.Array(Schema.String)),
});
export type MatterBotRoomSendRequest = typeof MatterBotRoomSendRequest.Type;

/** A separate endpoint keeps older hosts from silently dropping files or a reply target. */
export const MatterBotRoomContextRequest = Schema.Struct({
  ...MatterBotRoomSendRequest.fields,
  recipientIds: Schema.Array(BotId).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(MATTER_BOT_ROOM_MAX_MEMBERS),
  ),
  heldIds: Schema.Array(Schema.String),
  replyTo: Schema.optionalKey(Schema.String.check(Schema.isUUID())),
  attachments: MatterBotRoomAttachments,
});
export type MatterBotRoomContextRequest = typeof MatterBotRoomContextRequest.Type;

type MatterBotRoomMember = { readonly id: string; readonly handle: string };

const ROOM_MENTION = /(^|[^\w@./-])@([a-z0-9]+(?:-[a-z0-9]+)*)/gi;
const ROOM_EVERYONE = new Set(["all", "everyone", "room"]);

/** Speech may edit the draft, but only typed mentions can change who replies. */
export function insertMatterRoomDictation(
  draft: string,
  speech: string,
  start = draft.length,
  end = start,
) {
  const handles = (value: string) =>
    Array.from(value.matchAll(ROOM_MENTION), (m) => m[2]).join(" ");
  const before = handles(draft);
  const place = (insertion: string) => ({
    text: draft.slice(0, start) + insertion + draft.slice(end),
    cursor: start + insertion.length,
  });
  const plain = place(speech);
  if (handles(plain.text) === before) return plain;
  const prose = speech.replace(ROOM_MENTION, "$1@ $2");
  const separated = place(prose);
  if (handles(separated.text) === before) return separated;
  // A selection may include a typed recipient, or the new text could complete a partial handle.
  const text = draft + (draft && !/\s$/.test(draft) ? " " : "") + prose.trimStart();
  return { text, cursor: text.length };
}

/**
 * The @mentions in a room message: member ids in member order, whether it names the whole
 * room, and handles that match no member (lowercased, in text order).
 */
export function matterBotRoomMentions(text: string, members: readonly MatterBotRoomMember[]) {
  const handles = new Set<string>();
  let all = false;
  for (const match of text.matchAll(ROOM_MENTION)) {
    const handle = match[2]!.toLowerCase();
    if (ROOM_EVERYONE.has(handle)) all = true;
    else handles.add(handle);
  }
  const known = new Set(members.map((m) => m.handle.toLowerCase()));
  return {
    all,
    ids: members.filter((m) => handles.has(m.handle.toLowerCase())).map((m) => m.id),
    unknown: [...handles].filter((handle) => !known.has(handle)),
  };
}

/**
 * Mentions override the room's default. A bot's message wakes only the members it mentions: a reply
 * that mentions nobody ends that branch of the conversation.
 */
export function matterBotRoomRecipients(
  speaker: string,
  text: string,
  members: readonly MatterBotRoomMember[],
  heldBotIds: readonly string[] = [],
  defaultResponder = "everyone",
): string[] {
  const { all, ids } = matterBotRoomMentions(text, members);
  // Resolve mentions before excluding held members. A private @held ask must never become a broadcast.
  let recipients = ids;
  if (all) recipients = members.map((m) => m.id);
  else if (speaker === "user" && ids.length === 0) {
    recipients = members
      .filter((m) => defaultResponder === "everyone" || m.id === defaultResponder)
      .map((m) => m.id);
  }
  return recipients.filter((id) => id !== speaker && !heldBotIds.includes(id));
}

/** Removing the selected lead narrows routing, never silently broadcasts to the remaining members. */
export function matterBotRoomDefault(responder: string | undefined, memberIds: readonly string[]) {
  if (!responder || responder === "everyone") return "everyone";
  return memberIds.includes(responder) ? responder : "mentions";
}

/** How `deliveryText` opens each message: `[#seq] the user: `, `[#seq] @handle: `. */
const ROOM_DELIVERY_ENTRY = /^\[#\d+\] (?:the user|a former member|@[a-z0-9-]+): /i;

/**
 * A message's text as a delivery carries it. A line inside it that opens like `[#12] ` (a pasted
 * transcript, an issue list) is set in by a space, so only the room's own entries start a line
 * that way and a bot never reads a quote as a turn.
 */
export const matterBotRoomDeliveryBody = (text: string) =>
  text.replace(/\n(?= *\[#\d+\] )/g, "\n ");

/** A room delivery as a bot's main thread receives it; the server writes it with `deliveryText`. */
export function parseMatterBotRoomDelivery(text: string) {
  const open = /^<matter_room id="([^"]*)" title="([^"]*)">\r?\n/.exec(text);
  if (!open) return null;
  // The room's own closing line is the last one: a message can quote another delivery's.
  const end = text.lastIndexOf("\n</matter_room>");
  const body = end === -1 ? text.slice(open[0].length) : text.slice(open[0].length, end);
  const lines = body.split(/\r?\n/);
  // A message starts with its number and its speaker. `matterBotRoomDeliveryBody` sets in any
  // line of a message that looks the same; a delivery written before it did still keeps a
  // pasted `[#123] Title`, which names no speaker, inside its message.
  const start = lines.findLastIndex((line) => ROOM_DELIVERY_ENTRY.test(line));
  return {
    roomId: open[1]!,
    title: open[2]!,
    /** The newest room message in the delivery, every line of it, without its sequence number. */
    latest:
      start === -1
        ? null
        : lines
            .slice(start)
            .join("\n")
            .replace(/^\[#\d+\] /, "")
            .replace(/\n (?= *\[#\d+\] )/g, "\n")
            .trimEnd(),
  };
}
