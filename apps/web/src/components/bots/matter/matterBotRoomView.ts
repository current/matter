import { botPinKey } from "@t3tools/client-runtime/matter/bot-pins";
import type { EnvironmentThreadStructure } from "@t3tools/client-runtime/state/models";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  matterBotMainThreadId,
  matterBotRoomRecipients,
  ThreadId,
  type EnvironmentId,
  type MatterBot,
  type MatterBotRoom,
  type MatterBotRoomContextRequest,
  type MatterBotRoomDetail,
  type MatterBotRoomDelivery,
  type MatterBotRoomMessage,
  type OrchestrationV2PendingRuntimeRequestSummary,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import { randomUUID } from "../../../lib/utils";

/**
 * Where a room's unsent message lives in the chat composer's draft store: one draft per room
 * per host, so it survives a switch to another room or chat and goes when its host does.
 */
export function matterBotRoomDraftRef(
  environmentId: EnvironmentId,
  roomId: string,
): ScopedThreadRef {
  return scopeThreadRef(environmentId, ThreadId.make(`matter-room:${roomId}`));
}

export function roomDeliveryThread(
  environmentId: EnvironmentId,
  bot: Pick<MatterBot, "id" | "mainThreadId">,
  delivery: MatterBotRoomDelivery,
): ScopedThreadRef | null {
  return delivery.state === "dispatched" &&
    delivery.runId &&
    delivery.botId === bot.id &&
    bot.mainThreadId === matterBotMainThreadId(bot.id) &&
    delivery.threadId === bot.mainThreadId
    ? scopeThreadRef(environmentId, bot.mainThreadId)
    : null;
}

// Main also serves other rooms and direct messages. Its summary has no run id, and
// activeRunId can be null while a run is waiting. Only the live request's own item ties it to a reply.
export function roomDeliveryDecision(
  ref: ScopedThreadRef,
  delivery: MatterBotRoomDelivery,
  summary: OrchestrationV2PendingRuntimeRequestSummary,
  detail: EnvironmentThreadStructure,
) {
  const { projection } = detail;
  if (
    detail.environmentId !== ref.environmentId ||
    projection.thread.id !== ref.threadId ||
    projection.thread.archivedAt !== null ||
    projection.thread.deletedAt !== null ||
    delivery.threadId !== ref.threadId ||
    !delivery.runId ||
    summary.blocking === false ||
    summary.userOnly
  )
    return null;
  const run = projection.runs.findLast((entry) => entry.id === delivery.runId);
  if (
    !run ||
    run.threadId !== ref.threadId ||
    run.completedAt !== null ||
    run.userMessageId !== `matter-room:${delivery.id}` ||
    (run.status !== "running" && run.status !== "waiting" && run.status !== "starting")
  )
    return null;
  const request = projection.runtimeRequests.find((entry) => entry.id === summary.id);
  if (
    !request ||
    request.kind !== summary.kind ||
    request.status !== "pending" ||
    request.resolvedAt !== null ||
    request.responseCapability.type !== "live"
  )
    return null;
  const item = projection.turnItems.findLast(
    (entry) =>
      (entry.type === "approval_request" || entry.type === "user_input_request") &&
      entry.requestId === request.id,
  );
  if (
    item?.status !== "waiting" ||
    item.completedAt !== null ||
    item.threadId !== ref.threadId ||
    item.runId !== run.id ||
    item.nodeId !== request.nodeId
  )
    return null;
  if (item.type === "approval_request" && item.requestKind === request.kind) return "approval";
  if (
    item.type === "user_input_request" &&
    request.kind === "user_input" &&
    item.questions.length > 0 &&
    item.responseMode !== "message" &&
    !item.questionAnswer
  )
    return "question";
  return null;
}

const MENTION_AT_CARET = /(?:^|\s)@([a-z0-9-]*)$/i;

/** The field as it was when Escape closed the mention suggestions. */
export interface RoomMentionDismissal {
  readonly text: string;
  readonly caret: number;
}

/**
 * The handle being typed at the caret, lowercased ("" right after the @), or undefined when
 * there is none or Escape dismissed it. A dismissal holds until the text or the caret changes.
 */
export function roomMentionQuery(
  text: string,
  caret: number,
  dismissed: RoomMentionDismissal | null,
): string | undefined {
  if (dismissed && dismissed.text === text && dismissed.caret === caret) return undefined;
  return MENTION_AT_CARET.exec(text.slice(0, caret))?.[1]?.toLowerCase();
}

/**
 * A dismissal ends at the first change of the text or the caret, so coming back to the same
 * spot later (Left then Right, a letter typed then deleted) shows the suggestions again.
 */
