/* oxlint-disable shadcn/no-unknown-classes -- the `msb-*` classes come from the fork stylesheet matter/statusbar.css, which loads outside Tailwind. */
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
import type { EnvironmentId, PhoneCall, ScopedThreadRef } from "@t3tools/contracts";
import { useLocation, useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { GitBranchIcon, PhoneIcon } from "lucide-react";
import { useState, type ReactElement, type ReactNode } from "react";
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
import { useShownThreadRouteTarget } from "../../../hooks/useShownThreadRouteTarget";
import { buildThreadRouteParams } from "../../../threadRoutes";
import { useNowMinute } from "../../../hooks/useNowMinute";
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
  usePrimaryEnvironment,
  usePrimaryEnvironmentId,
} from "../../../state/environments";
import { useEnvironmentQuery } from "../../../state/query";
import { vcsEnvironment } from "../../../state/vcs";
import {
  endWithoutAnimation,
  useMatterPresence,
  type MatterPresencePhase,
} from "../../../lib/matterPresence";
import { AgentElapsed } from "../../chat/AgentElapsed";
import { usePhoneCallStatusText } from "../../chat/MatterPhoneCallRow.matter";
import { ThreadDetailsContext } from "../../chat/ThreadDetailsUsage";
import { MatterLiveText } from "../MatterLiveText";
import { MatterProviderMark } from "../../sidebar/matter/MatterRailParts";
import { MatterTip } from "../../sidebar/matter/MatterSidebarParts";
import { GearGlyph } from "../../sidebar/matter/MatterTimelineIcons";
import {
  MatterUsagePopover,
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

/** The bar's part under the sidebar: Settings, in place of the sidebar's footer. */
function StatusBarLead() {
  const gt = useGT();
  const navigate = useNavigate();
  const onSettings = useLocation({
    select: (location) => location.pathname.startsWith("/settings"),
  });
  return (
    <div className="msb msb-lead" data-matter-statusbar="">
      <Item
        label={gt`Settings`}
        current={onSettings}
        onClick={() => void navigate({ to: "/settings" })}
      >
        <GearGlyph />
        <span className="msb-t">{gt`Settings`}</span>
      </Item>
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
  onPresenceEnd,
  children,
}: {
  phase: MatterPresencePhase;
  fill?: boolean;
  onPresenceEnd?: (phase: "enter" | "exit") => void;
  children: ReactNode;
}) {
  const leaving = phase === "exit";
  return (
    <span
      ref={(element) => {
        if (phase === "enter" || phase === "exit") {
          const name = phase === "enter" ? "msb-enter-done" : "msb-slot-close";
          endWithoutAnimation(element, name, () => onPresenceEnd?.(phase));
        }
      }}
      className="msb-slot"
      data-fill={fill ? "" : undefined}
      data-presence={phase === "steady" ? undefined : phase}
      inert={leaving || undefined}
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
      ref={(element) => {
        if (phase === "enter" || phase === "exit") {
          const name = phase === "enter" ? "msb-enter-done" : "msb-inline-close";
          endWithoutAnimation(element, name, () => onPresenceEnd(phase));
        }
      }}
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
  const thread = useQuietThreadShell(ref);
  const project = useProject(
    thread ? scopeProjectRef(thread.environmentId, thread.projectId) : null,
  );
  const gitCwd = thread ? (thread.worktreePath ?? project?.workspaceRoot ?? null) : null;
  return thread && ref ? { ref, thread, project, gitCwd } : null;
}

type ShownThread = NonNullable<ReturnType<typeof useShownThread>>;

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
  ).data;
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
      <MatterLiveText className="msb-t" text={active.branch} />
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
  return ref === null ? null : deriveLatestContextWindowSnapshot(items, live, providerThread);
}

function percentTone(percent: number): "warn" | "critical" | undefined {
  return percent >= 90 ? "critical" : percent >= 75 ? "warn" : undefined;
}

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
      trigger={<Meter label={gt`Context`} percent={percent} />}
    >
      <div className="msb-pop-pad">
        <ThreadDetailsContext usage={activeUsage} />
      </div>
    </PopoverItem>
  );
}

