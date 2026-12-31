/* oxlint-disable shadcn/no-unknown-classes -- the `msb-*` classes come from the fork stylesheet matter/statusbar.css, which loads outside Tailwind. */
import { useAtomValue } from "@effect/atom-react";
import { CloudMachineIcon } from "../../EnvironmentMachineIcon";
import {
  scopedThreadKey,
  scopeProjectRef,
  scopeThreadRef,
} from "@t3tools/client-runtime/environment";
import {
  deriveLatestContextWindowSnapshot,
  latestProviderTurnTokenUsage,
  type ContextWindowSnapshot,
} from "@t3tools/client-runtime/state/context-window";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { PhoneCall } from "@t3tools/contracts/matterPhone";
import { usageLimitDisplayPercent } from "@t3tools/shared/usageLimits";
import { useLocation, useNavigate, useParams } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { GitBranchIcon, PhoneIcon, TriangleAlertIcon } from "lucide-react";
import { useEffect, useState, type ReactElement, type ReactNode } from "react";
import { createPortal } from "react-dom";

import { useMatterApiConfig } from "../../../addons/matterApi";
import {
  isPhoneCallOnLine,
  requestOpenPhoneCall,
  usePhoneCallSync,
  usePhoneCalls,
  usePhoneCallsLoad,
} from "../../../addons/phoneApi";
import { useIsAddonEnabled } from "../../../addons/useAddonRegistry";
import { useComposerDraftStore } from "../../../composerDraftStore";
import { useShownThreadRouteTarget } from "../../../hooks/useShownThreadRouteTarget";
import { buildThreadRouteParams } from "../../../threadRoutes";
import { useNowMinute } from "../../../hooks/useNowMinute";
import { useIsClaudeCloudThread } from "../../../lib/claudeCloudThread.matter";
import { useClientSettings } from "../../../hooks/useSettings";
import { selectActiveRightPanel, useRightPanelStore } from "../../../rightPanelStore";
import { useDesktopUpdateState } from "../../../state/desktopUpdate";
import {
  useProject,
  useQuietThreadProjection,
  useQuietThreadShell,
  useQuietThreadVisibleTurnItems,
} from "../../../state/entities";
import {
  useEnvironmentProviders,
  useEnvironment,
  usePrimaryEnvironmentId,
} from "../../../state/environments";
import { useLinkedEnvironments } from "../../../state/peerLinks";
import { environmentPresentations } from "../../../state/presentation";
import { useEnvironmentQuery } from "../../../state/query";
import { vcsEnvironment } from "../../../state/vcs";
import {
  attachPresenceMotion,
  useMatterPresence,
  type MatterPresencePhase,
} from "../../../lib/matterPresence";
import { onDemand, useLoadedAfterFirstScreen } from "../../../lib/matterOnDemand";
import { AgentElapsed } from "../../chat/AgentElapsed";
import { usePhoneCallStatusText } from "../../chat/MatterPhoneCallRow.matter";
import { MatterLiveText } from "../MatterLiveText";
import {
  HostPressureDetails,
  type HostPressureWarning,
  useHostPressureWarning,
} from "../../sidebar/SidebarHostPressureWarning";
import { MatterProviderMark, useMatterUpdateApplies } from "../../sidebar/matter/MatterRailParts";
import { SidebarUpdatePill } from "../../sidebar/SidebarUpdatePill";
import { useMatterUpdateWait } from "../../update/matterUpdate";
import { useSidebar } from "../../ui/sidebar";
import { MatterTip } from "../../sidebar/matter/MatterSidebarParts";
import { GearGlyph } from "../../sidebar/matter/MatterTimelineIcons";
import {
  MatterUsagePopover,
  useMatterUsageAmount,
  usageAccountsFor,
} from "../../sidebar/matter/MatterUsagePopover.matter";
import { pickUsageMeters } from "../../sidebar/matter/matterFinalSidebar.logic";
import { hostDotTone, shortHostLabel } from "../../sidebar/matter/matterBots.logic";
import { useMatterHiddenUsageMeters } from "../../sidebar/matter/matterSidebarStore";
import { Popover, PopoverPopup, PopoverTrigger } from "../../ui/popover";
import { useMatterStatusBarEnabled } from "./matterStatusBarStore";

/**
 * A thin row in the window frame under the page card, like an IDE's status bar. The card makes
 * room for it in matter/statusbar.css; every item reads live state and opens what it names.
 */
export function MatterStatusBar() {
  const gt = useGT();
  const enabled = useMatterStatusBarEnabled();
  if (!enabled) return null;
  return (
    <>
      <StatusBarLead />
      <footer
        ref={markStatusBarHost}
        className="msb"
        data-matter-statusbar=""
        aria-label={gt`Status bar`}
      >
        <StatusBarItems />
      </footer>
    </>
  );
}

// Marks the sidebar wrapper while the bar is mounted, for matter/statusbar.css. Selecting it with
// `:has(> .msb)` made the wrapper a :has() anchor, so a sidebar toggle or each frame of a panel
// slide restyled the whole page.
function markStatusBarHost(footer: HTMLElement | null) {
  const host = footer?.parentElement;
  if (!host) return;
  host.dataset.matterStatusbarHost = "";
  return () => {
    delete host.dataset.matterStatusbarHost;
  };
}