export function roomMentionDismissalAfter(
  dismissed: RoomMentionDismissal | null,
  text: string,
  caret: number,
): RoomMentionDismissal | null {
  return dismissed && dismissed.text === text && dismissed.caret === caret ? dismissed : null;
}

/**
 * The field after a suggestion is accepted: the whole handle under the caret is replaced, also
 * the part after it, and the caret lands after one space.
 */
export function completeRoomMention(text: string, caret: number, handle: string) {
  const start = text.slice(0, caret).replace(/@[a-z0-9-]*$/i, "");
  const rest = text.slice(caret).replace(/^[a-z0-9-]*/i, "");
  const before = `${start}@${handle} `;
  return { text: before + rest.replace(/^ /, ""), caret: before.length };
}

export function roomStopShortcut(
  text: string,
  room: Pick<MatterBotRoom, "state" | "inFlight" | "held">,
  replyRevision: string | undefined,
  typed: boolean,
  withContext: boolean,
) {
  return (
    typed &&
    !withContext &&
    (text === "stop" || text === "/stop") &&
    replyRevision !== undefined &&
    room.state !== "stopped" &&
    (room.inFlight > 0 || room.held > 0)
  );
}

export type RoomSubmission = Omit<MatterBotRoomContextRequest, "attachments"> &
  Partial<Pick<MatterBotRoomContextRequest, "attachments">>;

type Member = Pick<MatterBot, "id" | "handle" | "enabled" | "archivedAt">;

function roomSendRoster(
  room: Pick<MatterBotRoom, "id" | "memberIds" | "controls" | "defaultResponder">,
  bots: readonly Member[],
) {
  return JSON.stringify([
    room.id,
    room.controls?.revision,
    room.defaultResponder,
    room.memberIds.toSorted().map((id) => {
      const bot = bots.find((b) => b.id === id);
      return [
        id,
        bot?.handle,
        bot?.enabled,
        !!bot?.archivedAt,
        room.controls?.heldBotIds.includes(id),
      ];
    }),
  ]);
}

export interface RoomSendAttempt {
  readonly key: string;
  readonly request: RoomSubmission;
  readonly guarded: boolean;
  readonly roster: string;
  readonly fileIds: readonly string[];
  // Do not retain the draft's File objects after it is edited or discarded.
  readonly draft: WeakRef<object>;
}

export function roomSendAttempt(
  key: string,
  detail: MatterBotRoomDetail,
  bots: readonly Member[],
  input: Omit<RoomSubmission, "clientNonce">,
  files: readonly { id: string }[],
  draft: object,
): RoomSendAttempt {
  return {
    key,
    request: {
      ...input,
      clientNonce: randomUUID(),
      recipientIds: input.recipientIds.toSorted(),
      heldIds: input.heldIds.toSorted(),
    },
    guarded: detail.replyRevision !== undefined,
    roster: roomSendRoster(detail.room, bots),
    fileIds: files.map((file) => file.id),
    draft: new WeakRef(draft),
  };
}

export function matchesRoomDraft(
  attempt: RoomSendAttempt,
  text: string,
  replyId: string | undefined,
  files: readonly { id: string }[],
) {
  return (
    attempt.request.text === text.trim() &&
    attempt.request.replyTo === replyId &&
    files.length === attempt.fileIds.length &&
    files.every((file, i) => file.id === attempt.fileIds[i])
  );
}

export function canRetryRoomSend(
  attempt: RoomSendAttempt,
  detail: MatterBotRoomDetail,
  bots: readonly Member[],
) {
  const { room, deliveries } = detail;
  const { request } = attempt;
  if (
    detail.checksRecipients !== true ||
    (attempt.guarded && detail.replyRevision === undefined) ||
    room.archivedAt ||
    room.state === "stopped" ||
    (request.attachments && !detail.acceptsContext) ||
    roomSendRoster(room, bots) !== attempt.roster
  )
    return false;
  const active = bots.filter(
    (bot) => room.memberIds.includes(bot.id) && bot.enabled && !bot.archivedAt,
  );
  const recipients = matterBotRoomRecipients(
    "user",
    request.text,
    active,
    room.controls?.heldBotIds,
    room.defaultResponder,
  );
  const held = deliveries.filter((d) => d.state === "held");
  return (
    recipients.length > 0 &&
    recipients.length === request.recipientIds.length &&
    recipients.every((id) => request.recipientIds.includes(id)) &&
    held.length === room.held &&
    held.length === request.heldIds.length &&
    held.every((d) => request.heldIds.includes(d.id))
  );
}

