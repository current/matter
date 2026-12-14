/**
 * What a computer's native bots wait on the user for, and how each bot may notify:
 * `GET /api/mattr/native-bots/inbox` and its `/events` stream (a `changed` ping; read again).
 * Approvals and questions are not here: clients read them from the bots' chats, as the Island does.
 */
import * as Schema from "effect/Schema";
import { IsoDateTime, TrimmedNonEmptyString } from "./baseSchemas.ts";
import { MatterBotCard, type MatterBotCardKind } from "./matterBotCards.ts";

/** `all`: replies and needs you; `needs_you`: only what waits on the user; `off`: nothing. */
export const MatterBotNotifyLevel = Schema.Literals(["all", "needs_you", "off"]);
export type MatterBotNotifyLevel = typeof MatterBotNotifyLevel.Type;

/** A finished run in a bot's Main or a topic, never memory upkeep or a room delivery. */
export const MatterBotInboxReply = Schema.Struct({
  botId: TrimmedNonEmptyString,
  threadId: TrimmedNonEmptyString,
  runId: TrimmedNonEmptyString,
  completedAt: Schema.String,
  /** The start of the run's last answer, when it wrote one. */
  excerpt: Schema.NullOr(Schema.String),
});
export type MatterBotInboxReply = typeof MatterBotInboxReply.Type;

/** `card:<id>`, `request:<threadId>:<requestId>` or `signin:<botId>`, hidden until `until`. */
export const MatterBotInboxSnoozeKey = TrimmedNonEmptyString.check(Schema.isMaxLength(300));
export const MatterBotInboxSnooze = Schema.Struct({
  key: MatterBotInboxSnoozeKey,
  until: Schema.String,
});
export type MatterBotInboxSnooze = typeof MatterBotInboxSnooze.Type;

export const MatterBotInbox = Schema.Struct({
  /** Every enabled bot's cards that wait on the user, newest first. */
  cards: Schema.Array(MatterBotCard),
  snoozes: Schema.Array(MatterBotInboxSnooze),
  /** By bot id; a bot not named here notifies of everything. */
  notifications: Schema.Record(Schema.String, MatterBotNotifyLevel),
  /** The newest finished replies, newest first. */
  replies: Schema.Array(MatterBotInboxReply),
});
export type MatterBotInbox = typeof MatterBotInbox.Type;

/** `until` null wakes the item now. */
export const MatterBotInboxSnoozeRequest = Schema.Struct({
  key: MatterBotInboxSnoozeKey,
  until: Schema.NullOr(IsoDateTime),
});
export type MatterBotInboxSnoozeRequest = typeof MatterBotInboxSnoozeRequest.Type;

export const MatterBotNotifyRequest = Schema.Struct({ level: MatterBotNotifyLevel });
export type MatterBotNotifyRequest = typeof MatterBotNotifyRequest.Type;

const DECISION_KINDS = new Set<MatterBotCardKind>([
  "email_draft",
  "message_draft",
  "choice",
  "form",
  "confirm",
  "event",
  "connect",
  "time_slots",
]);

/**
 * A card that waits on the user: an open ask, a pick, or a send that failed. The host's own memory
 * cards (`learned`, `memory`) only show what happened and never wait.
 */
export const matterBotCardWaitsOnUser = (
  card: Pick<MatterBotCard, "kind" | "state" | "payload">,
): boolean => {
  if (card.kind === "learned" || card.kind === "memory") return false;
  if (card.state === "failed") return true;
  if (card.state !== "open") return false;
  if (DECISION_KINDS.has(card.kind)) return true;
  return (
    (card.kind === "product" || card.kind === "places" || card.kind === "comparison") &&
    (card.payload as { readonly pickable?: unknown }).pickable === true
  );
};