function MeterTrack({ percent }: { percent: number }) {
  return (
    <span className="msb-tr" data-tone={percentTone(percent)} aria-hidden>
      <i style={{ transform: `scaleX(${percent / 100})` }} />
    </span>
  );
}

function Meter({ label, mark, percent }: { label: string; mark?: ReactElement; percent: number }) {
  return (
    <>
      {mark ?? <span className="msb-q">{label}</span>}
      <MeterTrack percent={percent} />
      <MatterLiveText className="msb-t" data-tone={percentTone(percent)} text={`${percent}%`} />
    </>
  );
}

// ── Global items ───────────────────────────────────────────────────────────────────────────────

/** This Mac (or the remote host) with its connection state; opens Connections. */
function HostItem() {
  const gt = useGT();
  const navigate = useNavigate();
  const environment = usePrimaryEnvironment();
  const updateStatus = useDesktopUpdateState()?.status;
  const fullLabel = environment?.serverConfig?.environment.label ?? gt`This Mac`;
  const tone = hostDotTone(environment?.connection.phase, updateStatus);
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
      <span className="msb-dot" data-tone={tone ?? "ok"} aria-hidden />
      <MatterLiveText
        className="msb-t"
        text={shortHostLabel(fullLabel)}
        live={connecting}
        data-live={connecting ? "" : undefined}
      />
    </Item>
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

function CallElapsed({ call }: { call: PhoneCall }) {
  if (call.answeredAt === null) return null;
  return (
    <span className="msb-q msb-call-time">
      <AgentElapsed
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
          <MatterLiveText className="msb-t" text={gt`${{ count }} calls`} />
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
      data-live={live ? "" : undefined}
    />
  );
}

/** One live call: who, then where it stands unless it is simply on the call, then how long. */
function SingleCallItem({
  call,
  reconnecting,
  leaving,
  onOpen,
}: {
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
          <CallElapsed call={entry.item.call} />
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
      data-live={live ? "" : undefined}
    />
  );
}

function LiveCallPresenceRow({
  call,
  reconnecting,
  phase,
  onPresenceEnd,
  onOpen,
}: {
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
      ref={(element) => {
        if (phase === "enter" || phase === "exit") {
          const name = phase === "enter" ? "msb-enter-done" : "msb-row-close";
          endWithoutAnimation(element, name, () => onPresenceEnd(phase));
        }
      }}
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
      <LiveCallListRow call={shown} reconnecting={reconnecting} leaving={leaving} onOpen={onOpen} />
    </li>
  );
}

function LiveCallListRow({
  call,
  reconnecting,
  leaving,
  onOpen,
}: {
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
      />
      <CallElapsed call={call} />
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
  const [kept, setKept] = useState(meter);
  if (!leaving && kept !== meter) setKept(meter);
  const shown = leaving ? kept : meter;
  const label = gt`${{ provider: shown.providerName }} ${{ window: shown.windowLabel }}: ${{ percent: shown.usedPercent }}% used (${{ account: shown.accountName }})`;
  const content = (
    <Meter
      label={shown.providerName}
      percent={shown.usedPercent}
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

type LeftSlotItem =
  | {
      readonly kind: "branch";
      readonly key: "branch";
      readonly shown: ShownThread;
      readonly branch: string;
    }
  | {
      readonly kind: "phone";
      readonly key: "phone";
      readonly calls: ReadonlyArray<PhoneCall>;
      readonly environmentId: EnvironmentId;
      readonly reconnecting: boolean;
    };

type RightSlotItem =
  | {
      readonly kind: "context";
      readonly key: "context";
      readonly threadKey: string;
      readonly usage: ContextWindowSnapshot;
    }
  | { readonly kind: "usage"; readonly key: string; readonly meter: UsageMeterEntry };

/** C · Meters: everything that runs out, the chat's context beside each account's limit. */
function StatusBarItems() {
  const navigate = useNavigate();
  const shown = useShownThread();
  const branchStatus = useBranchStatus(shown);
  const branch = branchStatus?.isRepo
    ? (branchStatus.refName ?? shown?.thread.branch ?? null)
    : null;

  const phoneEnabled = useIsAddonEnabled("matter-phone");
  const environmentId = usePrimaryEnvironmentId();
  const reconnecting = usePhoneCallsLoad() === "error";
  usePhoneCallSync(useMatterApiConfig(), phoneEnabled);
  const liveCalls = [...usePhoneCalls().values()].filter(isPhoneCallOnLine).toSorted(byAttention);
  const hasCalls = phoneEnabled && liveCalls.length > 0 && environmentId !== null;

  const contextUsage = useContextWindow(shown?.ref ?? null);
  const providersMap = useEnvironmentProviders();
  const [hidden] = useMatterHiddenUsageMeters();
  const providerList = environmentId === null ? [] : (providersMap.get(environmentId) ?? []);
  const meters = pickUsageMeters(providerList, 3, hidden);
  const nowMinute = useNowMinute();
  const nowMs = Date.parse(`${nowMinute}:00Z`);
  const openUsage = () => void navigate({ to: "/usage" });

  const leftItems: LeftSlotItem[] = [];
  if (shown !== null && branch) {
    leftItems.push({ kind: "branch", key: "branch", shown, branch });
  }
  if (hasCalls) {
    leftItems.push({
      kind: "phone",
      key: "phone",
      calls: liveCalls,
      environmentId,
      reconnecting,
    });
  }
  const leftPresence = useMatterPresence(leftItems, (item) => item.key);

  const rightItems: RightSlotItem[] = [];
  if (shown !== null && contextUsage !== null && contextUsage.usedPercentage !== null) {
    rightItems.push({
      kind: "context",
      key: "context",
      threadKey: scopedThreadKey(shown.ref),
      usage: contextUsage,
    });
  }
  for (const meter of meters) {
    rightItems.push({ kind: "usage", key: `usage:${meter.key}`, meter });
  }
  const rightPresence = useMatterPresence(rightItems, (item) => item.key);

  return (
    <>
      <Side>
        <StatusBarSlot phase="steady">
          <HostItem />
        </StatusBarSlot>
        {leftPresence.entries.map((entry) => (
          <StatusBarSlot
            key={entry.key}
            phase={entry.phase}
            fill={entry.item.kind === "branch"}
            onPresenceEnd={(phase) =>
              phase === "exit" ? leftPresence.exited(entry.key) : leftPresence.entered(entry.key)
            }
          >
            {entry.item.kind === "branch" ? (
              <BranchItem
                shown={entry.item.shown}
                branch={entry.item.branch}
                leaving={entry.phase === "exit"}
              />
            ) : (
              <PhoneCallItem
                calls={entry.item.calls}
                environmentId={entry.item.environmentId}
                reconnecting={entry.item.reconnecting}
                leaving={entry.phase === "exit"}
              />
            )}
          </StatusBarSlot>
        ))}
      </Side>
      <Side end>
        {rightPresence.entries.map((entry) => (
          <StatusBarSlot
            key={entry.key}
            phase={entry.phase}
            onPresenceEnd={(phase) =>
              phase === "exit" ? rightPresence.exited(entry.key) : rightPresence.entered(entry.key)
            }
          >
            {entry.item.kind === "context" ? (
              <ContextItem
                threadKey={entry.item.threadKey}
                usage={entry.item.usage}
                leaving={entry.phase === "exit"}
              />
            ) : (
              <UsageMeterSlot
                meter={entry.item.meter}
                providers={providerList}
                nowMs={nowMs}
                leaving={entry.phase === "exit"}
                onOpenUsage={openUsage}
              />
            )}
          </StatusBarSlot>
        ))}
      </Side>
      {hasCalls ? <PhoneCallAnnouncements calls={liveCalls} /> : null}
    </>
  );
}