/** The bar's part under the sidebar, in place of the sidebar's footer: Settings and the update button. */
export function StatusBarLead() {
  const gt = useGT();
  const navigate = useNavigate();
  const onSettings = useLocation({
    select: (location) =>
      location.pathname.startsWith("/settings") &&
      location.pathname !== "/settings/scheduled-tasks",
  });
  const { isMobile, state } = useSidebar();
  // The button then says when, which needs the word's room.
  const [waitsForChats] = useMatterUpdateWait();
  const updateApplies = useMatterUpdateApplies() && !isMobile;
  return (
    <div className="msb msb-lead" data-matter-statusbar="">
      <Item
        label={
          updateApplies && state === "collapsed"
            ? `${gt`Settings`} · ${gt`Update available`}`
            : gt`Settings`
        }
        current={onSettings}
        onClick={() => void navigate({ to: "/settings" })}
      >
        <GearGlyph />
        {waitsForChats ? null : <span className="msb-t">{gt`Settings`}</span>}
        {updateApplies ? <span className="msb-up-mark" aria-hidden /> : null}
      </Item>
      {updateApplies ? (
        <ul className="msb-up">
          <SidebarUpdatePill inStatusBar />
        </ul>
      ) : null}
    </div>
  );
}

// ── Shared pieces ──────────────────────────────────────────────────────────────────────────────

function Item({
  label,
  onClick,
  children,
  current,
  fill,
}: {
  label: string;
  onClick: () => void;
  children: ReactNode;
  current?: boolean;
  /** Takes the row's free width, truncating only past it. */
  fill?: boolean;
}) {
  return (
    <MatterTip label={label} side="top">
      <button
        type="button"
        className="msb-i"
        aria-label={label}
        aria-pressed={current}
        data-fill={fill ? "" : undefined}
        onClick={onClick}
      >
        {children}
      </button>
    </MatterTip>
  );
}