const sendsOnTheirWay = new Set<string>();
let unconfirmed: readonly RoomSendAttempt[] = [];
const sendListeners = new Set<() => void>();

function notifyRoomSends() {
  for (const listener of sendListeners) listener();
}

/** Keep in-flight guards and ambiguous POSTs across navigation, never in the persisted draft. */
export const roomSends = {
  has: (key: string) => sendsOnTheirWay.has(key),
  set(key: string, sending: boolean) {
    if (sending) sendsOnTheirWay.add(key);
    else sendsOnTheirWay.delete(key);
    notifyRoomSends();
  },
  pending: () => unconfirmed,
  // Reserve room before posting rather than evicting a nonce we may still need.
  full: (key: string) =>
    unconfirmed.length + sendsOnTheirWay.size >= 32 ||
    unconfirmed.filter((attempt) => attempt.key === key).length >= 3,
  remember(attempt: RoomSendAttempt) {
    unconfirmed = [...unconfirmed, attempt];
    notifyRoomSends();
  },
  forget(attempt: RoomSendAttempt) {
    unconfirmed = unconfirmed.filter((item) => item !== attempt);
    notifyRoomSends();
  },
  subscribe(listener: () => void) {
    sendListeners.add(listener);
    return () => {
      sendListeners.delete(listener);
    };
  },
};

type RoomReply = Pick<MatterBotRoomMessage, "id" | "speaker" | "parentId">;

/**
 * The message a bot's reply answers, when the transcript no longer makes that plain: something
 * other than another answer to the same message sits between the two. An explicit quote by a person always shows the source when loaded.
 */
export function roomReplySource<M extends RoomReply>(messages: readonly M[], index: number) {
  const reply = messages[index];
  if (!reply?.parentId) return null;
  let apart = reply.speaker === "user";
  for (let i = index - 1; i >= 0; i -= 1) {
    const message = messages[i]!;
    if (message.id === reply.parentId) return apart ? message : null;
    if (message.parentId !== reply.parentId) apart = true;
  }
  return null;
}

/**
 * Who a past message of the user's was routed to, from its saved recipients. Null when that is
 * exactly the room's members now: a message everyone here heard needs no line.
 */
export function roomMessageAudience(
  recipients: readonly string[],
  memberIds: readonly string[],
): readonly string[] | null {
  if (recipients.length === 0) return null;
  const members = new Set(memberIds);
  const everyone =
    new Set(recipients).size === members.size && recipients.every((id) => members.has(id));
  return everyone ? null : recipients;
}

/** The names behind saved bot ids, in order, and how many no longer resolve to a bot. */
export function roomAudienceNames(
  ids: readonly string[],
  nameOf: (id: string) => string | undefined,
): { names: string[]; former: number } {
  const names: string[] = [];
  let former = 0;
  for (const id of new Set(ids)) {
    const name = nameOf(id);
    if (name === undefined) former += 1;
    else names.push(name);
  }
  return { names, former };
}

export type RoomAvailability = "active" | "held" | "paused" | "retired";

type RosterBot = Pick<MatterBot, "id" | "enabled" | "archivedAt">;

/**
 * A room's members in their saved order, each with whether a message can reach it. A member in
 * neither list was retired before the retired bots were read: it has no face yet, only the word.
 */
export function roomRoster<B extends RosterBot>(
  memberIds: readonly string[],
  bots: readonly B[],
  retired: readonly B[],
  heldBotIds: readonly string[] = [],
): { id: string; bot: B | null; availability: RoomAvailability }[] {
  return memberIds.map((id) => {
    const bot = bots.find((b) => b.id === id) ?? retired.find((b) => b.id === id) ?? null;
    const availability: RoomAvailability =
      !bot || bot.archivedAt
        ? "retired"
        : heldBotIds.includes(id)
          ? "held"
          : bot.enabled
            ? "active"
            : "paused";
    return { id, bot, availability };
  });
}

/** One hit per post, in transcript order. Never include routing, quotes or internal speaker ids. */
export function roomSearchMatches(
  messages: readonly Pick<MatterBotRoomMessage, "id" | "text" | "speaker" | "attachments">[],
  query: string,
  author: (speaker: string) => string,
) {
  const needle = query.trim().toLowerCase();
  if (!needle) return [];
  const includes = (value: string) => value.toLowerCase().includes(needle);
  return messages.filter(
    (post) =>
      includes(post.text) ||
      includes(author(post.speaker)) ||
      post.attachments?.some((file) => includes(file.name)),
  );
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
