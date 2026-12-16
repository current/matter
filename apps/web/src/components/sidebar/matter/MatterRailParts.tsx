/* oxlint-disable shadcn/no-unknown-classes -- the `mts-*`, `mfs-*` and `mk-*` classes come from the fork stylesheets matter/timeline-sidebar.css, matter/sidebar.css and matter/kit.css, which load outside Tailwind. */
import { Menu as MenuPrimitive } from "@base-ui/react/menu";
import { matterBotAvatarColorHex } from "@t3tools/client-runtime/matter/bot-avatar";
import { botPinKey } from "@t3tools/client-runtime/matter/bot-pins";
import type { BotIdentity, ContextMenuItem, ProviderDriverKind } from "@t3tools/contracts";
import { Link, linkOptions, useLocation, useNavigate } from "@tanstack/react-router";
import { useGT, useMessages } from "gt-react";
import {
  ActivityIcon,
  BotIcon,
  CalendarDaysIcon,
  ChartNoAxesColumnIcon,
  CheckIcon,
  ChevronDownIcon,
  EllipsisIcon,
  GlobeIcon,
  InboxIcon,
  PlusIcon,
  RadioIcon,
  SettingsIcon,
  UnplugIcon,
  UsersIcon,
} from "lucide-react";
import {
  lazy,
  Suspense,
  useEffect,
  useState,
  type CSSProperties,
  type MouseEvent,
  type ReactNode,
} from "react";

import "./matterCrewSidebar.css";

import { openClaudeCloudDialog } from "../../../addons/claudeCloudApi";
import { matterApiConfigFor, useMatterApiConfig } from "../../../addons/matterApi";
import { useEnabledBotProviderAddons, useIsAddonEnabled } from "../../../addons/useAddonRegistry";
import { contextMenuSourceOf, openContextMenuFromKeyboard } from "../../../contextMenuSource";
import { useNowMinute } from "../../../hooks/useNowMinute";
import { useStableCallback } from "../../../hooks/useStableCallback";
import { setVoiceModeOpen } from "../../../island/voiceAssistantStore";
import { readLocalApi } from "../../../localApi";
import { useDesktopUpdateState } from "../../../state/desktopUpdate";
import { usePrimaryEnvironment, usePrimaryEnvironmentId } from "../../../state/environments";
import { BotAvatar } from "../../bots/BotAvatarRenderer";
import { BOT_ACTIVITY_LABELS } from "../../bots/botActivity";
import { refreshBotsSnapshot, retainBotsSync, useBotsState } from "../../bots/botsStore";
import {
  bumpMatterBots,
  matterBotErrorMessage,
  matterBotsApi,
} from "../../bots/matter/matterBotsApi";
import { readPreparedConnection } from "../../../state/session";
import { toastManager } from "../../ui/toast";
import {
  matterBotLink,
  type NativeCrewBot,
  useMatterBotRoster,
} from "../../bots/matter/matterBotHosts";
import { matterBotIdentityFace } from "../../bots/matter/MatterBotIdentityAvatar";
import { useBotInbox } from "../../bots/matter/inbox/botInbox";
import { useBotDayHosts } from "../../bots/matter/useBotDayHosts";
import { useBotPins } from "../../bots/matter/useBotPins";
import { openMatterNewRoom } from "../../bots/matter/MatterBotRoomSettings";
import { ClaudeAI } from "../../Icons";
import { ProviderInstanceIcon, providerTextColor } from "../../chat/ProviderInstanceIcon";
import {
  getDesktopUpdateDownloadedVersion,
  resolveDesktopUpdateButtonAction,
} from "../../desktopUpdate.logic";
import { T3Wordmark } from "../../T3Wordmark";
import { renderClosingPositioner } from "../../ui/closing-positioner";
import { Dialog, DialogHeader, DialogPopup, DialogTitle } from "../../ui/dialog";
import { SidebarUpdatePill } from "../SidebarUpdatePill";
import { useUpdateEverythingRun } from "../updateEverythingRun";
import { useUpdateEverything } from "../useUpdateEverything";
import { crewRows, hostDotTone, shortHostLabel } from "./matterBots.logic";
import {
  crewServiceHasActivity,
  isCrewIdleServiceShown,
  resolveCrewServiceDisplay,
  withCrewIdleServiceVisibility,
  type MatterCrewIdleService,
} from "./matterCrewServices.logic";
import { compactAge } from "./matterFinalSidebar.logic";
import { MatterAsideCrew, useAsideCrewSummary } from "./MatterAsideCrew";
import { MatterCloudCrew, useClaudeCloudCrewSummary } from "./MatterCloudCrew";
import { MatterCrewArchivedRooms, MatterCrewRooms, MatterCrewRoomsMenu } from "./MatterCrewRooms";
import {
  useMatterCrewIdleServices,
  useMatterInboxProjectFilter,
  useMatterTimelineSubagents,
} from "./matterSidebarStore";
import { PinGlyph, StarGlyph } from "./MatterTimelineIcons";