function PopoverItem({
  label,
  trigger,
  children,
  align = "start",
  open,
  onOpenChange,
}: {
  label: string;
  trigger: ReactNode;
  children: ReactNode;
  align?: "start" | "end";
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  return (
    <Popover
      {...(open !== undefined ? { open } : {})}
      {...(onOpenChange !== undefined ? { onOpenChange } : {})}
    >
      <MatterTip label={label} side="top">
        <PopoverTrigger render={<button type="button" className="msb-i" aria-label={label} />}>
          {trigger}
        </PopoverTrigger>
      </MatterTip>
      <PopoverPopup side="top" align={align} sideOffset={6} padding="none">
        <div className="msb-pop">{children}</div>
      </PopoverPopup>
    </Popover>
  );
}

function StatusBarSlot({
  phase,
  fill,
  yields,
  held,
  onPresenceEnd,
  children,
}: {
  phase: MatterPresencePhase;
  fill?: boolean;
  /** Gives up its text once the filling item has no width left, keeping its glyph. */
  yields?: boolean;
  held?: boolean;
  onPresenceEnd?: (phase: "enter" | "exit") => void;
  children: ReactNode;
}) {
  const leaving = phase === "exit";
  const [wasHeld, setWasHeld] = useState(held === true);
  if (!leaving && (held === true) !== wasHeld) setWasHeld(held === true);
  const heldNow = held === true || (leaving && wasHeld);
  return (
    <span
      ref={(element) =>
        attachPresenceMotion(
          element,
          phase === "enter" ? "open" : phase === "exit" ? "close" : null,
          phase === "enter" ? "msb-slot-open" : "msb-slot-close",
          phase === "enter" || phase === "exit" ? () => onPresenceEnd?.(phase) : undefined,
          { endName: phase === "enter" ? "msb-enter-done" : "msb-slot-close" },
        )
      }
      className="msb-slot"
      data-fill={fill ? "" : undefined}
      data-yield={yields ? "" : undefined}
      data-presence={phase === "steady" ? undefined : phase}
      data-held={heldNow ? "" : undefined}
      inert={leaving || heldNow || undefined}
      onAnimationEnd={(event) => {
        if (event.target !== event.currentTarget) return;
        if (phase === "enter" && event.animationName === "msb-enter-done") {
          onPresenceEnd?.("enter");
        } else if (phase === "exit" && event.animationName === "msb-slot-close") {
          onPresenceEnd?.("exit");
        }
      }}
    >
      <span className="msb-slot-inner">{children}</span>
    </span>
  );
}

function StatusBarInlineSlot({
  phase,
  onPresenceEnd,
  children,
}: {
  phase: MatterPresencePhase;
  onPresenceEnd: (phase: "enter" | "exit") => void;
  children: ReactNode;
}) {
  const leaving = phase === "exit";
  return (
    <span
      ref={(element) =>
        attachPresenceMotion(
          element,
          phase === "enter" ? "open" : phase === "exit" ? "close" : null,
          phase === "enter" ? "msb-inline-open" : "msb-inline-close",
          phase === "enter" || phase === "exit" ? () => onPresenceEnd(phase) : undefined,
          { endName: phase === "enter" ? "msb-enter-done" : "msb-inline-close" },
        )
      }
      className="msb-inline-slot"
      data-presence={phase === "steady" ? undefined : phase}
      inert={leaving || undefined}
      onAnimationEnd={(event) => {
        if (event.target !== event.currentTarget) return;
        if (phase === "enter" && event.animationName === "msb-enter-done") {
          onPresenceEnd("enter");
        } else if (phase === "exit" && event.animationName === "msb-inline-close") {
          onPresenceEnd("exit");
        }
      }}
    >
      <span className="msb-inline-slot-inner">{children}</span>
    </span>
  );
}

function Side({ end, children }: { end?: boolean; children: ReactNode }) {
  return <div className={end ? "msb-side msb-end" : "msb-side"}>{children}</div>;
}

/** The chat on screen; null on Settings, Usage and other pages without one. */
function useShownThread() {
  const { shownTarget, modalOpen } = useShownThreadRouteTarget();
  const ref = !modalOpen && shownTarget?.kind === "server" ? shownTarget.threadRef : null;
  const hostEnvironmentId = useComposerDraftStore((store) =>
    !modalOpen && shownTarget?.kind === "draft"
      ? store.getDraftSession(shownTarget.draftId)?.environmentId
      : ref?.environmentId,
  );
  const thread = useQuietThreadShell(ref);
  const project = useProject(
    thread ? scopeProjectRef(thread.environmentId, thread.projectId) : null,
  );
  const gitCwd = thread ? (thread.worktreePath ?? project?.workspaceRoot ?? null) : null;
  return { ref, hostEnvironmentId, shown: thread && ref ? { ref, thread, project, gitCwd } : null };
}

type ShownThread = NonNullable<ReturnType<typeof useShownThread>["shown"]>;

// ── Chat items ─────────────────────────────────────────────────────────────────────────────────

/** The same status query the ribbon's diff chip reads, so both share one result. */
function useBranchStatus(shown: ShownThread | null) {
  return useEnvironmentQuery(
    shown?.gitCwd
      ? vcsEnvironment.status({
          environmentId: shown.ref.environmentId,
          input: { cwd: shown.gitCwd },
        })
      : null,
  );
}

/** Branch and its +/−; toggles Diff. */
function BranchItem({
  shown,
  branch,
  leaving,
}: {
  shown: ShownThread;
  branch: string;
  leaving: boolean;
}) {
  const gt = useGT();
  const [kept, setKept] = useState({ shown, branch });
  if (!leaving && (kept.shown !== shown || kept.branch !== branch)) {
    setKept({ shown, branch });
  }
  const active = leaving ? kept : { shown, branch };
  const diffOpen = useRightPanelStore(
    (state) => selectActiveRightPanel(state.byThreadKey, active.shown.ref) === "diff",
  );
  return (
    <Item
      label={diffOpen ? gt`Hide changes` : gt`View changes on ${{ branch: active.branch }}`}
      current={diffOpen}
      fill
      onClick={() => {
        const panel = useRightPanelStore.getState();
        if (diffOpen) panel.close(active.shown.ref);
        else panel.open(active.shown.ref, "diff");
      }}
    >
      <GitBranchIcon aria-hidden />
      <MatterLiveText className="msb-t" text={active.branch} hold={leaving} />
    </Item>
  );
}

function useContextWindow(ref: ScopedThreadRef | null) {
  const projection = useQuietThreadProjection(ref)?.projection ?? null;
  const items = useQuietThreadVisibleTurnItems(ref);
  const providerThread = projection?.providerThreads.find(
    (thread) => thread.id === projection.thread.activeProviderThreadId,
  );
  const live = latestProviderTurnTokenUsage(
    projection?.providerTurns ?? [],
    projection,
    providerThread,
  );
  return {
    loaded: ref === null || projection !== null,
    usage: ref === null ? null : deriveLatestContextWindowSnapshot(items, live, providerThread),
  };
}

function percentTone(percent: number): "warn" | "critical" | undefined {
  return percent >= 90 ? "critical" : percent >= 75 ? "warn" : undefined;
}

const ContextDetails = onDemand(() =>
  import("../../chat/ThreadDetailsUsage").then((module) => module.ThreadDetailsContext),
);

/** How full the chat's context window is, opening the details card's own Context row. */
function ContextItem({
  threadKey,
  usage,
  leaving,
}: {
  threadKey: string;
  usage: ContextWindowSnapshot;
  leaving: boolean;
}) {
  const gt = useGT();
  useLoadedAfterFirstScreen(ContextDetails);
  const [kept, setKept] = useState(usage);
  if (!leaving && kept !== usage) setKept(usage);
  const activeUsage = leaving ? kept : usage;
  const [openKey, setOpenKey] = useState<string | null>(null);
  const percent = Math.round(Math.max(0, Math.min(100, activeUsage.usedPercentage ?? 0)));
  return (
    <PopoverItem
      align="end"
      label={gt`Context window ${{ percent }}% full`}
      open={!leaving && openKey === threadKey}
      onOpenChange={(next) => setOpenKey(next ? threadKey : null)}
      trigger={
        <Meter label={gt`Context`} percent={percent} tone={percentTone(percent)} hold={leaving} />
      }
    >
      <div className="msb-pop-pad">
        <ContextDetails usage={activeUsage} />
      </div>
    </PopoverItem>
  );
}

function MeterTrack({ percent, tone }: { percent: number; tone: "warn" | "critical" | undefined }) {
  return (
    <span className="msb-tr" data-tone={tone} aria-hidden>
      {/* A spent limit has nothing left to draw; a sliver keeps its red in view. */}
      <i
        style={{ transform: `scaleX(${Math.max(percent / 100, tone === "critical" ? 0.1 : 0)})` }}
      />
    </span>
  );
}

function Meter({
  label,
  mark,
  percent,
  tone,
  text,
  hold = false,
}: {
  label: string;
  mark?: ReactElement;
  percent: number;
  text?: string;
  tone: "warn" | "critical" | undefined;
  hold?: boolean;
}) {
  return (
    <>
      {mark ?? <span className="msb-q">{label}</span>}
      <MeterTrack percent={percent} tone={tone} />
      <MatterLiveText className="msb-t" data-tone={tone} text={text ?? `${percent}%`} hold={hold} />
    </>
  );
}

// ── Global items ───────────────────────────────────────────────────────────────────────────────

/** This Mac (or the remote host) with its connection state; opens Connections. */
function LinkedHostItem({ via, target }: { via: EnvironmentId; target: EnvironmentId }) {
  const gt = useGT();
  const navigate = useNavigate();
  const environment = useEnvironment(target);
  const names = useLinkedEnvironments(via, target);
  const label = environment?.label ?? names.get(target) ?? gt`a linked environment`;
  return (
    <Item
      label={gt`Running on ${{ label }} (via linked environment)`}
      onClick={() => void navigate({ to: "/settings/connections" })}
    >
      <CloudMachineIcon aria-hidden />
      <span className="msb-t">{label}</span>
    </Item>
  );
}

function CloudHostItem() {
  const gt = useGT();
  const navigate = useNavigate();
  return (
    <Item
      label={gt`Running on ${{ label: gt`Claude Cloud` }}`}
      onClick={() => void navigate({ to: "/settings/addons" })}
    >
      <CloudMachineIcon aria-hidden />
      <span className="msb-t">{gt`Claude Cloud`}</span>
    </Item>
  );
}

function HostItem({ environmentId }: { environmentId: EnvironmentId | undefined }) {
  const gt = useGT();
  const navigate = useNavigate();
  const primary = usePrimaryEnvironmentId();
  const { viaEnvironmentId, linkedEnvironmentId } = useParams({ strict: false });
  const target = environmentId ?? primary;
  const remote = target !== null && target !== primary;
  const environment = useEnvironment(target);
  const updateStatus = useDesktopUpdateState()?.status;
  if (viaEnvironmentId && linkedEnvironmentId) {
    return (
      <LinkedHostItem
        via={EnvironmentId.make(viaEnvironmentId)}
        target={EnvironmentId.make(linkedEnvironmentId)}
      />
    );
  }
  const fullLabel = remote
    ? (environment?.label ?? target)
    : (environment?.serverConfig?.environment.label ?? gt`This machine`);
  const phase = environment?.connection.phase;
  const tone = !remote
    ? hostDotTone(phase, updateStatus)
    : phase === "connected"
      ? null
      : phase === "connecting" || phase === "reconnecting"
        ? "connecting"
        : "error";
  const connecting = tone === "connecting";
  const status =
    tone === "error"
      ? gt`Disconnected`
      : connecting
        ? gt`Connecting`
        : tone === "update"
          ? gt`Update available`
          : gt`Connected`;
  return (
    <Item
      label={`${fullLabel} · ${status}`}
      onClick={() => void navigate({ to: "/settings/connections" })}
    >
      {remote && <CloudMachineIcon aria-hidden />}
      {tone !== null && <span className="msb-dot" data-tone={tone} aria-hidden />}
      <MatterLiveText
        className="msb-t"
        text={remote ? fullLabel : shortHostLabel(fullLabel)}
        live={connecting}
        data-live={connecting ? "" : undefined}
      />
    </Item>
  );
}

/**
 * A machine low on memory, disk or CPU, in place of the sidebar's icon. Beside its own host's
 * name the glyph is enough; any other machine is named, and several are counted.
 */
function HostPressureItem({
  warning,
  shownHostId,
  instant,
  leaving,
}: {
  warning: HostPressureWarning;
  shownHostId: EnvironmentId | null;
  instant: boolean;
  leaving: boolean;
}) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const only = warning.strained.length === 1 ? warning.strained[0]! : null;
  const text =
    only === null
      ? gt`${{ count: warning.strained.length }} machines`
      : only.environmentId === shownHostId
        ? null
        : shortHostLabel(only.label);
  const textPresence = useMatterPresence(text === null ? [] : [text], () => "text", { instant });
  return (
    <Popover open={!leaving && open} onOpenChange={setOpen}>
      <MatterTip label={warning.title} side="top">
        <PopoverTrigger
          render={
            <button type="button" className="msb-i" aria-label={warning.title} data-yield="" />
          }
        >
          <TriangleAlertIcon aria-hidden className="msb-warn" />
          {textPresence.entries.map((entry) => (
            <StatusBarInlineSlot
              key={entry.key}
              phase={entry.phase}
              onPresenceEnd={(phase) =>
                phase === "exit" ? textPresence.exited(entry.key) : textPresence.entered(entry.key)
              }
            >
              <MatterLiveText
                key={instant ? entry.item : undefined}
                className="msb-t"
                text={entry.item}
                hold={leaving || entry.phase === "exit"}
              />
            </StatusBarInlineSlot>
          ))}
        </PopoverTrigger>
      </MatterTip>
      <PopoverPopup side="top" align="start" sideOffset={6} padding="compact" width="md">
        <HostPressureDetails warning={warning} />
      </PopoverPopup>
    </Popover>
  );
}

