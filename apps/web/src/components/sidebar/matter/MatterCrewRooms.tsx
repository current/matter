/* oxlint-disable shadcn/no-unknown-classes -- the `mfs-*` and `mbr-*` classes come from the fork stylesheets matter/sidebar.css and matter/bots.css, which load outside Tailwind. */
import type { BotIdentity, MatterBotRoom } from "@t3tools/contracts";
import { Link, useLocation } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { ArchiveIcon, UsersIcon } from "lucide-react";

import { useMatterApiConfig } from "../../../addons/matterApi";
import {
  MatterArchivedRoomsSheet,
  openMatterArchivedRooms,
  useMatterArchivedRooms,
} from "../../bots/matter/MatterBotArchivedRooms";
import { MatterBotAvatar } from "../../bots/matter/MatterBotAvatar";
import { matterBotIdentityFace } from "../../bots/matter/MatterBotIdentityAvatar";
import { openMatterNewRoom } from "../../bots/matter/MatterBotRoomSettings";
import {
  matterBotRoomsApi,
  useMatterBotRoomsRevision,
  usePolled,
} from "../../bots/matter/matterBotRoomsApi";
import { compactAge } from "./matterFinalSidebar.logic";

/** Rooms in the Crew list after the bots, and the row that makes one once two bots exist. */
export function MatterCrewRooms({ bots, nowMs }: { bots: readonly BotIdentity[]; nowMs: number }) {
  const gt = useGT();
  const config = useMatterApiConfig();
  const revision = useMatterBotRoomsRevision();
  const pathname = useLocation({ select: (location) => location.pathname });
  const rooms = usePolled(
    config ? "crew-rooms" : null,
    () => matterBotRoomsApi.list(config!),
    (list) => (list?.some((room) => room.inFlight > 0) ? 3000 : 12000),
    revision,
  );
  const archived = useMatterArchivedRooms().data ?? [];
  const native = bots.filter((bot) => bot.providerId === "matter");
  return (
    <>
      {(rooms.data ?? []).map((room) => (
        <CrewRoomRow
          key={room.id}
          room={room}
          bots={native}
          nowMs={nowMs}
          active={pathname === `/bots/matter/rooms/${room.id}`}
        />
      ))}
      {native.length >= 2 ? (
        <li>
          <button
            type="button"
            className="mfs-row"
            data-matter-new-room-row=""
            onClick={openMatterNewRoom}
          >
            <span className="mfs-av">
              <UsersIcon aria-hidden className="size-3.5" />
            </span>
            <span className="mfs-t">{gt`New room`}</span>
          </button>
        </li>
      ) : null}
      {archived.length > 0 ? (
        <li>
          <button
            type="button"
            className="mfs-row"
            data-matter-archived-rooms-row=""
            onClick={openMatterArchivedRooms}
          >
            <span className="mfs-av">
              <ArchiveIcon aria-hidden className="size-3.5" />
            </span>
            <span className="mfs-t">{gt`Archived rooms`}</span>
            <span className="mfs-a">{archived.length}</span>
          </button>
        </li>
      ) : null}
      <MatterArchivedRoomsSheet rooms={archived} />
    </>
  );
}

function CrewRoomRow({
  room,
  bots,
  nowMs,
  active,
}: {
  room: MatterBotRoom;
  bots: readonly BotIdentity[];
  nowMs: number;
  active: boolean;
}) {
  const gt = useGT();
  const faces = room.memberIds
    .flatMap((id) => bots.filter((bot) => bot.remoteBotId === id))
    .slice(0, 2);
  const age = compactAge(room.lastMessageAt, nowMs);
  const count = room.read?.unreadCount ?? 0;
  const status =
    room.inFlight > 0 ? (
      // The state is a word, as on a working chat; the colour and the age only back it up.
      // It comes before Paused: a cap can hold some replies while another bot still answers.
      <>
        <span className="mfs-st" data-tone="running">
          <span aria-hidden className="mfs-dot bg-success" />
          {gt({ context: "bots in a room are answering now" })`Working`}
        </span>
        {age ? <span className="mfs-a">{age}</span> : null}
      </>
    ) : room.state === "paused" ? (
      <span className="mfs-need">{gt`Paused`}</span>
    ) : (
      <span className="mfs-a">{age}</span>
    );
  return (
    <li>
      <Link
        to="/bots/matter/rooms/$roomId"
        params={{ roomId: room.id }}
        aria-current={active ? "page" : undefined}
        className="mfs-row"
        data-matter-room-row=""
      >
        <span className="mfs-av mbr-crew-faces" data-count={faces.length}>
          {faces.map((bot) => {
            const face = matterBotIdentityFace(bot);
            return (
              <MatterBotAvatar
                key={bot.remoteBotId}
                avatar={face.avatar}
                identity={bot.remoteBotId}
                size={13}
                still
              />
            );
          })}
        </span>
        <span className="mfs-t">{room.title}</span>
        {count > 0 ? (
          <span className="mfs-st" data-tone="running">{gt`${{ count }} new`}</span>
        ) : null}
        {status}
      </Link>
    </li>
  );
}
