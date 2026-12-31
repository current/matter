/* oxlint-disable shadcn/no-unknown-classes -- the `mbr-*` classes come from the fork stylesheet matter/bots.css, which loads outside Tailwind. */
import {
  roomArchiveKind,
  roomDisplayTitle,
  roomRoot,
} from "@t3tools/client-runtime/matter/room-discussions";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { MatterBotRoom } from "@t3tools/contracts/matterBotRooms";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { useState } from "react";

import { useMatterApiConfig } from "../../../addons/matterApi";
import { Button } from "../../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../../ui/dialog";
import { toastManager } from "../../ui/toast";
import {
  bumpMatterBotRooms,
  matterBotRoomsApi,
  useMatterBotRoomsRevision,
  usePolled,
} from "./matterBotRoomsApi";
import { matterBotErrorMessage } from "./matterBotsApi";

const day = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });

/** Archived rooms, read while Crew is shown so its row can count them. */
export function useMatterArchivedRooms(environmentId: EnvironmentId, open: boolean) {
  const config = useMatterApiConfig(environmentId);
  const revision = useMatterBotRoomsRevision();
  // A room write reads again at once and keeps the list shown meanwhile.
  return usePolled(
    config ? `archived-rooms:${environmentId}` : null,
    () => matterBotRoomsApi.archived(config!),
    () => (open ? 12_000 : 60_000),
    `${revision}:${open}`,
  );
}

/** Archived rooms with Restore; a room's name opens it read-only. Mounted by Crew. */
export function MatterArchivedRoomsSheet({
  rooms,
  environmentId,
  writable,
  isOpen,
  setOpen,
}: {
  rooms: readonly MatterBotRoom[];
  environmentId: EnvironmentId;
  writable: boolean;
  isOpen: boolean;
  setOpen: (open: boolean) => void;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const config = useMatterApiConfig(environmentId);
  const [restoring, setRestoring] = useState<string | null>(null);
  // Rooms restored here leave the list at once, ahead of the next read. The archive date is
  // part of the key, so a room archived again later is listed again.
  const [restored, setRestored] = useState<readonly string[]>([]);
  const key = (room: MatterBotRoom) => `${room.id}:${room.archivedAt}`;
  const shown = rooms.filter((room) => !restored.includes(key(room)));
  const kind = roomArchiveKind(shown);
  const heading =
    kind === "discussions"
      ? gt`Archived discussions`
      : kind === "mixed"
        ? gt`Archived rooms and discussions`
        : gt`Archived rooms`;
  const archivedIds = new Set(shown.map((room) => room.id));
  const needsParent = (room: MatterBotRoom) =>
    roomRoot(room) !== room.id && archivedIds.has(roomRoot(room));
  const show = (room: MatterBotRoom) => {
    setOpen(false);
    void navigate({
      to: "/bots/matter/rooms/$roomId",
      params: { roomId: room.id },
      search: { environmentId },
    });
  };
  const restore = async (room: MatterBotRoom, row: HTMLElement | null) => {
    if (!writable || !config || restoring) return;
    setRestoring(room.id);
    // Keyboard focus moves to the neighbouring room's Restore before this row goes.
    const next = (
      row?.nextElementSibling ?? row?.previousElementSibling
    )?.querySelector<HTMLElement>("[data-restore]");
    try {
      await matterBotRoomsApi.restore(config, room.id);
      bumpMatterBotRooms();
      next?.focus();
      setRestored((keys) => [...keys, key(room)]);
      // The last room restored leaves nothing to list here.
      if (shown.length === 1) show(room);
    } catch (error) {
      toastManager.add({
        type: "error",
        title:
          roomRoot(room) !== room.id
            ? gt`Could not restore the discussion`
            : gt`Could not restore the room`,
        description: matterBotErrorMessage(error),
      });
    }
    setRestoring(null);
  };
  return (
    <Dialog open={isOpen} onOpenChange={setOpen}>
      <DialogPopup className="max-w-md" data-matter-archived-rooms="">
        <DialogHeader>
          <DialogTitle>{heading}</DialogTitle>
          <DialogDescription>
            {kind === "discussions"
              ? gt`Restore a discussion to message it again. Its transcript is kept.`
              : kind === "mixed"
                ? gt`Restore to resume a conversation with its history intact.`
                : gt`Restore a room to message it again. Its transcript is kept.`}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          {shown.length === 0 ? (
            <p className="text-muted-foreground text-sm">
              <T>The archive is empty.</T>
            </p>
          ) : (
            <ul className="mbr-archive-list" aria-label={heading}>
              {shown.map((room) => (
                <li key={room.id}>
                  <button type="button" className="mbr-archive-open" onClick={() => show(room)}>
                    <span className="mbr-archive-title">{roomDisplayTitle(room)}</span>
                    <span className="mbr-archive-meta">
                      {kind === "mixed"
                        ? `${roomRoot(room) === room.id ? gt`Room` : gt`Discussion`} · `
                        : null}
                      {room.archivedAt
                        ? gt`Archived ${{ date: day.format(Date.parse(room.archivedAt)) }}`
                        : null}
                      {needsParent(room)
                        ? ` · ${gt`Restore the room before its discussions.`}`
                        : room.lastMessagePreview
                          ? ` · ${room.lastMessagePreview}`
                          : null}
                    </span>
                  </button>
                  <Button
                    size="xs"
                    variant="outline"
                    data-restore=""
                    disabled={!writable || restoring !== null || needsParent(room)}
                    aria-label={gt`Restore ${{ title: roomDisplayTitle(room) }}`}
                    onClick={(event) => void restore(room, event.currentTarget.closest("li"))}
                  >
                    {restoring === room.id ? gt`Restoring…` : gt`Restore`}
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </DialogPanel>
      </DialogPopup>
    </Dialog>
  );
}