/** Asking calls first, then the newest. */
const byAttention = (a: PhoneCall, b: PhoneCall) =>
  Number(b.pendingQuestion !== null) - Number(a.pendingQuestion !== null) ||
  b.createdAt.localeCompare(a.createdAt);

function isCallStatusLive(call: PhoneCall, reconnecting: boolean, asking: boolean): boolean {
  if (asking) return false;
  if (reconnecting) return true;
  return (
    call.status === "dialing" ||
    call.status === "ringing" ||
    call.status === "in-progress" ||
    call.status === "on-hold" ||
    (call.status === "taken-over" && call.transfer?.state === "ringing")
  );
}

function CallElapsed({ environmentId, call }: { environmentId: EnvironmentId; call: PhoneCall }) {
  if (call.answeredAt === null) return null;
  return (
    <span className="msb-q msb-call-time">
      <AgentElapsed
        environmentId={environmentId}
        agent={{ status: "running", startedAt: call.answeredAt, completedAt: null }}
        compact
      />
    </span>
  );
}

function PhoneCallAnnouncements({ calls }: { calls: ReadonlyArray<PhoneCall> }) {
  const gt = useGT();
  return createPortal(
    <span className="sr-only" role="status">
      {calls
        .filter((entry) => entry.pendingQuestion !== null)
        .toSorted((a, b) => a.createdAt.localeCompare(b.createdAt))
        .map(
          (entry) =>
            gt`The call to ${{ name: entry.recipientName }} asks: ${{ question: entry.pendingQuestion }}`,
        )
        .join(" ")}
    </span>,
    document.body,
  );
}

/**
 * Phone calls on the line anywhere in Matter. One call: who, and for how long; opens its thread.
 * Several: how many (and how many ask you something), opening a list of them.
 */