/** A thread's provider as its own colored brand mark. */
export function MatterProviderMark({ driver }: { driver: ProviderDriverKind | null }) {
  if (driver === null) {
    return (
      <span
        aria-hidden
        className="size-[7px] rounded-full ring-1 ring-inset ring-current opacity-60"
      />
    );
  }
  const color = providerTextColor(driver);
  return (
    <span aria-hidden className={color.className} style={color.style}>
      <ProviderInstanceIcon driverKind={driver} displayName={driver} iconClassName="size-3.5" />
    </span>
  );
}

/** The frosted popup both rail menus use, styled by matter/sidebar.css. */
export function MatterMenuPopup({
  children,
  align = "start",
  side = "bottom",
  anchor,
  sideOffset = 4,
}: {
  children: ReactNode;
  align?: "start" | "center" | "end";
  side?: "top" | "bottom";
  anchor?: MenuPrimitive.Positioner.Props["anchor"];
  sideOffset?: number;
}) {
  return (
    <MenuPrimitive.Portal>
      <MenuPrimitive.Positioner
        align={align}
        side={side}
        anchor={anchor}
        sideOffset={sideOffset}
        className="z-[130]"
        render={renderClosingPositioner}
      >
        <MenuPrimitive.Popup className="mk-menu origin-(--transform-origin) outline-none [-webkit-app-region:no-drag]">
          {children}
        </MenuPrimitive.Popup>
      </MenuPrimitive.Positioner>
    </MenuPrimitive.Portal>
  );
}

export function MatterMenuItem({
  icon,
  label,
  hint,
  onClick,
}: {
  icon?: ReactNode;
  label: string;
  hint?: ReactNode;
  onClick: () => void;
}) {
  return (
    <MenuPrimitive.Item className="mk-menu-item" onClick={onClick}>
      {icon}
      <span className="mk-menu-text">{label}</span>
      {hint}
    </MenuPrimitive.Item>
  );
}

export function MatterMenuRadioItem({
  value,
  label,
  hint,
}: {
  value: string;
  label: ReactNode;
  hint?: ReactNode;
}) {
  return (
    <MenuPrimitive.RadioItem className="mk-menu-item" value={value} closeOnClick>
      <span className="inline-flex size-3.5 items-center justify-center">
        <MenuPrimitive.RadioItemIndicator>
          <CheckIcon aria-hidden className="mk-menu-check" />
        </MenuPrimitive.RadioItemIndicator>
      </span>
      <span className="mk-menu-text">{label}</span>
      {hint}
    </MenuPrimitive.RadioItem>
  );
}

function useHostStatus() {
  const gt = useGT();
  const environment = usePrimaryEnvironment();
  const updateStatus = useDesktopUpdateState()?.status;
  const fullLabel = environment?.serverConfig?.environment.label ?? gt`This Mac`;
  const tone = hostDotTone(environment?.connection.phase, updateStatus);
  const status =
    tone === "error"
      ? { color: "var(--destructive)", label: gt`Disconnected` }
      : tone === "connecting"
        ? { color: "var(--mfs-warning)", label: gt`Connecting` }
        : tone === "update"
          ? { color: "var(--info)", label: gt`Update available` }
          : { color: "var(--mfs-success)", label: gt`Connected` };
  return { fullLabel, label: shortHostLabel(fullLabel), tone, status };
}

