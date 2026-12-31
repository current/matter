import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type {
  MatterBotRoomDetail,
  MatterBotRoomGoalRequest,
} from "@t3tools/contracts/matterBotRooms";
import type { MatterBot } from "@t3tools/contracts/matterNativeBots";
import type { RoomDraftContext, RoomPost } from "../../api/matterBotRooms";
import { roomDraftRouting } from "./roomText";

type Member = Parameters<typeof roomDraftRouting>[1][number];

export interface RoomSubmission extends RoomPost {
  readonly roster: string;
}

export function roomRosterKey({ room }: MatterBotRoomDetail, members: readonly Member[]) {
  return JSON.stringify([
    room.controls?.revision,
    room.defaultResponder,
    [...(room.controls?.heldBotIds ?? [])].sort(),
    [...room.memberIds].sort().map((id) => {
      const member = members.find((bot) => bot.id === id);
      return [id, member?.handle, member?.enabled];
    }),
  ]);
}

function sameIds(a: readonly string[], b: readonly string[]) {
  return a.length === b.length && a.every((id) => b.includes(id));
}

export function canRetrySubmission(
  attempt: RoomSubmission,
  detail: MatterBotRoomDetail,
  members: readonly Member[],
) {
  const { room } = detail;
  if (
    room.id !== attempt.roomId ||
    room.archivedAt !== null ||
    room.state === "stopped" ||
    !detail.replyRevision ||
    !room.controls ||
    detail.checksRecipients !== true ||
    (attempt.context && detail.acceptsContext !== true) ||
    roomRosterKey(detail, members) !== attempt.roster
  )
    return false;
  const held = detail.deliveries.filter((d) => d.state === "held").map((d) => d.id);
  const routing = roomDraftRouting(
    attempt.text,
    members,
    room.memberIds.length - members.length,
    room.controls.heldBotIds,
    room.defaultResponder,
  );
  return (
    room.held === held.length &&
    sameIds(attempt.heldIds, held) &&
    attempt.recipientIds.length > 0 &&
    sameIds(attempt.recipientIds, routing.recipientIds)
  );
}

export function sameRoomDraft(
  attempt: RoomSubmission,
  text: string,
  context: RoomDraftContext | undefined,
) {
  const files = context?.files ?? [];
  return (
    attempt.text === text &&
    attempt.context?.replyTo === context?.replyTo &&
    (attempt.context?.files.length ?? 0) === files.length &&
    files.every((file, index) => attempt.context?.files[index]?.id === file.id)
  );
}

export function roomStopShortcut(
  text: string,
  typed: boolean,
  contextual: boolean,
  revision: string | undefined,
) {
  return typed && !contextual && !!revision && (text === "stop" || text === "/stop");
}

export const receiptUnavailable = Symbol("receipt unavailable");

export function roomReceiptDecision(
  environmentId: EnvironmentId,
  roomId: string,
  receipt: unknown,
  mode: "retry" | "check" | "reconnect",
) {
  if (receipt === receiptUnavailable) return mode === "retry" ? "retry" : "invalid";
  if (
    !receipt ||
    typeof receipt !== "object" ||
    !("environmentId" in receipt) ||
    receipt.environmentId !== environmentId ||
    !("roomId" in receipt) ||
    receipt.roomId !== roomId ||
    !("messageId" in receipt)
  )
    return "invalid";
  const id = receipt.messageId;
  if (id === null) return mode === "retry" ? "retry" : "unconfirmed";
  return typeof id === "string" && id.trim() ? "confirmed" : "invalid";
}

type GoalMember = Pick<MatterBot, "id" | "enabled" | "archivedAt" | "handle">;

export function roomGoalMembers<T extends GoalMember>(
  { room }: MatterBotRoomDetail,
  members: readonly T[],
) {
  return members.filter(
    (bot) =>
      bot.enabled &&
      bot.archivedAt === null &&
      room.memberIds.includes(bot.id) &&
      !room.controls?.heldBotIds.includes(bot.id),
  );
}

export function roomGoalAvailable({ room, deliveries, goals, replyRevision }: MatterBotRoomDetail) {
  return (
    goals !== undefined &&
    !!replyRevision &&
    !!room.controls &&
    room.archivedAt === null &&
    room.inFlight === 0 &&
    room.held === 0 &&
    !deliveries.some(
      ({ state }) => state === "pending" || state === "dispatched" || state === "held",
    ) &&
    !goals.some(({ state }) => state === "gathering" || state === "coordinating")
  );
}

export function canRunRoomGoal(
  input: MatterBotRoomGoalRequest,
  detail: MatterBotRoomDetail,
  members: readonly GoalMember[],
) {
  const ids = [input.coordinatorId, ...input.contributorIds];
  const eligible = roomGoalMembers(detail, members);
  return (
    roomGoalAvailable(detail) &&
    input.expectedRevision === detail.replyRevision &&
    ids.length <= detail.room.maxMessages &&
    (ids.length === 1 || detail.room.maxRounds >= 2) &&
    new Set(ids).size === ids.length &&
    ids.every((id) => eligible.some((bot) => bot.id === id))
  );
}
