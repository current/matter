/* oxlint-disable shadcn/no-unknown-classes -- the `mbr-*` classes come from the fork stylesheet matter/bots.css, which loads outside Tailwind. */
import type { MatterBotRoom } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { useState, useSyncExternalStore } from "react";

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

let open = false;
const listeners = new Set<() => void>();
function setOpen(next: boolean) {
  open = next;
  for (const listener of listeners) listener();
}
/** Opens the Archived rooms sheet from Crew. */
export function openMatterArchivedRooms() {
  setOpen(true);
}

const day = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });

/** Archived rooms, read while Crew is shown so its row can count them. */
export function useMatterArchivedRooms() {
  const config = useMatterApiConfig();
  const revision = useMatterBotRoomsRevision();
  // A room write reads again at once and keeps the list shown meanwhile.
  return usePolled(
    config ? "archived-rooms" : null,
    () => matterBotRoomsApi.archived(config!),
    () => 60_000,
    revision,
  );
}

/** Archived rooms with Restore; a room's name opens it read-only. Mounted by Crew. */
export function MatterArchivedRoomsSheet({ rooms }: { rooms: readonly MatterBotRoom[] }) {
  const gt = useGT();
  const navigate = useNavigate();
  const config = useMatterApiConfig();
  const isOpen = useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => open,
    () => false,
  );
  const [restoring, setRestoring] = useState<string | null>(null);
  // Rooms restored here leave the list at once, ahead of the next read. The archive date is
  // part of the key, so a room archived again later is listed again.
  const [restored, setRestored] = useState<readonly string[]>([]);
  const key = (room: MatterBotRoom) => `${room.id}:${room.archivedAt}`;
  const shown = rooms.filter((room) => !restored.includes(key(room)));
  const show = (room: MatterBotRoom) => {
    setOpen(false);
    void navigate({ to: "/bots/matter/rooms/$roomId", params: { roomId: room.id } });
  };
  const restore = async (room: MatterBotRoom, row: HTMLElement | null) => {
    if (!config || restoring) return;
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
        title: gt`Could not restore the room`,
        description: matterBotErrorMessage(error),
      });
    }
    setRestoring(null);
  };
  return (
    <Dialog open={isOpen} onOpenChange={setOpen}>
      <DialogPopup className="max-w-md" data-matter-archived-rooms="">
        <DialogHeader>
          <DialogTitle>
            <T>Archived rooms</T>
          </DialogTitle>
          <DialogDescription>
            <T>Restore a room to message it again. Its transcript is kept.</T>
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          {shown.length === 0 ? (
            <p className="text-muted-foreground text-sm">
              <T>No archived rooms.</T>
            </p>
          ) : (
            <ul className="mbr-archive-list" aria-label={gt`Archived rooms`}>
              {shown.map((room) => (
                <li key={room.id}>
                  <button type="button" className="mbr-archive-open" onClick={() => show(room)}>
                    <span className="mbr-archive-title">{room.title}</span>
                    <span className="mbr-archive-meta">
                      {room.archivedAt
                        ? gt`Archived ${{ date: day.format(Date.parse(room.archivedAt)) }}`
                        : null}
                      {room.lastMessagePreview ? ` · ${room.lastMessagePreview}` : null}
                    </span>
                  </button>
                  <Button
                    size="xs"
                    variant="outline"
                    data-restore=""
                    disabled={restoring === room.id}
                    aria-label={gt`Restore ${{ title: room.title }}`}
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