/** The "Matter ⌄" brand menu: Settings, Usage, Voice Mode, the subagents toggle, and the host's state. */
export function MatterBrandMenu({
  onNavigate,
  caret,
}: {
  onNavigate: () => void;
  caret?: ReactNode;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const [showSubagents, setShowSubagents] = useMatterTimelineSubagents();
  const voiceEnabled = useIsAddonEnabled("voice-assistant");
  const host = useHostStatus();
  const go = (to: () => void) => {
    onNavigate();
    to();
  };
  return (
    <MenuPrimitive.Root>
      <MenuPrimitive.Trigger className="mfs-wn" aria-label={gt`Matter menu`}>
        <T3Wordmark aria-hidden className="mfs-logo" />
        <span>{"Matter"}</span>
        {caret ?? <ChevronDownIcon aria-hidden className="mfs-caret" />}
      </MenuPrimitive.Trigger>
      <MatterMenuPopup>
        <MatterMenuItem
          icon={<SettingsIcon aria-hidden />}
          label={gt`Settings`}
          onClick={() => go(() => void navigate({ to: "/settings" }))}
        />
        <MatterMenuItem
          icon={<ChartNoAxesColumnIcon aria-hidden />}
          label={gt`Usage`}
          onClick={() => go(() => void navigate({ to: "/usage" }))}
        />
        {voiceEnabled ? (
          <MatterMenuItem
            icon={<RadioIcon aria-hidden />}
            label={gt`Voice Mode`}
            onClick={() => go(() => setVoiceModeOpen(true))}
          />
        ) : null}
        <div className="mk-menu-sep" />
        <MenuPrimitive.CheckboxItem
          className="mk-menu-item"
          checked={showSubagents}
          onCheckedChange={(checked: boolean) => setShowSubagents(checked)}
        >
          <span className="inline-flex size-3.5 items-center justify-center">
            <MenuPrimitive.CheckboxItemIndicator>
              <CheckIcon aria-hidden className="mk-menu-check" />
            </MenuPrimitive.CheckboxItemIndicator>
          </span>
          <span className="mk-menu-text">{gt`Show active subagents`}</span>
        </MenuPrimitive.CheckboxItem>
        <div className="mk-menu-sep" />
        <div className="mfs-menu-host" data-matter-host-status={host.tone ?? "ok"}>
          <span className="mfs-dot" style={{ background: host.status.color }} />
          <span className="min-w-0 truncate">
            {host.fullLabel} · {host.status.label}
          </span>
        </div>
      </MatterMenuPopup>
    </MenuPrimitive.Root>
  );
}

/** Connected Bots, holding their event stream open while any Bots add-on is on. */
export function useCrewBots() {
  const providers = useEnabledBotProviderAddons();
  const enabled = providers.length > 0;
  const config = useMatterApiConfig();
  const state = useBotsState();
  const native = useMatterBotRoster(state);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- holds the Bots event stream open while the rail shows Bots
  useEffect(() => {
    if (!enabled || config === null) return;
    return retainBotsSync(config);
  }, [enabled, config]);
  const bots: (BotIdentity | NativeCrewBot)[] = [
    ...native.bots,
    ...state.providers.flatMap((provider) =>
      provider.providerId !== "matter" &&
      providers.includes(provider.addonId) &&
      provider.status.kind === "connected"
        ? (state.botsByProvider[provider.providerId] ?? [])
        : [],
    ),
  ];
  const primaryId = usePrimaryEnvironmentId();
  const { pins, setPinned } = useBotPins();
  const inbox = useBotInbox(Date.parse(`${useNowMinute()}:00Z`));
  // An item waiting in the inbox marks its bot; one the user snoozed quiets it, as in the inbox.
  const inboxNeeds = (bot: BotIdentity | NativeCrewBot) => {
    if (!("environmentId" in bot)) return undefined;
    const key = botPinKey(bot.environmentId, bot.remoteBotId);
    return inbox.needsBots.has(key) ? true : inbox.snoozedBots.has(key) ? false : undefined;
  };
  return {
    ...crewRows(bots, state.pending, primaryId, pins, inboxNeeds),
    native,
    setPinned,
    inboxCount: inbox.count,
  };
}

function botActivityAt(bot: BotIdentity): string | null {
  const value = bot.metadata["lastActivityAt"];
  return typeof value === "string" ? value : null;
}

function botTileTone(bot: BotIdentity): string | undefined {
  if (bot.providerId !== "matter") return undefined;
  const face = matterBotIdentityFace(bot);
  return face.avatar.kind === "mascot" ? matterBotAvatarColorHex(face.avatar.color) : undefined;
}

type CrewBotAction =
  | "pin"
  | "unpin"
  | "primary"
  | "unprimary"
  | "chat"
  | NonNullable<Parameters<typeof matterBotLink>[1]>;

function CrewBotRow({
  row,
  writable,
  setPinned,
  nowMs,
}: {
  row: ReturnType<typeof useCrewBots>["rows"][number];
  writable: ReadonlySet<string>;
  setPinned: (key: string, pinned: boolean) => void;
  nowMs: number;
}) {
  const { bot, displayName, paused, needsYou, pinned, key, primary, sharesName } = row;
  const navigate = useNavigate();
  const gt = useGT();
  const m = useMessages();
  const primaryId = usePrimaryEnvironmentId();
  const native = bot.providerId === "matter" && "environmentId" in bot ? bot : null;
  const href = `/bots/${encodeURIComponent(bot.providerId)}/${encodeURIComponent(bot.remoteBotId)}`;
  const active = useLocation({
    select: ({ pathname, search }) =>
      pathname === href &&
      (!native ||
        (search.environmentId === undefined ? primaryId : search.environmentId) ===
          native.environmentId),
  });
  // The computer is named only to tell this bot from a same-named one elsewhere.
  const hostLabel = sharesName ? native?.hostLabel : undefined;
  const hostId = native?.environmentId.slice(0, 8);
  const suffix = hostId && hostLabel?.endsWith(" · " + hostId) ? " · " + hostId : "";
  const unread = bot.unreadCount > 0;
  const age = compactAge(botActivityAt(bot), nowMs);
  const site = typeof bot.metadata["signInSite"] === "string" ? bot.metadata["signInSite"] : null;
  const canEdit = native !== null && !native.disconnected && writable.has(native.environmentId);
  // The public roster only confirms browser access when a sign-in is pending.
  const computer = canEdit && bot.status !== "offline" && !!site;
  // A snoozed sign-in quiets the row like any snoozed inbox item; the menu still offers the computer.
  const shownSite = needsYou ? site : null;
  const select = useStableCallback((action: CrewBotAction) => {
    if (action === "pin" || action === "unpin") return setPinned(key, action === "pin");
    if (!native || native.disconnected) return;
    if (action === "primary" || action === "unprimary") {
      const prepared = readPreparedConnection(native.environmentId);
      if (!prepared || !canEdit) return;
      const config = matterApiConfigFor(prepared);
      return void matterBotsApi
        .setPrimary(config, action === "primary" ? native.remoteBotId : null)
        .then(() => {
          bumpMatterBots();
          if (native.environmentId === primaryId) refreshBotsSnapshot(config);
        })
        .catch((error: unknown) =>
          toastManager.add({
            type: "error",
            title: gt`Could not save ${{ name: bot.name }}`,
            description: matterBotErrorMessage(error),
          }),
        );
    }
    if (action !== "overview" && action !== "chat" && !canEdit) return;
    if (action === "computer" && !computer) return;
    void navigate(matterBotLink(native, action === "chat" ? undefined : action));
  });
  const showMenu = async (event: MouseEvent) => {
    const api = readLocalApi();
    if (!api) return;
    event.preventDefault();
    event.stopPropagation();
    const target = event.currentTarget;
    const items: ContextMenuItem<CrewBotAction>[] = [
      pinned
        ? { id: "unpin", label: gt`Unpin bot`, icon: "pin-off" }
        : { id: "pin", label: gt`Pin bot`, icon: "pin" },
    ];
    if (native && !native.disconnected) {
      items.push(
        { id: "chat", label: gt`Open chat`, icon: "message-square", separatorBefore: true },
        { id: "overview", label: gt`Overview`, icon: "list-tree" },
      );
      if (canEdit)
        items.push(
          primary
            ? { id: "unprimary", label: gt`Remove as primary bot`, icon: "star-off" }
            : { id: "primary", label: gt`Make primary bot`, icon: "star" },
        );
      if (canEdit) {
        if (computer) items.push({ id: "computer", label: gt`Computer`, icon: "monitor-up" });
        items.push(
          { id: "memory", label: gt`Memory`, icon: "folder" },
          { id: "routines", label: gt`Routines`, icon: "clock" },
          { id: "settings", label: gt`Bot settings`, icon: "settings", separatorBefore: true },
        );
      }
    }
    const action = await api.contextMenu.show(
      items,
      { x: event.clientX, y: event.clientY },
      contextMenuSourceOf(event),
    );
    if (action && target.isConnected) select(action);
  };
  const need = shownSite ? gt`Sign in needed on ${{ site: shownSite }}` : gt`Needs you`;
  const activity = native?.disconnected
    ? gt`Disconnected`
    : needsYou
      ? need
      : paused
        ? gt({ context: "bot state" })`Paused`
        : m(BOT_ACTIVITY_LABELS[bot.status]);
  const status = native?.disconnected ? (
    <span className="mfs-a mfs-st">
      <UnplugIcon aria-hidden size={13} absoluteStrokeWidth strokeWidth={1.5} />
      {activity}
    </span>
  ) : shownSite ? (
    <span className="mfs-need">{need}</span>
  ) : needsYou ? (
    // The Needs you row above says the word; the bot's row marks itself like a waiting chat.
    <span className="mfs-st" data-tone="needs">
      <span aria-hidden className="mfs-dot" style={{ background: "var(--mfs-warning)" }} />
      {age}
    </span>
  ) : paused ? (
    <span className="mfs-a">{activity}</span>
  ) : bot.status === "working" ? (
    <span className="mfs-st" data-tone="running" data-bot-working="">
      <span aria-hidden className="mfs-dot bg-success" />
      {age || m(BOT_ACTIVITY_LABELS.working)}
    </span>
  ) : unread ? (
    <span className="mfs-a">{gt`${{ count: bot.unreadCount }} new`}</span>
  ) : (
    <span className="mfs-a">
      {age || (bot.status === "idle" ? null : m(BOT_ACTIVITY_LABELS[bot.status]))}
    </span>
  );
  const tileTone = botTileTone(bot);
  const mutedTile = paused || native?.disconnected === true;
  return (
    <li>
      <Link
        {...(native
          ? matterBotLink(native, computer ? "computer" : undefined)
          : linkOptions({
              to: "/bots/$providerId/$botId",
              params: { providerId: bot.providerId, botId: bot.remoteBotId },
            }))}
        aria-current={active ? "page" : undefined}
        aria-label={[
          displayName,
          hostLabel,
          activity,
          primary ? gt`Primary bot` : null,
          pinned ? gt`Pinned` : null,
        ]
          .filter(Boolean)
          .join(", ")}
        onContextMenu={(event) => void showMenu(event)}
        onKeyDown={openContextMenuFromKeyboard}
        data-unread={unread || needsYou ? "" : undefined}
        data-matter-bot-row=""
        data-multiline={shownSite || hostLabel ? "" : undefined}
        className="mfs-row"
      >
        <span
          className="mfs-av"
          data-matter-bot-tile=""
          data-muted={mutedTile ? "" : undefined}
          style={tileTone ? ({ "--mfs-bot-tone": tileTone } as CSSProperties) : undefined}
        >
          <BotAvatar bot={bot} size={20} activity={bot.status} still />
        </span>
        {shownSite || hostLabel ? (
          <span className="min-w-0 flex-1 py-1 leading-tight">
            <span className="block truncate">{displayName}</span>
            {hostLabel ? (
              <span className="mfs-a flex min-w-0">
                <span className="truncate">
                  {suffix ? hostLabel.slice(0, -suffix.length) : hostLabel}
                </span>
                {suffix ? <span className="shrink-0 whitespace-pre">{suffix}</span> : null}
              </span>
            ) : null}
            {shownSite ? <span className="mfs-need block truncate">{need}</span> : null}
          </span>
        ) : (
          <span className="mfs-t">{displayName}</span>
        )}
        {primary ? (
          <StarGlyph className="mts-pin" />
        ) : pinned ? (
          <PinGlyph className="mts-pin" />
        ) : null}
        {shownSite ? null : status}
      </Link>
    </li>
  );
}

const MatterBotDayBrief = lazy(() => import("../../bots/matter/MatterBotDayBrief"));

type CrewHosts = ReturnType<typeof useCrewBots>["native"]["roomHosts"];

function CrewTodayDialog({
  hosts,
  roster,
  nowMs,
  open,
  setOpen,
}: {
  hosts: ReturnType<typeof useBotDayHosts>;
  roster: CrewHosts;
  nowMs: number;
  open: boolean;
  setOpen: (open: boolean) => void;
}) {
  const gt = useGT();
  return (
    <Dialog open={open && hosts.length > 0} onOpenChange={setOpen}>
      {open && hosts.length > 0 ? (
        <DialogPopup>
          <Suspense
            fallback={
              <DialogHeader>
                <DialogTitle>{gt`Loading…`}</DialogTitle>
              </DialogHeader>
            }
          >
            <MatterBotDayBrief
              hosts={hosts}
              roster={roster}
              nowMs={nowMs}
              close={() => setOpen(false)}
            />
          </Suspense>
        </DialogPopup>
      ) : null}
    </Dialog>
  );
}

/** Crew's header: + starts a bot, a room or a session; … holds the pages Crew no longer lists. */
function CrewHeaderMenus({
  crew,
  cloud,
  aside,
  showIdleCloud,
  showIdleAside,
  onToggleIdleService,
  today,
  nowMs,
}: {
  crew: ReturnType<typeof useCrewBots>;
  cloud: boolean;
  aside: boolean;
  showIdleCloud: boolean;
  showIdleAside: boolean;
  onToggleIdleService: (service: MatterCrewIdleService, visible: boolean) => void;
  today: boolean;
  nowMs: number;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const { roomHosts, openNewBot } = crew.native;
  const roomHost = roomHosts.find((host) => host.writable && host.bots.length >= 2);
  const dayHosts = useBotDayHosts(roomHosts, nowMs);
  const [todayOpen, setTodayOpen] = useState(false);
  const [archivedHost, setArchivedHost] = useState<CrewHosts[number] | null>(null);
  const bots = roomHosts.length > 0;
  const addsBots = openNewBot !== undefined || roomHost !== undefined;
  return (
    <span className="mfs-crew-acts">
      {addsBots || cloud || aside ? (
        <MenuPrimitive.Root>
          <MenuPrimitive.Trigger className="mfs-crew-act" aria-label={gt`New in Crew`}>
            <PlusIcon aria-hidden />
          </MenuPrimitive.Trigger>
          <MatterMenuPopup align="end">
            {openNewBot ? (
              <MatterMenuItem
                icon={<BotIcon aria-hidden />}
                label={gt`New bot`}
                onClick={openNewBot}
              />
            ) : null}
            {roomHost ? (
              <MatterMenuItem
                icon={<UsersIcon aria-hidden />}
                label={gt`New room`}
                onClick={() => openMatterNewRoom(roomHost.environmentId)}
              />
            ) : null}
            {addsBots && (cloud || aside) ? <div className="mk-menu-sep" /> : null}
            {cloud ? (
              <MatterMenuItem
                icon={<ClaudeAI aria-hidden className="fill-current" />}
                label={gt`New cloud session`}
                onClick={() => openClaudeCloudDialog({ mode: "launch" })}
              />
            ) : null}
            {aside ? (
              <MatterMenuItem
                icon={<GlobeIcon aria-hidden />}
                label={gt`New Aside chat`}
                onClick={() => void navigate({ to: "/aside/new" })}
              />
            ) : null}
          </MatterMenuPopup>
        </MenuPrimitive.Root>
      ) : null}
      {bots || cloud || aside ? (
        <MenuPrimitive.Root>
          <MenuPrimitive.Trigger className="mfs-crew-act" aria-label={gt`More Crew pages`}>
            <EllipsisIcon aria-hidden />
          </MenuPrimitive.Trigger>
          <MatterMenuPopup align="end">
            {bots ? (
              <>
                {today && dayHosts.length > 0 ? (
                  <MatterMenuItem
                    icon={<CalendarDaysIcon aria-hidden />}
                    label={gt`Today`}
                    onClick={() => setTodayOpen(true)}
                  />
                ) : null}
                <MatterMenuItem
                  icon={<InboxIcon aria-hidden />}
                  label={gt`Bot inbox`}
                  hint={
                    crew.inboxCount > 0 ? (
                      <span className="mk-menu-hint">{crew.inboxCount}</span>
                    ) : undefined
                  }
                  onClick={() => void navigate({ to: "/bots/inbox" })}
                />
                <MatterMenuItem
                  icon={<ActivityIcon aria-hidden />}
                  label={gt`Fleet health`}
                  onClick={() => void navigate({ to: "/bots/matter/health" })}
                />
                <div className="mk-menu-sep" />
                <MatterCrewRoomsMenu hosts={roomHosts} onArchived={setArchivedHost} />
              </>
            ) : null}
            {bots && (cloud || aside) ? <div className="mk-menu-sep" /> : null}
            {cloud ? (
              <MatterMenuItem
                icon={<ClaudeAI aria-hidden className="fill-current" />}
                label={gt`Claude Cloud`}
                onClick={() => void navigate({ to: "/cloud" })}
              />
            ) : null}
            {aside ? (
              <MatterMenuItem
                icon={<GlobeIcon aria-hidden />}
                label={gt`Aside`}
                onClick={() => void navigate({ to: "/aside" })}
              />
            ) : null}
            {cloud || aside ? <div className="mk-menu-sep" /> : null}
            {cloud ? (
              <MenuPrimitive.CheckboxItem
                className="mk-menu-item"
                checked={showIdleCloud}
                onCheckedChange={(checked: boolean) => onToggleIdleService("cloud", checked)}
              >
                <span className="inline-flex size-3.5 items-center justify-center">
                  <MenuPrimitive.CheckboxItemIndicator>
                    <CheckIcon aria-hidden className="mk-menu-check" />
                  </MenuPrimitive.CheckboxItemIndicator>
                </span>
                <span className="mk-menu-text">{gt`Show Claude Cloud when idle`}</span>
              </MenuPrimitive.CheckboxItem>
            ) : null}
            {aside ? (
              <MenuPrimitive.CheckboxItem
                className="mk-menu-item"
                checked={showIdleAside}
                onCheckedChange={(checked: boolean) => onToggleIdleService("aside", checked)}
              >
                <span className="inline-flex size-3.5 items-center justify-center">
                  <MenuPrimitive.CheckboxItemIndicator>
                    <CheckIcon aria-hidden className="mk-menu-check" />
                  </MenuPrimitive.CheckboxItemIndicator>
                </span>
                <span className="mk-menu-text">{gt`Show Aside when idle`}</span>
              </MenuPrimitive.CheckboxItem>
            ) : null}
          </MatterMenuPopup>
        </MenuPrimitive.Root>
      ) : null}
      <CrewTodayDialog
        hosts={dayHosts}
        roster={roomHosts}
        nowMs={nowMs}
        open={todayOpen}
        setOpen={setTodayOpen}
      />
      {archivedHost ? (
        <MatterCrewArchivedRooms host={archivedHost} close={() => setArchivedHost(null)} />
      ) : null}
    </span>
  );
}

type CrewServiceMenuAction = "open" | "new" | "toggle-idle";

/** Quiet restore pills for idle Claude Cloud and Aside sections. */
function CrewMinimizedStrip({
  cloud,
  aside,
  onRestore,
  onContextMenu,
}: {
  cloud: boolean;
  aside: boolean;
  onRestore: (service: MatterCrewIdleService) => void;
  onContextMenu: (service: MatterCrewIdleService, event: MouseEvent) => void;
}) {
  const gt = useGT();
  if (!cloud && !aside) return null;
  return (
    <div
      className="mfs-crew-minimized"
      role="group"
      aria-label={gt`Hidden when idle`}
      data-matter-crew-minimized=""
    >
      {cloud ? (
        <button
          type="button"
          className="mfs-crew-chip"
          data-matter-crew-restore="cloud"
          aria-label={gt`Show Claude Cloud`}
          onClick={() => onRestore("cloud")}
          onContextMenu={(event) => onContextMenu("cloud", event)}
          onKeyDown={openContextMenuFromKeyboard}
        >
          <span className="mfs-crew-chip-mark" data-cloud="" aria-hidden>
            <ClaudeAI aria-hidden />
          </span>
          <span className="truncate">{gt`Claude Cloud`}</span>
        </button>
      ) : null}
      {aside ? (
        <button
          type="button"
          className="mfs-crew-chip"
          data-matter-crew-restore="aside"
          aria-label={gt`Show Aside`}
          onClick={() => onRestore("aside")}
          onContextMenu={(event) => onContextMenu("aside", event)}
          onKeyDown={openContextMenuFromKeyboard}
        >
          <span className="mfs-crew-chip-mark" data-aside="" aria-hidden>
            <GlobeIcon aria-hidden />
          </span>
          <span className="truncate">{gt`Aside`}</span>
        </button>
      ) : null}
    </div>
  );
}

/** The inbox's one row: only while something waits on the user. */
function CrewInboxRow({ count }: { count: number }) {
  const gt = useGT();
  const active = useLocation({ select: ({ pathname }) => pathname === "/bots/inbox" });
  return (
    <li>
      <Link
        to="/bots/inbox"
        className="mfs-row"
        aria-current={active ? "page" : undefined}
        aria-label={gt`Needs you: ${{ count }} in the bot inbox`}
        data-unread=""
      >
        <span className="mfs-av">
          <InboxIcon aria-hidden className="size-3.5" />
        </span>
        <span className="mfs-t">{gt`Needs you`}</span>
        <span className="mfs-need">{count}</span>
      </Link>
    </li>
  );
}

/** Crew: Bots, Claude Cloud and Aside as standing teammates. Absent while no such add-on is on. */
export function MatterCrew({
  crew,
  needsOnly,
  nowMs,
}: {
  crew: ReturnType<typeof useCrewBots>;
  needsOnly: boolean;
  nowMs: number;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const cloudEnabled = useIsAddonEnabled("claude-cloud");
  const asideEnabled = useIsAddonEnabled("aside");
  const cloud = useClaudeCloudCrewSummary(cloudEnabled);
  const aside = useAsideCrewSummary(asideEnabled);
  const [idleServices, setIdleServices] = useMatterCrewIdleServices();
  const { roomHosts, openNewBot } = crew.native;
  const [projectFilter] = useMatterInboxProjectFilter();
  const bots = roomHosts.length > 0;
  const visible = needsOnly ? crew.rows.filter((row) => row.needsYou) : crew.rows;
  const showIdleCloud = isCrewIdleServiceShown(idleServices, "cloud");
  const showIdleAside = isCrewIdleServiceShown(idleServices, "aside");
  const cloudDisplay =
    cloud === null
      ? "hidden"
      : resolveCrewServiceDisplay({
          enabled: cloudEnabled,
          needsOnly,
          showWhenIdle: showIdleCloud,
          presence: cloud.presence,
        });
  const asideDisplay =
    aside === null
      ? "hidden"
      : resolveCrewServiceDisplay({
          enabled: asideEnabled,
          needsOnly,
          showWhenIdle: showIdleAside,
          presence: aside.presence,
        });
  const setIdleService = (service: MatterCrewIdleService, next: boolean) => {
    setIdleServices((current) => withCrewIdleServiceVisibility(current, service, next));
  };
  const showServiceMenu = async (service: MatterCrewIdleService, event: MouseEvent) => {
    const api = readLocalApi();
    if (!api) return;
    event.preventDefault();
    event.stopPropagation();
    const target = event.currentTarget;
    const shownWhenIdle = service === "cloud" ? showIdleCloud : showIdleAside;
    const items: ContextMenuItem<CrewServiceMenuAction>[] = [
      {
        id: "open",
        label: service === "cloud" ? gt`Open Claude Cloud` : gt`Open Aside`,
      },
      {
        id: "new",
        label: service === "cloud" ? gt`New cloud session` : gt`New Aside chat`,
        icon: "plus",
      },
      {
        id: "toggle-idle",
        label:
          service === "cloud"
            ? shownWhenIdle
              ? gt`Hide Claude Cloud when idle`
              : gt`Show Claude Cloud when idle`
            : shownWhenIdle
              ? gt`Hide Aside when idle`
              : gt`Show Aside when idle`,
        icon: shownWhenIdle ? "eye-off" : "eye",
        separatorBefore: true,
      },
    ];
    const action = await api.contextMenu.show(
      items,
      { x: event.clientX, y: event.clientY },
      contextMenuSourceOf(event),
    );
    if (!action || !target.isConnected) return;
    if (action === "open") {
      void navigate({ to: service === "cloud" ? "/cloud" : "/aside" });
    } else if (action === "new") {
      if (service === "cloud") openClaudeCloudDialog({ mode: "launch" });
      else void navigate({ to: "/aside/new" });
    } else {
      setIdleService(service, !shownWhenIdle);
    }
  };
  const hasExpandedService = cloudDisplay === "expanded" || asideDisplay === "expanded";
  const hasMinimizedService = cloudDisplay === "minimized" || asideDisplay === "minimized";
  const hasListRows =
    crew.inboxCount > 0 || visible.length > 0 || (!needsOnly && bots) || hasExpandedService;
  if (!hasListRows && (needsOnly || (!hasMinimizedService && !openNewBot))) return null;
  const cloudIdle = cloud !== null && !crewServiceHasActivity(cloud.presence);
  const asideIdle = aside !== null && !crewServiceHasActivity(aside.presence);
  return (
    <section className="mfs-crew" aria-label={gt`Crew`}>
      <div className="mfs-crew-head">
        <h3 className="mfs-lab">{gt`Crew`}</h3>
        {needsOnly ? null : (
          <CrewHeaderMenus
            crew={crew}
            cloud={cloudEnabled}
            aside={asideEnabled}
            showIdleCloud={showIdleCloud}
            showIdleAside={showIdleAside}
            onToggleIdleService={setIdleService}
            today={projectFilter === null}
            nowMs={nowMs}
          />
        )}
      </div>
      {hasListRows ? (
        <ul>
          {crew.inboxCount > 0 ? <CrewInboxRow count={crew.inboxCount} /> : null}
          {visible.map((row) => (
            <CrewBotRow
              key={row.key}
              row={row}
              writable={crew.native.writable}
              setPinned={crew.setPinned}
              nowMs={nowMs}
            />
          ))}
          {!needsOnly && bots ? <MatterCrewRooms hosts={roomHosts} nowMs={nowMs} /> : null}
          {cloud !== null && cloudDisplay === "expanded" ? (
            <MatterCloudCrew
              summary={cloud}
              nowMs={nowMs}
              onMinimize={cloudIdle ? () => setIdleService("cloud", false) : undefined}
              onContextMenu={(event) => void showServiceMenu("cloud", event)}
              onKeyDown={openContextMenuFromKeyboard}
            />
          ) : null}
          {aside !== null && asideDisplay === "expanded" ? (
            <MatterAsideCrew
              summary={aside}
              nowMs={nowMs}
              onMinimize={asideIdle ? () => setIdleService("aside", false) : undefined}
              onContextMenu={(event) => void showServiceMenu("aside", event)}
              onKeyDown={openContextMenuFromKeyboard}
            />
          ) : null}
        </ul>
      ) : null}
      {!needsOnly ? (
        <CrewMinimizedStrip
          cloud={cloudDisplay === "minimized"}
          aside={asideDisplay === "minimized"}
          onRestore={(service) => setIdleService(service, true)}
          onContextMenu={(service, event) => void showServiceMenu(service, event)}
        />
      ) : null}
    </section>
  );
}

/** Upstream's pill doubles as an always-on "Check for updates" button; the rail shows it only while an update applies. */
export function MatterUpdateNotice() {
  const state = useDesktopUpdateState();
  const action = state ? resolveDesktopUpdateButtonAction(state) : "none";
  const everything = useUpdateEverything(
    state && action !== "none" ? getDesktopUpdateDownloadedVersion(state) : null,
  );
  const run = useUpdateEverythingRun();
  const applies =
    run !== null || everything.hasUpdates || action !== "none" || state?.status === "downloading";
  return applies ? <SidebarUpdatePill /> : null;
}
