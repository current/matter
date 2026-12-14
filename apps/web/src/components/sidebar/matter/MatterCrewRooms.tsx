/* oxlint-disable shadcn/no-unknown-classes -- the `mfs-*` and `mbr-*` classes come from the fork stylesheets matter/sidebar.css and matter/bots.css, which load outside Tailwind. */
import {
  roomArchiveKind,
  roomGroups,
  type RoomGroup,
} from "@t3tools/client-runtime/matter/room-discussions";
import type { BotIdentity, EnvironmentId } from "@t3tools/contracts";
import { Menu as MenuPrimitive } from "@base-ui/react/menu";
import { Link, useLocation, useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { ArchiveIcon, ChevronRightIcon, PlusIcon, UsersIcon } from "lucide-react";

import { useEnvironments } from "../../../state/environments";
import type { useMatterBotRoster } from "../../bots/matter/matterBotHosts";
import { useMatterApiConfig } from "../../../addons/matterApi";
import {
  MatterArchivedRoomsSheet,
  useMatterArchivedRooms,
} from "../../bots/matter/MatterBotArchivedRooms";
import { MatterBotAvatar } from "../../bots/matter/MatterBotAvatar";
import { matterBotIdentityFace } from "../../bots/matter/MatterBotIdentityAvatar";
import {
  matterBotRoomsApi,
  useMatterBotRoomsRevision,
  usePolled,
} from "../../bots/matter/matterBotRoomsApi";
import { openMatterNewRoom } from "../../bots/matter/MatterBotRoomSettings";
import { compactAge } from "./matterFinalSidebar.logic";
import { MatterMenuItem } from "./MatterRailParts";

type RoomHosts = ReturnType<typeof useMatterBotRoster>["roomHosts"];
type RoomHost = RoomHosts[number];

function useRoomHostLabel(hosts: RoomHosts) {
  const gt = useGT();
  const { environments } = useEnvironments();
  return (host: RoomHost) =>
    hosts.length > 1 || !host.primary
      ? (host.label ??
        environments.find((item) => item.environmentId === host.environmentId)?.label ??
        gt`This computer`)
      : null;
}

function useHostRooms(host: RoomHost, intervalMs: number) {
  const config = useMatterApiConfig(host.environmentId);
  const revision = useMatterBotRoomsRevision();
  const rooms = usePolled(
    config ? `crew-rooms:${host.environmentId}` : null,
    () => matterBotRoomsApi.list(config!),
    (list) => (list?.some((room) => room.inFlight > 0) ? 3000 : intervalMs),
    revision,
  );
  return roomGroups(
    (rooms.data ?? []).map((room) => ({ room, environmentId: host.environmentId })),
  );
}

/** Crew lists a room only while it has news, replies under way or held, or is open. */
export function MatterCrewRooms({ hosts, nowMs }: { hosts: RoomHosts; nowMs: number }) {
  const labelOf = useRoomHostLabel(hosts);
  return (
    <>
      {hosts.map((host) => (
        <HostRooms key={host.environmentId} host={host} label={labelOf(host)} nowMs={nowMs} />
      ))}
    </>
  );
}

function HostRooms({
  host,
  label,
  nowMs,
}: {
  host: RoomHost;
  label: string | null;
  nowMs: number;
}) {
  const { environmentId, bots } = host;
  const selectedHost = useLocation({ select: (location) => location.search.environmentId });
  const pathname = useLocation({ select: (location) => location.pathname });
  const groups = useHostRooms(host, 12000);
  const selected = selectedHost === undefined ? host.primary : selectedHost === environmentId;
  return (
    <>
      {groups.map((group) => {
        const active = selected
          ? group.rooms.find((room) => pathname === `/bots/matter/rooms/${room.id}`)?.id
          : undefined;
        if (!active && group.unreadCount === 0 && !group.working && !group.paused) return null;
        return (
          <CrewRoomRow
            key={group.main.room.id}
            group={group}
            bots={bots}
            environmentId={environmentId}
            label={label}
            nowMs={nowMs}
            active={active}
          />
        );
      })}
    </>
  );
}

/** Crew's … menu → Rooms: every room, by computer, and each computer's archive. */
export function MatterCrewRoomsMenu({
  hosts,
  onArchived,
}: {
  hosts: RoomHosts;
  onArchived: (host: RoomHost) => void;
}) {
  const gt = useGT();
  const labelOf = useRoomHostLabel(hosts);
  return (
    <MenuPrimitive.SubmenuRoot>
      <MenuPrimitive.SubmenuTrigger className="mk-menu-item">
        <UsersIcon aria-hidden />
        <span className="mk-menu-text">{gt`Rooms`}</span>
        <ChevronRightIcon aria-hidden className="mk-menu-sub" />
      </MenuPrimitive.SubmenuTrigger>
      <MenuPrimitive.Portal>
        <MenuPrimitive.Positioner
          side="inline-end"
          align="start"
          alignOffset={-4}
          sideOffset={2}
          className="z-[130]"
        >
          <MenuPrimitive.Popup className="mk-menu outline-none [-webkit-app-region:no-drag]">
            {hosts.map((host, index) => (
              <HostRoomsMenu
                key={host.environmentId}
                host={host}
                label={labelOf(host)}
                first={index === 0}
                onArchived={() => onArchived(host)}
              />
            ))}
          </MenuPrimitive.Popup>
        </MenuPrimitive.Positioner>
      </MenuPrimitive.Portal>
    </MenuPrimitive.SubmenuRoot>
  );
}

function HostRoomsMenu({
  host,
  label,
  first,
  onArchived,
}: {
  host: RoomHost;
  label: string | null;
  first: boolean;
  onArchived: () => void;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const groups = useHostRooms(host, 12000);
  const archived = useMatterArchivedRooms(host.environmentId, false).data ?? [];
  const archiveKind = roomArchiveKind(archived);
  return (
    <>
      {first ? null : <div className="mk-menu-sep" />}
      {label ? <div className="mk-menu-label">{label}</div> : null}
      {groups.length === 0 ? (
        host.writable && host.bots.length >= 2 ? (
          <MatterMenuItem
            icon={<PlusIcon aria-hidden />}
            label={gt`New room`}
            onClick={() => openMatterNewRoom(host.environmentId)}
          />
        ) : (
          <div className="mk-menu-item" data-disabled="">
            <span className="mk-menu-text">{gt`No rooms yet`}</span>
          </div>
        )
      ) : null}
      {groups.map((group) => (
        <MatterMenuItem
          key={group.main.room.id}
          label={group.main.room.title}
          hint={
            group.unreadCount > 0 ? (
              <span className="mk-menu-hint">{gt`${{ count: group.unreadCount }} new`}</span>
            ) : undefined
          }
          onClick={() =>
            void navigate({
              to: "/bots/matter/rooms/$roomId",
              params: { roomId: group.target.room.id },
              search: { environmentId: host.environmentId },
            })
          }
        />
      ))}
      {archived.length > 0 ? (
        <MatterMenuItem
          icon={<ArchiveIcon aria-hidden />}
          label={
            archiveKind === "discussions"
              ? gt`Archived discussions`
              : archiveKind === "mixed"
                ? gt`Room archive`
                : gt`Archived rooms`
          }
          hint={<span className="mk-menu-hint">{archived.length}</span>}
          onClick={onArchived}
        />
      ) : null}
    </>
  );
}

/** One computer's archived rooms, opened from the Rooms menu. */
export function MatterCrewArchivedRooms({ host, close }: { host: RoomHost; close: () => void }) {
  const archived = useMatterArchivedRooms(host.environmentId, true).data ?? [];
  return (
    <MatterArchivedRoomsSheet
      rooms={archived}
      isOpen
      setOpen={(open) => {
        if (!open) close();
      }}
      environmentId={host.environmentId}
      writable={host.writable}
    />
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
  group,
  bots,
  nowMs,
  active,
}: {
  environmentId: EnvironmentId;
  label: string | null;
  group: RoomGroup;
  bots: readonly BotIdentity[];
  nowMs: number;
  active: string | undefined;
}) {
  const gt = useGT();
  const room = group.main.room;
  const faces = room.memberIds
    .flatMap((id) => bots.filter((bot) => bot.remoteBotId === id))
    .slice(0, 2);
  const age = compactAge(group.rooms[0]?.lastMessageAt ?? null, nowMs);
  const count = group.unreadCount;
  const status = group.working ? (
    // The state is a word, as on a working chat; the colour and the age only back it up.
    // It comes before Paused: a cap can hold some replies while another bot still answers.
    <>
      <span className="mfs-st" data-tone="running">
        <span aria-hidden className="mfs-dot bg-success" />
        {gt({ context: "bots in a room are answering now" })`Working`}
      </span>
      {age ? <span className="mfs-a">{age}</span> : null}
    </>
  ) : group.paused ? (
    <span className="mfs-need">{gt`Paused`}</span>
  ) : (
    <span className="mfs-a">{age}</span>
  );
  return (
    <li>
      <Link
        to="/bots/matter/rooms/$roomId"
        params={{ roomId: active ?? group.target.room.id }}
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
