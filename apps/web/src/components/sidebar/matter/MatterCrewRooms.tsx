/* oxlint-disable shadcn/no-unknown-classes -- the `mfs-*` and `mbr-*` classes come from the fork stylesheets matter/sidebar.css and matter/bots.css, which load outside Tailwind. */
import type { BotIdentity, EnvironmentId, MatterBotRoom } from "@t3tools/contracts";
import { Link, useLocation } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { ArchiveIcon, UsersIcon } from "lucide-react";

import { useState } from "react";
import { useEnvironments } from "../../../state/environments";
import type { useMatterBotRoster } from "../../bots/matter/matterBotHosts";
import { useMatterApiConfig } from "../../../addons/matterApi";
import {
  MatterArchivedRoomsSheet,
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

type RoomHosts = ReturnType<typeof useMatterBotRoster>["roomHosts"];

export function MatterCrewRooms({ hosts, nowMs }: { hosts: RoomHosts; nowMs: number }) {
  const gt = useGT();
  const { environments } = useEnvironments();
  const first = hosts.find((host) => host.writable && host.bots.length >= 2);
  return (
    <>
      {hosts.map((host) => (
        <HostRooms
          key={host.environmentId}
          host={host}
          label={
            hosts.length > 1 || !host.primary
              ? (host.label ??
                environments.find((item) => item.environmentId === host.environmentId)?.label ??
                gt`This computer`)
              : null
          }
          nowMs={nowMs}
        />
      ))}
      {first ? (
        <li>
          <button
            type="button"
            className="mfs-row"
            data-matter-new-room-row=""
            onClick={() => openMatterNewRoom(first.environmentId)}
          >
            <span className="mfs-av">
              <UsersIcon aria-hidden className="size-3.5" />
            </span>
            <span className="mfs-t">{gt`New room`}</span>
          </button>
        </li>
      ) : null}
    </>
  );
}

function HostRooms({
  host,
  label,
  nowMs,
}: {
  host: RoomHosts[number];
  label: string | null;
  nowMs: number;
}) {
  const gt = useGT();
  const { environmentId, bots, writable } = host;
  const [open, setOpen] = useState(false);
  const config = useMatterApiConfig(environmentId);
  const revision = useMatterBotRoomsRevision();
  const selectedHost = useLocation({ select: (location) => location.search.environmentId });
  const pathname = useLocation({ select: (location) => location.pathname });
  const rooms = usePolled(
    config ? `crew-rooms:${environmentId}` : null,
    () => matterBotRoomsApi.list(config!),
    (list) => (list?.some((room) => room.inFlight > 0) ? 3000 : 12000),
    revision,
  );
  const archived = useMatterArchivedRooms(environmentId).data ?? [];
  const selected = selectedHost === undefined ? host.primary : selectedHost === environmentId;
  return (
    <>
      {(rooms.data ?? []).map((room) => (
        <CrewRoomRow
          key={room.id}
          room={room}
          bots={bots}
          environmentId={environmentId}
          label={label}
          nowMs={nowMs}
          active={selected && pathname === `/bots/matter/rooms/${room.id}`}
        />
      ))}
      {archived.length > 0 ? (
        <li>
          <button
            type="button"
            className="mfs-row"
            data-matter-archived-rooms-row=""
            style={label ? { height: "auto", minHeight: 40 } : undefined}
            onClick={() => setOpen(true)}
          >
            <span className="mfs-av">
              <ArchiveIcon aria-hidden className="size-3.5" />
            </span>
            <RoomLabel title={gt`Archived rooms`} label={label} />
            <span className="mfs-a">{archived.length}</span>
          </button>
        </li>
      ) : null}
      <MatterArchivedRoomsSheet
        rooms={archived}
        isOpen={open}
        setOpen={setOpen}
        environmentId={environmentId}
        writable={writable}
      />
    </>
  );
}

function RoomLabel({ title, label }: { title: string; label: string | null }) {
  return label ? (
    <span className="min-w-0 flex-1 py-1 leading-tight">
      <span className="block truncate">{title}</span>
      <span className="mfs-a block truncate">{label}</span>
    </span>
  ) : (
    <span className="mfs-t">{title}</span>
  );
}

function CrewRoomRow({
  environmentId,
  label,
  room,
  bots,
  nowMs,
  active,
}: {
  environmentId: EnvironmentId;
  label: string | null;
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
        search={{ environmentId }}
        aria-current={active ? "page" : undefined}
        className="mfs-row"
        data-matter-room-row=""
        style={label ? { height: "auto", minHeight: 40 } : undefined}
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
        <RoomLabel title={room.title} label={label} />
        {count > 0 ? (
          <span className="mfs-st" data-tone="running">{gt`${{ count }} new`}</span>
        ) : null}
        {status}
      </Link>
    </li>
  );
}
