/* oxlint-disable shadcn/no-unknown-classes -- the `mts-*`, `mfs-*` and `mk-*` classes come from the fork stylesheets matter/timeline-sidebar.css, matter/sidebar.css and matter/kit.css, which load outside Tailwind. */
import { Menu as MenuPrimitive } from "@base-ui/react/menu";
import { botPinKey } from "@t3tools/client-runtime/matter/bot-pins";
import type { BotIdentity, ProviderDriverKind } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import {
  ActivityIcon,
  BotIcon,
  CalendarDaysIcon,
  ChartNoAxesColumnIcon,
  CheckIcon,
  ChevronDownIcon,
  EllipsisIcon,
  InboxIcon,
  PlusIcon,
  RadioIcon,
  SettingsIcon,
  UsersIcon,
} from "lucide-react";
import { lazy, Suspense, useEffect, useId, useState, type ReactNode } from "react";

import { openClaudeCloudDialog } from "../../../addons/claudeCloudApi";
import { useMatterApiConfig } from "../../../addons/matterApi";
import { useEnabledBotProviderAddons, useIsAddonEnabled } from "../../../addons/useAddonRegistry";
import { useHiddenNavigationEntries } from "../../../hooks/useHiddenNavigationEntries";
import { useNowMinute } from "../../../hooks/useNowMinute";
import { useVoiceModeReady } from "../../../island/useVoiceModeReady";
import { setVoiceModeOpen } from "../../../island/voiceAssistantStore";
import { attachPresenceMotion, useMatterPresence } from "../../../lib/matterPresence";
import { useDesktopUpdateState } from "../../../state/desktopUpdate";
import { usePrimaryEnvironment, usePrimaryEnvironmentId } from "../../../state/environments";
import { retainBotsSync, useBotsState } from "../../bots/botsStore";
import { type NativeCrewBot, useMatterBotRoster } from "../../bots/matter/matterBotHosts";
import { useBotInbox } from "../../bots/matter/inbox/botInbox";
import { useBotDayHosts } from "../../bots/matter/useBotDayHosts";
import { useBotPins } from "../../bots/matter/useBotPins";
import { preloadMatterNewBot } from "../../bots/matter/matterNewBotStore";
import { openMatterNewRoom } from "../../bots/matter/matterNewRoomStore";
import { ClaudeAI } from "../../Icons";
import { ProviderInstanceIcon, providerTextColor } from "../../chat/ProviderInstanceIcon";
import {
  getDesktopUpdateDownloadedVersion,
  resolveDesktopUpdateButtonAction,
} from "../../desktopUpdate.logic";
import { T3Wordmark } from "../../T3Wordmark";
import { MatterLiveText } from "../../matter/MatterLiveText";
import { renderClosingPositioner } from "../../ui/closing-positioner";
import { Dialog, DialogHeader, DialogPopup, DialogTitle } from "../../ui/dialog";
import { SidebarUpdatePill } from "../SidebarUpdatePill";
import { useUpdateEverythingRun } from "../updateEverythingRun";
import { useUpdateEverything } from "../useUpdateEverything";
import { crewRows, hostDotTone, shortHostLabel } from "./matterBots.logic";
import {
  CrewBotRow,
  CrewInboxRow,
  crewSpansComputers,
  useBotDigests,
  type CrewRow,
} from "./MatterCrewBots";
import { MatterCrewArchivedRooms, MatterCrewRooms, MatterCrewRoomsMenu } from "./MatterCrewRooms";
import {
  attachSidebarRowMotion,
  endWithoutPresenceTransition,
  onPresenceTransitionEnd,
} from "./matterSidebarMotion";
import { useMatterInboxProjectFilter, useMatterTimelineSubagents } from "./matterSidebarStore";
import { ChevronDownGlyph, ChevronGlyph } from "./MatterTimelineIcons";
import { useTimelineFolds } from "./matterTimelineFolds";

/** Crew lists this many bots before "N more"; any that wait on the user are listed too. */
const CREW_BOT_LIMIT = 5;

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
  className,
  align = "start",
  side = "bottom",
  anchor,
  sideOffset = 4,
}: {
  children: ReactNode;
  className?: string;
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
        collisionPadding={8}
        className="z-[130]"
        render={renderClosingPositioner}
      >
        <MenuPrimitive.Popup
          className={
            className
              ? `mk-menu ${className} origin-(--transform-origin) outline-none [-webkit-app-region:no-drag]`
              : "mk-menu origin-(--transform-origin) outline-none [-webkit-app-region:no-drag]"
          }
        >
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
  const fullLabel = environment?.serverConfig?.environment.label ?? gt`This computer`;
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
  const voiceModeReady = useVoiceModeReady();
  const voiceEnabled = useIsAddonEnabled("voice-assistant") && voiceModeReady;
  const host = useHostStatus();
  const [hiddenEntries] = useHiddenNavigationEntries();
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
        {!hiddenEntries.includes("usage") ? (
          <MatterMenuItem
            icon={<ChartNoAxesColumnIcon aria-hidden />}
            label={gt`Usage`}
            onClick={() => go(() => void navigate({ to: "/usage" }))}
          />
        ) : null}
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
            {host.fullLabel} ·{" "}
            <MatterLiveText text={host.status.label} live={host.tone === "connecting"} />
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
    loaded: state.loaded,
    native,
    setPinned,
    inboxCount: inbox.count,
    inboxKinds: inbox.kinds,
  };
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

