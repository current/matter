/* oxlint-disable shadcn/no-unknown-classes -- the `msb-*` classes come from the fork stylesheet matter/statusbar.css, which loads outside Tailwind. */
import {
  scopedThreadKey,
  scopeProjectRef,
  scopeThreadRef,
} from "@t3tools/client-runtime/environment";
import {
  deriveLatestContextWindowSnapshot,
  latestProviderTurnTokenUsage,
} from "@t3tools/client-runtime/state/context-window";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { useLocation, useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { GitBranchIcon, PhoneIcon } from "lucide-react";
import type { ReactElement, ReactNode } from "react";

import { useMatterApiConfig } from "../../../addons/matterApi";
import { isPhoneCallOnLine, usePhoneCallSync, usePhoneCalls } from "../../../addons/phoneApi";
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
import { AgentElapsed } from "../../chat/AgentElapsed";
import { ThreadDetailsContext } from "../../chat/ThreadDetailsUsage";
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
}: {
  label: string;
  trigger: ReactNode;
  children: ReactNode;
  align?: "start" | "end";
}) {
  return (
    <Popover>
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
function useBranchStatus(shown: ShownThread) {
  return useEnvironmentQuery(
    shown.gitCwd
      ? vcsEnvironment.status({
          environmentId: shown.ref.environmentId,
          input: { cwd: shown.gitCwd },
        })
      : null,
  ).data;
}

/** Branch and its +/−; toggles Diff. */
function BranchItem({ shown }: { shown: ShownThread }) {
  const gt = useGT();
  const status = useBranchStatus(shown);
  const diffOpen = useRightPanelStore(
    (state) => selectActiveRightPanel(state.byThreadKey, shown.ref) === "diff",
  );
  if (!status?.isRepo) return null;
  const branch = status.refName ?? shown.thread.branch;
  if (!branch) return null;
  return (
    <Item
      label={diffOpen ? gt`Hide changes` : gt`View changes on ${{ branch }}`}
      current={diffOpen}
      fill
      onClick={() => useRightPanelStore.getState().toggle(shown.ref, "diff")}
    >
      <GitBranchIcon aria-hidden />
      <span className="msb-t">{branch}</span>
    </Item>
  );
}

function useContextWindow(ref: ScopedThreadRef) {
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
  return deriveLatestContextWindowSnapshot(items, live, providerThread);
}

function percentTone(percent: number): "warn" | "critical" | undefined {
  return percent >= 90 ? "critical" : percent >= 75 ? "warn" : undefined;
}

/** How full the chat's context window is, opening the details card's own Context row. */
function ContextItem({ threadRef }: { threadRef: ScopedThreadRef }) {
  const gt = useGT();
  const usage = useContextWindow(threadRef);
  if (usage === null || usage.usedPercentage === null) return null;
  const percent = Math.round(Math.max(0, Math.min(100, usage.usedPercentage)));
  return (
    <PopoverItem
      align="end"
      label={gt`Context window ${{ percent }}% full`}
      trigger={<Meter label={gt`Context`} percent={percent} />}
    >
      <div className="msb-pop-pad">
        <ThreadDetailsContext usage={usage} />
      </div>
    </PopoverItem>
  );
}

function MeterTrack({ percent }: { percent: number }) {
  return (
    <span className="msb-tr" data-tone={percentTone(percent)} aria-hidden>
      <i style={{ width: `${percent}%` }} />
    </span>
  );
}

function Meter({ label, mark, percent }: { label: string; mark?: ReactElement; percent: number }) {
  return (
    <>
      {mark ?? <span className="msb-q">{label}</span>}
      <MeterTrack percent={percent} />
      <span className="msb-t" data-tone={percentTone(percent)}>
        {percent}%
      </span>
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
  const status =
    tone === "error"
      ? gt`Disconnected`
      : tone === "connecting"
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
      <span className="msb-t">{shortHostLabel(fullLabel)}</span>
    </Item>
  );
}

/** A phone call on the line anywhere in Matter: who, and for how long; opens its thread. */
function PhoneCallItem() {
  const gt = useGT();
  const navigate = useNavigate();
  const enabled = useIsAddonEnabled("matter-phone");
  const environmentId = usePrimaryEnvironmentId();
  usePhoneCallSync(useMatterApiConfig(), enabled);
  const live = [...usePhoneCalls().values()].filter(isPhoneCallOnLine);
  const call = live.toSorted((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
  if (!enabled || !call || !environmentId) return null;
  const threadId = call.threadId;
  const asking = call.pendingQuestion !== null;
  return (
    <Item
      label={
        asking
          ? gt`The call to ${{ name: call.recipientName }} asks you something. Open its thread`
          : live.length > 1
            ? gt`${{ count: live.length }} calls live. Open the call to ${{ name: call.recipientName }}`
            : gt`On a call with ${{ name: call.recipientName }}. Open its thread`
      }
      onClick={() => {
        if (threadId)
          void navigate({
            to: "/$environmentId/$threadId",
            params: buildThreadRouteParams(scopeThreadRef(environmentId, threadId)),
          });
      }}
    >
      <PhoneIcon aria-hidden data-matter-statusbar-call="" />
      <span className="msb-t" data-tone={asking ? "warn" : undefined}>
        {asking ? gt`Call asks you` : call.recipientName}
      </span>
      {call.answeredAt === null ? null : (
        <span className="msb-q">
          <AgentElapsed
            agent={{ status: "running", startedAt: call.answeredAt, completedAt: null }}
            compact
          />
        </span>
      )}
    </Item>
  );
}

/** Every provider's tightest limit as a compact meter; opens Usage. */
function UsageMeters({ limit }: { limit: number }) {
  const gt = useGT();
  const navigate = useNavigate();
  const primaryId = usePrimaryEnvironmentId();
  const providers = useEnvironmentProviders();
  const [hidden] = useMatterHiddenUsageMeters();
  const meters = pickUsageMeters(
    primaryId === null ? [] : (providers.get(primaryId) ?? []),
    limit,
    hidden,
  );
  const list = primaryId === null ? [] : (providers.get(primaryId) ?? []);
  const nowMinute = useNowMinute();
  const nowMs = Date.parse(`${nowMinute}:00Z`);
  const openUsage = () => void navigate({ to: "/usage" });
  return meters.map((meter) => {
    const label = gt`${{ provider: meter.providerName }} ${{ window: meter.windowLabel }}: ${{ percent: meter.usedPercent }}% used (${{ account: meter.accountName }})`;
    const content = (
      <Meter
        label={meter.providerName}
        percent={meter.usedPercent}
        mark={
          <span className="msb-mark">
            <MatterProviderMark driver={meter.driver} />
          </span>
        }
      />
    );
    const accounts = usageAccountsFor(list, meter);
    return accounts.length === 0 ? (
      <Item key={meter.key} label={label} onClick={openUsage}>
        {content}
      </Item>
    ) : (
      <MatterUsagePopover
        key={meter.key}
        providers={accounts}
        nowMs={nowMs}
        align="end"
        onOpenUsage={openUsage}
        trigger={
          <button type="button" className="msb-i" aria-label={label}>
            {content}
          </button>
        }
      />
    );
  });
}

// ── Options ────────────────────────────────────────────────────────────────────────────────────

/** C · Meters: everything that runs out, the chat's context beside each account's limit. */
function StatusBarItems() {
  const shown = useShownThread();
  return (
    <>
      <Side>
        <HostItem />
        {shown ? <BranchItem shown={shown} /> : null}
        <PhoneCallItem />
      </Side>
      <Side end>
        {shown ? <ContextItem key={scopedThreadKey(shown.ref)} threadRef={shown.ref} /> : null}
        <UsageMeters limit={3} />
      </Side>
    </>
  );
}
