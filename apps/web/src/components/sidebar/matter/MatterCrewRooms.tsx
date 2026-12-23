/* oxlint-disable shadcn/no-unknown-classes -- the `mcb-*` classes come from the fork stylesheet matterCrewSidebar.css, which loads outside Tailwind. */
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
import { lazy, Suspense } from "react";

import { useMatterPresence, type MatterPresencePhase } from "../../../lib/matterPresence";
import { useEnvironments } from "../../../state/environments";
import type { useMatterBotRoster } from "../../bots/matter/matterBotHosts";
import { useMatterApiConfig } from "../../../addons/matterApi";
import { useMatterArchivedRooms } from "../../bots/matter/useMatterArchivedRooms";

const LazyMatterArchivedRoomsSheet = lazy(() =>
  import("../../bots/matter/MatterBotArchivedRooms").then((m) => ({
    default: m.MatterArchivedRoomsSheet,
  })),
);
import {
  matterBotRoomsApi,
  useMatterBotRoomsRevision,
  usePolled,
} from "../../bots/matter/matterBotRoomsApi";
import { openMatterNewRoom } from "../../bots/matter/matterNewRoomStore";
import { MatterLiveText } from "../../matter/MatterLiveText";
import { CrewStatus } from "./MatterCrewBots";
import { compactAge } from "./matterFinalSidebar.logic";
import { attachSidebarRowMotion } from "./matterSidebarMotion";
import { MatterMenuItem } from "./MatterRailParts";
import { RoomGlyph } from "./MatterTimelineIcons";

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
  return {
    loaded: rooms.data !== undefined,
    groups: roomGroups(
      (rooms.data ?? []).map((room) => ({ room, environmentId: host.environmentId })),
    ),
  };
}

/** Crew lists a room only while it has news, replies under way or held, or is open. */
export function MatterCrewRooms({
  hosts,
  nowMs,
  all = false,
}: {
  hosts: RoomHosts;
  nowMs: number;
  /** Every room, not only those with news. */
  all?: boolean;
}) {
  const labelOf = useRoomHostLabel(hosts);
  return (
    <>
      {hosts.map((host) => (
        <HostRooms
          key={host.environmentId}
          host={host}
          label={labelOf(host)}
          nowMs={nowMs}
          all={all}
        />
      ))}
    </>
  );
}

function HostRooms({
  host,
  label,
  nowMs,
  all,
}: {
  host: RoomHost;
  label: string | null;
  nowMs: number;
  all: boolean;
}) {
  const { groups, loaded } = useHostRooms(host, 12000);
  if (!loaded && groups.length === 0) return null;
  return <HostRoomsList host={host} groups={groups} label={label} nowMs={nowMs} all={all} />;
}

function HostRoomsList({
  host,
  groups,
  label,
  nowMs,
  all,
}: {
  host: RoomHost;
  groups: readonly RoomGroup[];
  label: string | null;
  nowMs: number;
  all: boolean;
}) {
  const { environmentId, bots } = host;
  const selectedHost = useLocation({ select: (location) => location.search.environmentId });
  const pathname = useLocation({ select: (location) => location.pathname });
  const selected = selectedHost === undefined ? host.primary : selectedHost === environmentId;
  const visible = groups.flatMap((group) => {
    const active = selected
      ? group.rooms.find((room) => pathname === `/bots/matter/rooms/${room.id}`)?.id
      : undefined;
    if (!all && !active && group.unreadCount === 0 && !group.working && !group.paused) return [];
    return [{ group, active }];
  });
  const presence = useMatterPresence(visible, (item) => item.group.main.room.id);
  return (
    <>
      {presence.entries.map((entry) => (
        <CrewRoomRow
          key={entry.key}
          group={entry.item.group}
          bots={bots}
          environmentId={environmentId}
          label={label}
          nowMs={nowMs}
          active={entry.item.active}
          presence={entry.phase}
          onPresenceEnd={(phase) =>
            phase === "exit" ? presence.exited(entry.key) : presence.entered(entry.key)
          }
        />
      ))}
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
  const { groups } = useHostRooms(host, 12000);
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
    <Suspense fallback={null}>
      <LazyMatterArchivedRoomsSheet
        rooms={archived}
        isOpen
        setOpen={(open) => {
          if (!open) close();
        }}
        environmentId={host.environmentId}
        writable={host.writable}
      />
    </Suspense>
  );
}

/** A room in Crew, on the bot rows' two lines: its glyph, title and status column, then its state. */
function CrewRoomRow({
  environmentId,
  label,
  group,
  bots,
  nowMs,
  active,
  presence,
  onPresenceEnd,
}: {
  environmentId: EnvironmentId;
  label: string | null;
  group: RoomGroup;
  bots: readonly BotIdentity[];
  nowMs: number;
  active: string | undefined;
  presence: MatterPresencePhase;
  onPresenceEnd: (phase: "enter" | "exit") => void;
}) {
  const gt = useGT();
  const room = group.main.room;
  const members = room.memberIds
    .flatMap((id) => bots.filter((bot) => bot.remoteBotId === id))
    .map((bot) => bot.name);
  const age = compactAge(group.rooms[0]?.lastMessageAt ?? null, nowMs);
  const count = group.unreadCount;
  // Working comes before Paused: a cap can hold some replies while another bot still answers.
  const [state, tone] = group.working
    ? [gt({ context: "bots in a room are answering now" })`Working`, "running"]
    : group.paused
      ? [gt`Paused`, "needs"]
      : [null, undefined];
  const text = [count > 0 ? gt`${{ count }} new` : members.join(", "), label]
    .filter(Boolean)
    .join(" · ");
  const line = [text, state].filter(Boolean).join(", ");
  const leaving = presence === "exit";
  return (
    <li
      ref={(element) =>
        attachSidebarRowMotion(element, presence, "mcb-row-open", "mcb-row-close", onPresenceEnd)
      }
      className="mcb-item"
      data-presence={presence === "steady" ? undefined : presence}
      inert={leaving || undefined}
      onAnimationEnd={(event) => {
        if (
          event.target === event.currentTarget &&
          (presence === "enter" || presence === "exit") &&
          event.animationName === (presence === "enter" ? "mcb-row-open" : "mcb-row-close")
        ) {
          onPresenceEnd(presence);
        }
      }}
    >
      <div className="mcb-clip">
        <Link
          to="/bots/matter/rooms/$roomId"
          params={{ roomId: active ?? group.target.room.id }}
          search={{ environmentId }}
          aria-current={active ? "page" : undefined}
          aria-label={[room.title, line].filter(Boolean).join(", ")}
          className="mcb-row"
          data-unread={count > 0 ? "" : undefined}
          data-matter-room-row=""
        >
          <span className="mcb-tile" aria-hidden>
            <RoomGlyph />
          </span>
          <span className="mcb-txt">
            <span className="mcb-l1">
              <span className="mcb-n">{room.title}</span>
              <CrewStatus
                working={tone === "running"}
                needsYou={tone === "needs"}
                unread={count > 0}
                age={age}
                hold={leaving}
              />
            </span>
            <span className="mcb-l2" data-tone={count > 0 ? undefined : "muted"}>
              <MatterLiveText text={text} hold={leaving} />
              <MatterLiveText
                className="mlf-st"
                data-tone={tone}
                data-empty={state === null ? "" : undefined}
                text={state ?? ""}
                live={tone === "running" && !leaving}
                hold={leaving}
              />
            </span>
          </span>
        </Link>
      </div>
    </li>
  );
}