/** The Bots header: + starts a bot, a room or a session; … holds the pages Crew no longer lists. */
function CrewHeaderMenus({
  crew,
  cloud,
  today,
  nowMs,
}: {
  crew: ReturnType<typeof useCrewBots>;
  cloud: boolean;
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
      {addsBots || cloud ? (
        <MenuPrimitive.Root onOpenChange={(open) => open && openNewBot && preloadMatterNewBot()}>
          <MenuPrimitive.Trigger className="mfs-crew-act" aria-label={gt`New bot or room`}>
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
            {addsBots && cloud ? <div className="mk-menu-sep" /> : null}
            {cloud ? (
              <MatterMenuItem
                icon={<ClaudeAI aria-hidden className="fill-current" />}
                label={gt`New cloud session`}
                onClick={() => openClaudeCloudDialog({ mode: "launch" })}
              />
            ) : null}
          </MatterMenuPopup>
        </MenuPrimitive.Root>
      ) : null}
      {bots || cloud ? (
        <MenuPrimitive.Root>
          <MenuPrimitive.Trigger className="mfs-crew-act" aria-label={gt`More bot pages`}>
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
            {bots && cloud ? <div className="mk-menu-sep" /> : null}
            {cloud ? (
              <MatterMenuItem
                icon={<ClaudeAI aria-hidden className="fill-current" />}
                label={gt`Claude Cloud`}
                onClick={() => void navigate({ to: "/cloud" })}
              />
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

function MatterCrewList({
  id,
  crew,
  listed,
  rest,
  multiHost,
  showAll,
  setShowAll,
  needsOnly,
  bots,
  nowMs,
}: {
  id: string;
  crew: ReturnType<typeof useCrewBots>;
  listed: readonly CrewRow[];
  rest: readonly CrewRow[];
  multiHost: boolean;
  showAll: boolean;
  setShowAll: (showAll: boolean) => void;
  needsOnly: boolean;
  bots: boolean;
  nowMs: number;
}) {
  const gt = useGT();
  const digestOf = useBotDigests();
  const inboxPresence = useMatterPresence(
    crew.inboxCount > 0 ? [{ count: crew.inboxCount, kinds: crew.inboxKinds }] : [],
    () => "inbox",
  );
  const listedPresence = useMatterPresence(listed, (row) => row.key);
  const morePresence = useMatterPresence(rest.length > 0 ? [rest.length] : [], () => "more");
  const restPresence = useMatterPresence(showAll ? rest : [], (row) => row.key);
  const showRooms = !needsOnly && bots;
  if (
    inboxPresence.entries.length === 0 &&
    listedPresence.entries.length === 0 &&
    morePresence.entries.length === 0 &&
    restPresence.entries.length === 0 &&
    !showRooms
  ) {
    return null;
  }
  return (
    <ul id={id}>
      {inboxPresence.entries.map((entry) => (
        <CrewInboxRow
          key={entry.key}
          count={entry.item.count}
          kinds={entry.item.kinds}
          presence={entry.phase}
          onPresenceEnd={(phase) =>
            phase === "exit" ? inboxPresence.exited(entry.key) : inboxPresence.entered(entry.key)
          }
        />
      ))}
      {listedPresence.entries.map((entry) => (
        <CrewBotRow
          key={entry.key}
          row={entry.item}
          writable={crew.native.writable}
          setPinned={crew.setPinned}
          digest={digestOf(entry.item)}
          nowMs={nowMs}
          multiHost={multiHost}
          presence={entry.phase}
          onPresenceEnd={(phase) =>
            phase === "exit" ? listedPresence.exited(entry.key) : listedPresence.entered(entry.key)
          }
        />
      ))}
      {morePresence.entries.map((entry) => {
        const leaving = entry.phase === "exit";
        return (
          <li
            key={entry.key}
            ref={(element) =>
              attachSidebarRowMotion(
                element,
                entry.phase,
                "mcb-row-open",
                "mcb-row-close",
                (phase) =>
                  phase === "exit"
                    ? morePresence.exited(entry.key)
                    : morePresence.entered(entry.key),
              )
            }
            className="mcb-item"
            data-presence={entry.phase === "steady" ? undefined : entry.phase}
            inert={leaving || undefined}
            onAnimationEnd={(event) => {
              if (event.target !== event.currentTarget || entry.phase === "steady") return;
              if (
                event.animationName !== (entry.phase === "enter" ? "mcb-row-open" : "mcb-row-close")
              ) {
                return;
              }
              if (entry.phase === "exit") morePresence.exited(entry.key);
              else morePresence.entered(entry.key);
            }}
          >
            <div className="mcb-clip">
              <button
                type="button"
                className="mlf-show-more mcb-more"
                aria-expanded={showAll}
                onClick={() => setShowAll(!showAll)}
              >
                <ChevronDownGlyph aria-hidden />
                <MatterLiveText
                  text={showAll ? gt`Show fewer` : gt`${{ count: entry.item }} more`}
                  hold={leaving}
                />
              </button>
            </div>
          </li>
        );
      })}
      {restPresence.entries.map((entry) => (
        <CrewBotRow
          key={`rest:${entry.key}`}
          row={entry.item}
          writable={crew.native.writable}
          setPinned={crew.setPinned}
          digest={digestOf(entry.item)}
          nowMs={nowMs}
          multiHost={multiHost}
          presence={entry.phase}
          onPresenceEnd={(phase) =>
            phase === "exit" ? restPresence.exited(entry.key) : restPresence.entered(entry.key)
          }
        />
      ))}
      {/* Rooms are not bots, so they sit apart from the rows the count counts. */}
      <li className="mcb-sep" aria-hidden />
      {showRooms ? <MatterCrewRooms hosts={crew.native.roomHosts} nowMs={nowMs} /> : null}
    </ul>
  );
}

function CrewSectionGate({
  shown,
  ready,
  label,
  children,
}: {
  shown: boolean;
  ready: boolean;
  label: string;
  children: ReactNode;
}) {
  const [live, setLive] = useState(ready);
  if (ready && !live) setLive(true);
  return (
    <CrewSectionPresence shown={shown} instant={!live} label={label}>
      {children}
    </CrewSectionPresence>
  );
}

function CrewSectionPresence({
  shown,
  instant = false,
  label,
  children,
}: {
  shown: boolean;
  instant?: boolean;
  label: string;
  children: ReactNode;
}) {
  // Keep instant across the commit where ready flips true so first-load arrivals settle without entering.
  const [wasInstant, setWasInstant] = useState(instant);
  const settle = instant || wasInstant;
  const presence = useMatterPresence(shown ? ["crew"] : [], (key) => key, { instant: settle });
  if (wasInstant !== instant) setWasInstant(instant);
  return (
    <>
      {presence.entries.map((entry) => (
        <section
          key={entry.key}
          ref={(element) =>
            attachPresenceMotion(
              element,
              !settle && (entry.phase === "enter" || entry.phase === "exit")
                ? entry.phase === "enter"
                  ? "open"
                  : "close"
                : null,
              entry.phase === "enter" ? "mlf-fold-open" : "mlf-fold-close",
              !settle && (entry.phase === "enter" || entry.phase === "exit")
                ? () =>
                    entry.phase === "exit"
                      ? presence.exited(entry.key)
                      : presence.entered(entry.key)
                : undefined,
            )
          }
          className="mfs-crew"
          aria-label={label}
          data-presence={entry.phase === "steady" || settle ? undefined : entry.phase}
          inert={entry.phase === "exit" || undefined}
          onAnimationEnd={(event) => {
            if (settle || event.target !== event.currentTarget || entry.phase === "steady") return;
            if (
              event.animationName !== (entry.phase === "enter" ? "mlf-fold-open" : "mlf-fold-close")
            ) {
              return;
            }
            if (entry.phase === "exit") presence.exited(entry.key);
            else presence.entered(entry.key);
          }}
        >
          <div className="mcb-sec">{children}</div>
        </section>
      ))}
    </>
  );
}

/** Crew: the Bots section (the inbox, bots, rooms). Absent while no such add-on is on. */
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
  const cloudEnabled = useIsAddonEnabled("claude-cloud");
  const { roomHosts, openNewBot } = crew.native;
  const [projectFilter] = useMatterInboxProjectFilter();
  const bots = roomHosts.length > 0;
  const visible = needsOnly ? crew.rows.filter((row) => row.needsYou) : crew.rows;
  const [folds, setFolds] = useTimelineFolds();
  const open = folds["crew:bots"] ?? true;
  const [showAll, setShowAll] = useState(false);
  const listId = useId();
  // Primary and pinned bots sort first (crewRows), so the first few are the ones kept at hand.
  // The rest open below "N more", so expanding never moves the button out from under the pointer.
  const kept = (row: CrewRow, index: number) => index < CREW_BOT_LIMIT || row.needsYou;
  const listed = visible.filter(kept);
  const rest = visible.filter((row, index) => !kept(row, index));
  const multiHost = crewSpansComputers(visible);
  const waiting = crew.inboxCount > 0 || visible.some((row) => row.needsYou);
  const needDotPresence = useMatterPresence(!open && waiting ? ["need"] : [], (key) => key);
  const ready = crew.loaded || visible.length > 0;
  const hasListRows = crew.inboxCount > 0 || visible.length > 0 || (!needsOnly && bots);
  const [fold, setFold] = useState<{
    readonly open: boolean;
    readonly needsOnly: boolean;
    readonly phase: "steady" | "opening" | "closing";
  }>(() => ({ open, needsOnly, phase: "steady" }));

  let currentFold = fold;
  if (needsOnly !== fold.needsOnly) {
    currentFold = { open, needsOnly, phase: "steady" };
    setFold(currentFold);
  } else if (open !== fold.open) {
    currentFold = {
      open,
      needsOnly,
      phase: ready && hasListRows ? (open ? "opening" : "closing") : "steady",
    };
    setFold(currentFold);
  }

  const finishFold = (phase: "opening" | "closing") =>
    setFold((previous) => (previous.phase === phase ? { ...previous, phase: "steady" } : previous));

  const foldPhase = currentFold.phase !== "steady" ? currentFold.phase : undefined;
  const foldAnimation = currentFold.phase === "closing" ? "mlf-fold-close" : "mlf-fold-open";
  const bodyOpen = open || currentFold.phase === "closing";

  const sectionShown = hasListRows || (!needsOnly && Boolean(openNewBot));
  return (
    <CrewSectionGate shown={sectionShown} ready={ready} label={gt`Bots`}>
      <div className="mfs-crew-head">
        <h3 className="mfs-lab">
          <button
            type="button"
            className="mcb-head-fold"
            aria-label={
              !open && waiting ? gt`Bots, something needs you` : `${gt`Bots`}, ${visible.length}`
            }
            aria-expanded={open}
            aria-controls={hasListRows ? listId : undefined}
            onClick={() => setFolds((current) => ({ ...current, "crew:bots": !open }))}
          >
            <span>{gt`Bots`}</span>
            {visible.length > 0 ? (
              <MatterLiveText className="mlf-count" text={String(visible.length)} />
            ) : null}
            {needDotPresence.entries.map((entry) => {
              const done = () =>
                entry.phase === "exit"
                  ? needDotPresence.exited(entry.key)
                  : needDotPresence.entered(entry.key);
              return (
                <span
                  key={entry.key}
                  ref={(element) => endWithoutPresenceTransition(element, entry.phase, done)}
                  className="mts-need mcb-pop"
                  data-presence={entry.phase === "steady" ? undefined : entry.phase}
                  onTransitionEnd={(event) => onPresenceTransitionEnd(event, entry.phase, done)}
                  onTransitionCancel={(event) => onPresenceTransitionEnd(event, entry.phase, done)}
                  aria-hidden
                />
              );
            })}
            <ChevronGlyph className="mts-cr" />
          </button>
        </h3>
        {needsOnly ? null : (
          <CrewHeaderMenus
            crew={crew}
            cloud={cloudEnabled}
            today={projectFilter === null}
            nowMs={nowMs}
          />
        )}
      </div>
      {ready && bodyOpen ? (
        <div
          ref={(element) =>
            attachPresenceMotion(
              element,
              foldPhase === "opening" ? "open" : foldPhase === "closing" ? "close" : null,
              foldAnimation,
              foldPhase !== undefined ? () => finishFold(foldPhase) : undefined,
            )
          }
          className="mlf-fold-body"
          data-fold={foldPhase}
          inert={foldPhase === "closing" || undefined}
          onAnimationEnd={(event) => {
            if (
              foldPhase !== undefined &&
              event.target === event.currentTarget &&
              event.animationName === foldAnimation
            ) {
              finishFold(foldPhase);
            }
          }}
        >
          <div className="mlf-fold-inner">
            <MatterCrewList
              key={needsOnly ? "needs" : "all"}
              id={listId}
              crew={crew}
              listed={listed}
              rest={rest}
              multiHost={multiHost}
              showAll={showAll}
              setShowAll={setShowAll}
              needsOnly={needsOnly}
              bots={bots}
              nowMs={nowMs}
            />
          </div>
        </div>
      ) : null}
    </CrewSectionGate>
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
