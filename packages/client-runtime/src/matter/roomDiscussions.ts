import type { EnvironmentId, MatterBotRoom } from "@t3tools/contracts";

interface Entry {
  readonly environmentId: EnvironmentId;
  readonly room: MatterBotRoom;
}

export function roomRoot(room: MatterBotRoom) {
  return room.discussion?.rootId ?? room.id;
}

export function roomDisplayTitle(room: MatterBotRoom) {
  return room.discussion && room.discussion.rootId !== room.id
    ? `${room.discussion.roomTitle} · ${room.title}`
    : room.title;
}

export function roomMachineLabels(
  machines: readonly { readonly environmentId: EnvironmentId; readonly label: string }[],
  local?: { readonly id: EnvironmentId | null; readonly label: string },
) {
  const seen = new Set<string>();
  const duplicate = new Set<string>();
  for (const { label } of machines) {
    if (seen.has(label)) duplicate.add(label);
    seen.add(label);
  }
  return new Map(
    machines.map(({ environmentId, label }) => [
      environmentId,
      duplicate.has(label)
        ? `${environmentId === local?.id ? local.label : environmentId.slice(0, 8)} · ${label}`
        : label,
    ]),
  );
}

export function roomArchiveKind(rooms: readonly MatterBotRoom[]) {
  const hasDiscussions = rooms.some((room) => room.id !== roomRoot(room));
  if (!hasDiscussions) return "rooms";
  return rooms.some((room) => room.id === roomRoot(room)) ? "mixed" : "discussions";
}

export function roomPolicyScope(room: MatterBotRoom) {
  return room.discussion?.linked ? { applyToRoom: room.discussion.rootId } : {};
}

export function roomNeedsDiscussionArchive(room: MatterBotRoom) {
  return room.id === roomRoot(room) && room.discussion?.hasOpenDiscussions === true;
}

export function createdDiscussion(environmentId: EnvironmentId, rootId: string, result: Entry) {
  return result.environmentId === environmentId &&
    result.room.id.length > 0 &&
    result.room.id !== rootId &&
    result.room.discussion?.rootId === rootId &&
    result.room.discussion.linked &&
    !result.room.archivedAt
    ? result.room
    : null;
}

const updated = (room: MatterBotRoom) => room.lastMessageAt ?? room.createdAt;

export function openDiscussions(rooms: readonly MatterBotRoom[], rootId: string) {
  return rooms
    .filter((room) => room.archivedAt === null && roomRoot(room) === rootId)
    .sort(
      (left, right) =>
        Number(right.id === rootId) - Number(left.id === rootId) ||
        updated(right).localeCompare(updated(left)),
    );
}

/** One Crew row per host and roster. Navigation can follow an unread discussion, but room
 * management always uses Main and a read receipt always belongs to a real transcript. */
export function roomGroups(entries: readonly Entry[]) {
  const groups = new Map<string, Entry[]>();
  for (const entry of entries) {
    if (entry.room.archivedAt !== null) continue;
    const key = JSON.stringify([entry.environmentId, roomRoot(entry.room)]);
    const siblings = groups.get(key);
    if (siblings) siblings.push(entry);
    else groups.set(key, [entry]);
  }
  return [...groups.values()]
    .flatMap((siblings) => {
      const main = siblings.find(({ room }) => room.id === roomRoot(room));
      if (!main) return [];
      siblings.sort((left, right) => updated(right.room).localeCompare(updated(left.room)));
      const latest = siblings[0]!;
      const target = siblings.find(({ room }) => room.read?.unreadCount) ?? latest;
      return [
        {
          main,
          target,
          rooms: siblings.map(({ room }) => room),
          updatedAt: updated(latest.room),
          unreadCount: siblings.reduce(
            (total, { room }) => total + (room.read?.unreadCount ?? 0),
            0,
          ),
          working: siblings.some(({ room }) => room.inFlight > 0),
          paused: siblings.some(({ room }) => room.state === "paused"),
        },
      ];
    })
    .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
}

export type RoomGroup = ReturnType<typeof roomGroups>[number];