function PhoneCallItem({
  calls,
  environmentId,
  reconnecting,
  leaving,
}: {
  calls: ReadonlyArray<PhoneCall>;
  environmentId: EnvironmentId;
  reconnecting: boolean;
  leaving: boolean;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [kept, setKept] = useState({ calls, environmentId, reconnecting });
  if (
    !leaving &&
    (kept.calls !== calls ||
      kept.environmentId !== environmentId ||
      kept.reconnecting !== reconnecting)
  ) {
    setKept({ calls, environmentId, reconnecting });
  }
  const active = leaving ? kept : { calls, environmentId, reconnecting };
  const call = active.calls[0];
  const openThread = (target: PhoneCall) => {
    setOpen(false);
    requestOpenPhoneCall(target.id);
    if (target.threadId)
      void navigate({
        to: "/$environmentId/$threadId",
        params: buildThreadRouteParams(scopeThreadRef(active.environmentId, target.threadId)),
      });
  };
  const multi = active.calls.length > 1;
  // While reconnecting the questions may be stale; each row says "Reconnecting…" instead.
  const asking = active.reconnecting
    ? 0
    : active.calls.filter((c) => c.pendingQuestion !== null).length;
  const count = active.calls.length;
  const callState = active.reconnecting
    ? { key: "state", text: gt`Reconnecting…`, reconnecting: true }
    : asking > 0
      ? { key: "state", text: gt`${{ asking }} asks you`, reconnecting: false }
      : null;
  const statePresence = useMatterPresence(
    multi && callState !== null ? [callState] : [],
    (entry) => entry.key,
  );
  const callsPresence = useMatterPresence(multi ? active.calls : [], (entry) => entry.id);

  if (!call) return null;
  if (!multi) {
    return (
      <SingleCallItem
        environmentId={active.environmentId}
        call={call}
        reconnecting={active.reconnecting}
        leaving={leaving}
        onOpen={() => openThread(call)}
      />
    );
  }
  const label = active.reconnecting
    ? gt`${{ count }} calls live, reconnecting. Show them`
    : asking > 0
      ? gt`${{ count }} calls live, ${{ asking }} asking you something. Show them`
      : gt`${{ count }} calls live. Show them`;
  return (
    <Popover open={!leaving && open} onOpenChange={setOpen}>
      <MatterTip label={label} side="top">
        <PopoverTrigger render={<button type="button" className="msb-i" aria-label={label} />}>
          <PhoneIcon aria-hidden data-matter-statusbar-call="" />
          <MatterLiveText className="msb-t" text={gt`${{ count }} calls`} hold={leaving} />
          {statePresence.entries.map((entry) => (
            <StatusBarInlineSlot
              key={entry.key}
              phase={entry.phase}
              onPresenceEnd={(phase) =>
                phase === "exit"
                  ? statePresence.exited(entry.key)
                  : statePresence.entered(entry.key)
              }
            >
              <MultiCallStateText state={entry.item} leaving={leaving || entry.phase === "exit"} />
            </StatusBarInlineSlot>
          ))}
        </PopoverTrigger>
      </MatterTip>
      <PopoverPopup
        side="top"
        align="start"
        sideOffset={6}
        padding="none"
        aria-label={gt`Live calls`}
      >
        <ul className="msb-pop msb-calls" aria-label={gt`Live calls`}>
          {callsPresence.entries.map((entry) => (
            <LiveCallPresenceRow
              key={entry.key}
              environmentId={active.environmentId}
              call={entry.item}
              reconnecting={active.reconnecting}
              phase={entry.phase}
              onPresenceEnd={(phase) =>
                phase === "exit"
                  ? callsPresence.exited(entry.key)
                  : callsPresence.entered(entry.key)
              }
              onOpen={() => openThread(entry.item)}
            />
          ))}
        </ul>
      </PopoverPopup>
    </Popover>
  );
}

function MultiCallStateText({
  state,
  leaving,
}: {
  state: { readonly text: string; readonly reconnecting: boolean };
  leaving: boolean;
}) {
  const [kept, setKept] = useState(state);
  if (!leaving && (kept.text !== state.text || kept.reconnecting !== state.reconnecting)) {
    setKept(state);
  }
  const shown = leaving ? kept : state;
  const live = shown.reconnecting && !leaving;
  return (
    <MatterLiveText
      className={shown.reconnecting ? "msb-t msb-q msb-call-time" : "msb-t msb-call-asks"}
      text={shown.text}
      live={live}
      hold={leaving}
      data-live={live ? "" : undefined}
    />
  );
}

/** One live call: who, then where it stands unless it is simply on the call, then how long. */
function SingleCallItem({
  environmentId,
  call,
  reconnecting,
  leaving,
  onOpen,
}: {
  environmentId: EnvironmentId;
  call: PhoneCall;
  reconnecting: boolean;
  leaving: boolean;
  onOpen: () => void;
}) {
  const gt = useGT();
  const status = usePhoneCallStatusText(call);
  const asking = call.pendingQuestion !== null && !reconnecting;
  const state = asking
    ? gt`Asks you`
    : call.status === "in-progress" && !reconnecting
      ? null
      : status;
  const stateItems =
    state !== null
      ? [{ key: "state", text: state, asking, live: isCallStatusLive(call, reconnecting, asking) }]
      : [];
  const statePresence = useMatterPresence(stateItems, (entry) => entry.key);
  const elapsedPresence = useMatterPresence(
    call.answeredAt !== null ? [{ key: "elapsed", call }] : [],
    (entry) => entry.key,
  );
  return (
    <Item
      label={gt`${{ name: call.recipientName }}, ${{ status: asking ? gt`asks you something` : status }}. Open its thread`}
      onClick={onOpen}
    >
      <PhoneIcon aria-hidden data-matter-statusbar-call="" />
      <span className="msb-t">{call.recipientName}</span>
      {statePresence.entries.map((entry) => (
        <StatusBarInlineSlot
          key={entry.key}
          phase={entry.phase}
          onPresenceEnd={(phase) =>
            phase === "exit" ? statePresence.exited(entry.key) : statePresence.entered(entry.key)
          }
        >
          <SingleCallStateText state={entry.item} leaving={leaving || entry.phase === "exit"} />
        </StatusBarInlineSlot>
      ))}
      {elapsedPresence.entries.map((entry) => (
        <StatusBarInlineSlot
          key={entry.key}
          phase={entry.phase}
          onPresenceEnd={(phase) =>
            phase === "exit"
              ? elapsedPresence.exited(entry.key)
              : elapsedPresence.entered(entry.key)
          }
        >
          <CallElapsed environmentId={environmentId} call={entry.item.call} />
        </StatusBarInlineSlot>
      ))}
    </Item>
  );
}

function SingleCallStateText({
  state,
  leaving,
}: {
  state: { readonly text: string; readonly asking: boolean; readonly live: boolean };
  leaving: boolean;
}) {
  const [kept, setKept] = useState(state);
  if (
    !leaving &&
    (kept.text !== state.text || kept.asking !== state.asking || kept.live !== state.live)
  ) {
    setKept(state);
  }
  const shown = leaving ? kept : state;
  const live = shown.live && !leaving;
  return (
    <MatterLiveText
      className={shown.asking ? "msb-t msb-call-asks" : "msb-t msb-q msb-call-time"}
      text={shown.text}
      live={live}
      hold={leaving}
      data-live={live ? "" : undefined}
    />
  );
}

function LiveCallPresenceRow({
  environmentId,
  call,
  reconnecting,
  phase,
  onPresenceEnd,
  onOpen,
}: {
  environmentId: EnvironmentId;
  call: PhoneCall;
  reconnecting: boolean;
  phase: MatterPresencePhase;
  onPresenceEnd: (phase: "enter" | "exit") => void;
  onOpen: () => void;
}) {
  const leaving = phase === "exit";
  const [kept, setKept] = useState(call);
  if (!leaving && kept !== call) setKept(call);
  const shown = leaving ? kept : call;
  return (
    <li
      ref={(element) =>
        attachPresenceMotion(
          element,
          phase === "enter" ? "open" : phase === "exit" ? "close" : null,
          phase === "enter" ? "msb-row-open" : "msb-row-close",
          phase === "enter" || phase === "exit" ? () => onPresenceEnd(phase) : undefined,
          { endName: phase === "enter" ? "msb-enter-done" : "msb-row-close" },
        )
      }
      className="msb-call-row"
      data-presence={phase === "steady" ? undefined : phase}
      inert={leaving || undefined}
      onAnimationEnd={(event) => {
        if (event.target !== event.currentTarget) return;
        if (phase === "enter" && event.animationName === "msb-enter-done") {
          onPresenceEnd("enter");
        } else if (phase === "exit" && event.animationName === "msb-row-close") {
          onPresenceEnd("exit");
        }
      }}
    >
      <LiveCallListRow
        environmentId={environmentId}
        call={shown}
        reconnecting={reconnecting}
        leaving={leaving}
        onOpen={onOpen}
      />
    </li>
  );
}

function LiveCallListRow({
  environmentId,
  call,
  reconnecting,
  leaving,
  onOpen,
}: {
  environmentId: EnvironmentId;
  call: PhoneCall;
  reconnecting: boolean;
  leaving: boolean;
  onOpen: () => void;
}) {
  const gt = useGT();
  const status = usePhoneCallStatusText(call);
  const asking = call.pendingQuestion !== null && !reconnecting;
  const live = isCallStatusLive(call, reconnecting, asking) && !leaving;
  return (
    <button
      type="button"
      className="msb-call"
      disabled={call.threadId === null}
      aria-label={gt`${{ name: call.recipientName }}, ${{ status: asking ? gt`asks you something` : status }}. Open its thread`}
      onClick={onOpen}
    >
      <PhoneIcon aria-hidden data-matter-statusbar-call="" />
      <span className="msb-call-name">{call.recipientName}</span>
      <MatterLiveText
        className="msb-call-status"
        data-tone={asking ? "warn" : undefined}
        text={asking ? gt`Asks you` : status}
        live={live}
        hold={leaving}
      />
      <CallElapsed environmentId={environmentId} call={call} />
    </button>
  );
}

type UsageMeterEntry = ReturnType<typeof pickUsageMeters>[number];

function UsageMeterSlot({
  meter,
  providers,
  nowMs,
  leaving,
  onOpenUsage,
}: {
  meter: UsageMeterEntry;
  providers: ReadonlyArray<ReturnType<typeof usageAccountsFor>[number]>;
  nowMs: number;
  leaving: boolean;
  onOpenUsage: () => void;
}) {
  const gt = useGT();
  const showUsed = useClientSettings((settings) => settings.usageLimitsShowUsed);
  const amount = useMatterUsageAmount();
  const [kept, setKept] = useState(meter);
  if (!leaving && kept !== meter) setKept(meter);
  const shown = leaving ? kept : meter;
  const displayed = usageLimitDisplayPercent(shown.remainingPercent, showUsed);
  const label = showUsed
    ? gt`${{ provider: shown.providerName }} ${{ window: shown.windowLabel }}: ${{ percent: displayed }}% used (${{ account: shown.accountName }})`
    : gt`${{ provider: shown.providerName }} ${{ window: shown.windowLabel }}: ${{ percent: displayed }}% left (${{ account: shown.accountName }})`;
  const content = (
    <Meter
      label={shown.providerName}
      percent={displayed}
      tone={percentTone(shown.usedPercent)}
      text={amount(shown.remainingPercent)}
      hold={leaving}
      mark={
        <span className="msb-mark">
          <MatterProviderMark driver={shown.driver} />
        </span>
      }
    />
  );
  const accounts = usageAccountsFor(providers, shown);
  return accounts.length === 0 ? (
    <Item label={label} onClick={onOpenUsage}>
      {content}
    </Item>
  ) : (
    <MatterUsagePopover
      providers={accounts}
      nowMs={nowMs}
      align="end"
      onOpenUsage={onOpenUsage}
      trigger={
        <button type="button" className="msb-i" aria-label={label}>
          {content}
        </button>
      }
    />
  );
}

// ── Options ────────────────────────────────────────────────────────────────────────────────────

interface BranchSlotData {
  readonly shown: ShownThread;
  readonly branch: string;
}

interface PhoneSlotData {
  readonly calls: ReadonlyArray<PhoneCall>;
  readonly environmentId: EnvironmentId;
  readonly reconnecting: boolean;
}

interface ContextSlotData {
  readonly threadKey: string;
  readonly usage: ContextWindowSnapshot;
}

const STATUS_BAR_HOLD_RELEASE_MS = 1500;

function useHeldStatusSlot<T>(
  ready: boolean,
  item: T | null,
): { readonly mounted: boolean; readonly shown: T | null } {
  const [held, setHeld] = useState<{ readonly item: T | null } | null>(ready ? { item } : null);
  if (ready && held?.item !== item) setHeld({ item });
  const hasHeldItem = held !== null && held.item !== null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- bounds the stale-slot hold with a timer so an unresolving load eventually exits
  useEffect(() => {
    if (ready || !hasHeldItem) return;
    const timer = setTimeout(() => {
      setHeld((previous) =>
        previous === null || previous.item === null ? previous : { item: null },
      );
    }, STATUS_BAR_HOLD_RELEASE_MS);
    return () => clearTimeout(timer);
  }, [ready, hasHeldItem]);
  if (held === null) return { mounted: false, shown: null };
  return { mounted: true, shown: ready ? item : held.item };
}

const HOST_PRESSURE_SETTLE_MS = 1000;

/**
 * Whether the machines have had time to report. Pressure follows each machine's connection as its
 * own event, and a calm one leaves no trace, so warnings from the first moments appear in place.
 */
function useHostPressureSettled(): boolean {
  const presentations = useAtomValue(environmentPresentations.presentationsAtom);
  const phases = [...presentations.values()].map(({ connection }) => connection.phase);
  const answered = phases.includes("connected") && !phases.includes("connecting");
  const [settled, setSettled] = useState(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- waits out the first reports, which arrive just after the machines connect
  useEffect(() => {
    if (!answered || settled) return;
    const timer = setTimeout(() => setSettled(true), HOST_PRESSURE_SETTLE_MS);
    return () => clearTimeout(timer);
  }, [answered, settled]);
  return settled;
}

function StatusBarHostPressureSlot({
  environmentId,
}: {
  environmentId: EnvironmentId | undefined;
}) {
  const warning = useHostPressureWarning();
  const settled = useHostPressureSettled();
  const primary = usePrimaryEnvironmentId();
  const { linkedEnvironmentId } = useParams({ strict: false });
  const shownHostId = linkedEnvironmentId
    ? EnvironmentId.make(linkedEnvironmentId)
    : (environmentId ?? primary);
  const presence = useMatterPresence(warning === null ? [] : [warning], () => "host-pressure", {
    instant: !settled,
  });
  return (
    <>
      {presence.entries.map((entry) => (
        <StatusBarSlot
          key={entry.key}
          phase={entry.phase}
          yields
          onPresenceEnd={(phase) =>
            phase === "exit" ? presence.exited(entry.key) : presence.entered(entry.key)
          }
        >
          <HostPressureItem
            warning={entry.item}
            shownHostId={shownHostId}
            instant={!settled}
            leaving={entry.phase === "exit"}
          />
        </StatusBarSlot>
      ))}
    </>
  );
}

function StatusBarBranchSlot({ ready, item }: { ready: boolean; item: BranchSlotData | null }) {
  const slot = useHeldStatusSlot(ready, item);
  if (!slot.mounted) return null;
  return <StatusBarBranchPresence item={slot.shown} held={!ready} />;
}

function StatusBarBranchPresence({ item, held }: { item: BranchSlotData | null; held: boolean }) {
  const presence = useMatterPresence(item === null ? [] : [item], () => "branch");
  return (
    <>
      {presence.entries.map((entry) => (
        <StatusBarSlot
          key={entry.key}
          phase={entry.phase}
          fill
          held={held}
          onPresenceEnd={(phase) =>
            phase === "exit" ? presence.exited(entry.key) : presence.entered(entry.key)
          }
        >
          <BranchItem
            shown={entry.item.shown}
            branch={entry.item.branch}
            leaving={entry.phase === "exit"}
          />
        </StatusBarSlot>
      ))}
    </>
  );
}

function StatusBarPhoneSlot({ ready, item }: { ready: boolean; item: PhoneSlotData | null }) {
  if (!ready) return null;
  return <StatusBarPhonePresence item={item} />;
}

function StatusBarPhonePresence({ item }: { item: PhoneSlotData | null }) {
  const presence = useMatterPresence(item === null ? [] : [item], () => "phone");
  return (
    <>
      {presence.entries.map((entry) => (
        <StatusBarSlot
          key={entry.key}
          phase={entry.phase}
          onPresenceEnd={(phase) =>
            phase === "exit" ? presence.exited(entry.key) : presence.entered(entry.key)
          }
        >
          <PhoneCallItem
            calls={entry.item.calls}
            environmentId={entry.item.environmentId}
            reconnecting={entry.item.reconnecting}
            leaving={entry.phase === "exit"}
          />
        </StatusBarSlot>
      ))}
    </>
  );
}

function StatusBarContextSlot({ ready, item }: { ready: boolean; item: ContextSlotData | null }) {
  const slot = useHeldStatusSlot(ready, item);
  if (!slot.mounted) return null;
  return <StatusBarContextPresence item={slot.shown} held={!ready} />;
}

function StatusBarContextPresence({ item, held }: { item: ContextSlotData | null; held: boolean }) {
  const presence = useMatterPresence(item === null ? [] : [item], () => "context");
  return (
    <>
      {presence.entries.map((entry) => (
        <StatusBarSlot
          key={entry.key}
          phase={entry.phase}
          held={held}
          onPresenceEnd={(phase) =>
            phase === "exit" ? presence.exited(entry.key) : presence.entered(entry.key)
          }
        >
          <ContextItem
            threadKey={entry.item.threadKey}
            usage={entry.item.usage}
            leaving={entry.phase === "exit"}
          />
        </StatusBarSlot>
      ))}
    </>
  );
}

function StatusBarUsageSlots({
  ready,
  meters,
  providers,
  nowMs,
  onOpenUsage,
}: {
  ready: boolean;
  meters: ReadonlyArray<UsageMeterEntry>;
  providers: ReadonlyArray<ReturnType<typeof usageAccountsFor>[number]>;
  nowMs: number;
  onOpenUsage: () => void;
}) {
  const [loaded, setLoaded] = useState(ready);
  if (ready && !loaded) setLoaded(true);
  if (!loaded) return null;
  return (
    <StatusBarUsagePresence
      meters={meters}
      providers={providers}
      nowMs={nowMs}
      onOpenUsage={onOpenUsage}
    />
  );
}

function StatusBarUsagePresence({
  meters,
  providers,
  nowMs,
  onOpenUsage,
}: {
  meters: ReadonlyArray<UsageMeterEntry>;
  providers: ReadonlyArray<ReturnType<typeof usageAccountsFor>[number]>;
  nowMs: number;
  onOpenUsage: () => void;
}) {
  const presence = useMatterPresence(meters, (meter) => `usage:${meter.key}`);
  return (
    <>
      {presence.entries.map((entry) => (
        <StatusBarSlot
          key={entry.key}
          phase={entry.phase}
          onPresenceEnd={(phase) =>
            phase === "exit" ? presence.exited(entry.key) : presence.entered(entry.key)
          }
        >
          <UsageMeterSlot
            meter={entry.item}
            providers={providers}
            nowMs={nowMs}
            leaving={entry.phase === "exit"}
            onOpenUsage={onOpenUsage}
          />
        </StatusBarSlot>
      ))}
    </>
  );
}

/** C · Meters: everything that runs out, the chat's context beside each account's limit. */
function StatusBarItems() {
  const navigate = useNavigate();
  const { ref, hostEnvironmentId, shown } = useShownThread();
  const isCloudThread = useIsClaudeCloudThread(ref);
  const branchQuery = useBranchStatus(shown);
  const branchStatus = branchQuery.data;
  const branch = branchStatus?.isRepo
    ? (branchStatus.refName ?? shown?.thread.branch ?? null)
    : null;

  const phoneEnabled = useIsAddonEnabled("matter-phone");
  const environmentId = usePrimaryEnvironmentId();
  const phoneLoad = usePhoneCallsLoad();
  const reconnecting = phoneLoad === "error";
  usePhoneCallSync(useMatterApiConfig(), phoneEnabled);
  const liveCalls = [...usePhoneCalls().values()].filter(isPhoneCallOnLine).toSorted(byAttention);
  const hasCalls = phoneEnabled && liveCalls.length > 0 && environmentId !== null;

  const contextWindow = useContextWindow(shown?.ref ?? null);
  const contextUsage = contextWindow.usage;
  const providersMap = useEnvironmentProviders();
  const [hidden] = useMatterHiddenUsageMeters();
  const rawProviders = environmentId === null ? undefined : providersMap.get(environmentId);
  const providerList = rawProviders ?? [];
  const meters = pickUsageMeters(providerList, 3, hidden);
  const nowMinute = useNowMinute();
  const nowMs = Date.parse(`${nowMinute}:00Z`);
  const openUsage = () => void navigate({ to: "/usage" });

  // Gate each async slot group until its first answer so initial slots settle without animating.
  const branchReady =
    environmentId !== null &&
    (ref === null ||
      (shown !== null &&
        (shown.gitCwd === null
          ? shown.project !== null
          : branchQuery.data !== null || branchQuery.isSuccess || branchQuery.error !== null)));
  const branchItem: BranchSlotData | null = shown !== null && branch ? { shown, branch } : null;

  const phoneReady =
    phoneEnabled && environmentId !== null && (phoneLoad !== "loading" || liveCalls.length > 0);
  const phoneItem: PhoneSlotData | null = hasCalls
    ? { calls: liveCalls, environmentId, reconnecting }
    : null;

  const contextReady =
    environmentId !== null && (ref === null || (shown !== null && contextWindow.loaded));
  const contextItem: ContextSlotData | null =
    shown !== null && contextUsage !== null && contextUsage.usedPercentage !== null
      ? { threadKey: scopedThreadKey(shown.ref), usage: contextUsage }
      : null;

  const usageReady = rawProviders !== undefined;

  return (
    <>
      <Side>
        <StatusBarSlot phase="steady">
          {isCloudThread ? <CloudHostItem /> : <HostItem environmentId={hostEnvironmentId} />}
        </StatusBarSlot>
        {/* No machine here does a cloud thread's work. */}
        {isCloudThread ? null : <StatusBarHostPressureSlot environmentId={hostEnvironmentId} />}
        <StatusBarBranchSlot ready={branchReady} item={branchItem} />
        <StatusBarPhoneSlot ready={phoneReady} item={phoneItem} />
      </Side>
      <Side end>
        <StatusBarContextSlot ready={contextReady} item={contextItem} />
        <StatusBarUsageSlots
          ready={usageReady}
          meters={meters}
          providers={providerList}
          nowMs={nowMs}
          onOpenUsage={openUsage}
        />
      </Side>
      {hasCalls ? <PhoneCallAnnouncements calls={liveCalls} /> : null}
    </>
  );
}
