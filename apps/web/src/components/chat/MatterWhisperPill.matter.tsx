import { CloudMachineIcon } from "../EnvironmentMachineIcon";
import { useAtomValue } from "@effect/atom-react";
import {
  AuthOrchestrationOperateScope,
  type EnvironmentId,
  type OrchestrationV2PendingBackgroundTask,
  type ServerProvider,
  type ThreadId,
} from "@t3tools/contracts";
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { groupMatterAsks } from "@t3tools/client-runtime/matter/orchestrator-asks";
import {
  matterCloudRunNudgeKey,
  matterCloudRunsForThread,
  type MatterCloudRun,
} from "@t3tools/client-runtime/matter/cloud-runs";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  type ChildThreadApproval,
  type ChildThreadUserInput,
  approvalTextParts,
  fullAccessOverrideExplanation,
  PUSH_HOOKS_APPROVAL_QUESTION,
} from "@t3tools/client-runtime/state/thread-requests";
import { commandDisplayText } from "@t3tools/client-runtime/work-log/command-label";
import { Link, useNavigate } from "@tanstack/react-router";
import { T, useGT, useMessages, Var, plural, part } from "gt-react";
import {
  BotIcon,
  CalendarClockIcon,
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  ChevronUpIcon,
  HistoryIcon,
  MessagesSquareIcon,
  TerminalIcon,
} from "lucide-react";
import { useId, useLayoutEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";

import {
  attachPresenceMotion,
  endWithoutAnimation,
  type MatterPresencePhase,
  useMatterPresence,
} from "../../lib/matterPresence";
import { openSideThread } from "../../lib/sideChatPane";
import { useThreadDiscoveredPorts } from "../../portDiscoveryState";
import { deriveProviderInstanceEntries, type ProviderInstanceEntry } from "../../providerInstances";
import {
  useQuietThreadProjection,
  useQuietThreadShell,
  useThreadRelationshipShells,
} from "../../state/entities";
import { useEnvironmentProviders, usePrimaryEnvironmentId } from "../../state/environments";
import { useEnvironmentQuery } from "../../state/query";
import { useEnvironmentScope } from "../../state/session";
import { serverEnvironment } from "../../state/server";
import { childThreadApprovalsAtom, threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { buildThreadRouteParams } from "../../threadRoutes";
import { useLinkedThreadOpener } from "../../state/linkedThreadView";
import { useMatterLiveActivity } from "../../hooks/useMatterLiveActivity";
import { useSideThreadTrigger } from "../../hooks/useSideThreadTrigger";
import { useMatterCloudRunNudge, useMatterCloudRuns } from "../cloud/useMatterCloudRuns.matter";
import { MatterLiveText } from "../matter/MatterLiveText";
import { MatterStatusText } from "../matter/MatterStatusText";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { toastManager } from "../ui/toast";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { AgentElapsed } from "./AgentElapsed";
import { ApprovalText } from "./ApprovalText";
import { ComposerPendingApprovalActions } from "./ComposerPendingApprovalActions";
import { useMatterChildQuestions } from "./matterChildQuestions.matter";
import { useMatterOrchestratorThread } from "./matterOrchestrator.matter";
import { attachMatterWhisperHoverGlide } from "./matterWhisperHoverGlide";
import { MatterWhisperAsks } from "./MatterWhisperAsks.matter";
import {
  foldMatterWhisperOnEscape,
  MatterWhisperScroller,
  toggleMatterWhisper,
} from "./MatterWhisperScroller.matter";
import { MatterServerIcon } from "./MatterServerIcon.matter";
import { ShellCommandBlock } from "./ShellCommandBlock";
import { PushHooksApprovalDetails } from "./PushHooksApprovalDetails";
import { ThreadAutomationsPanel } from "./ThreadAutomationsPanel";
import { ProviderInstanceIcon } from "./ProviderInstanceIcon";
import { ThreadRelationshipIcon } from "./ThreadRelationshipIcon";
import { ThreadRelationshipsPanel } from "./ThreadRelationshipsControl";
import { ThreadServersPanel } from "./ThreadServersPanel";
import {
  closeMatterLineagePopover,
  countMatterPreviousAgents,
  deriveMatterWhisperRows,
  isMatterWhisperActive,
  matterSubagentDriver,
  type MatterLineageView,
  type MatterWhisperRow,
  oldestMatterWhisperStart,
  openMatterLineagePopover,
  setMatterLineageView,
  stackMatterWhisperAvatars,
  uniqueMatterWhisperAgents,
  useMatterLineagePopover,
} from "./matterThreadRibbon.logic";

/** The parent's pending background work and its Stop, from the thread lifecycle. */
export interface MatterBackgroundWork {
  readonly tasks: ReadonlyArray<OrchestrationV2PendingBackgroundTask>;
  /** Null while the turn is live (the composer owns that Stop) or the user can't operate. */
  readonly onStop: (() => Promise<void>) | null;
  readonly stopping: boolean;
}

interface LineageThreadProps {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly backgroundWork: MatterBackgroundWork;
}

/** Everything the pill and the Ribbon's agents button read about the thread's lineage. */
export function useMatterLineageModel(props: LineageThreadProps) {
  const gt = useGT();
  const ref = scopeThreadRef(props.environmentId, props.threadId);
  const projection = useQuietThreadProjection(ref)?.projection ?? null;
  const relationshipShells = useThreadRelationshipShells(ref);
  const subagents = projection?.subagents ?? [];
  const rows = deriveMatterWhisperRows({
    childShells: relationshipShells,
    subagents,
    backgroundTasks: props.backgroundWork.tasks,
    fallbackTitle: gt`Subagent`,
  });
  const sideChatCount = relationshipShells.filter(
    (thread) =>
      thread.lineage.sideChat === true && thread.lineage.parentThreadId === props.threadId,
  ).length;
  // Cloud sessions live on the primary environment's server, so only its chats start them.
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const allCloudRuns = useMatterCloudRuns();
  const cloudRuns =
    primaryEnvironmentId === props.environmentId
      ? matterCloudRunsForThread(allCloudRuns, props.threadId)
      : [];
  return {
    ref,
    threadKey: scopedThreadKey(ref),
    rows,
    commands: props.backgroundWork.tasks.filter((task) => task.kind !== "subagent"),
    cloudRuns,
    previousCount: countMatterPreviousAgents(subagents),
    sideChatCount,
  };
}

/** Automations bound to the thread, and how many of them are running now. */
export function useMatterThreadAutomationCounts(environmentId: EnvironmentId, threadId: ThreadId) {
  const tasksQuery = useEnvironmentQuery(
    serverEnvironment.scheduledTasksLive({ environmentId, input: {} }),
    useMessages(),
  );
  const bound = (tasksQuery.data?.tasks ?? []).filter((task) => task.threadId === threadId);
  return {
    bound: bound.length,
    running: bound.filter((task) => task.lastRunStatus === "running").length,
  };
}

export function WhisperRowTimer({ startedAtMs }: { readonly startedAtMs: number | null }) {
  if (startedAtMs === null) return null;
  return (
    <AgentElapsed
      agent={{
        status: "running",
        startedAt: new Date(startedAtMs).toISOString(),
        completedAt: null,
      }}
      compact
    />
  );
}

/** Opens a running row's child thread (side pane or route, as the click asks). */
function useOpenLineageRow(
  row: MatterWhisperRow,
  environmentId: EnvironmentId,
  parentThreadId: ThreadId,
) {
  const navigate = useNavigate();
  const trigger = useSideThreadTrigger();
  const gt = useGT();
  const remote = useLinkedThreadOpener(
    scopeThreadRef(environmentId, parentThreadId),
    row.remoteChild ?? undefined,
    row.title,
  );
  const open = (intent: Parameters<typeof openSideThread>[0]["intent"]) => {
    closeMatterLineagePopover();
    if (remote) return remote.open(intent);
    if (row.childThreadId === null) return;
    openSideThread({
      threadRef: scopeThreadRef(environmentId, row.childThreadId),
      panelRef: scopeThreadRef(environmentId, parentThreadId),
      intent,
      navigate: (threadRef) =>
        void navigate({
          to: "/$environmentId/$threadId",
          params: buildThreadRouteParams(threadRef),
        }),
    });
  };
  const navigable = row.childThreadId !== null || remote !== null;
  const triggerProps = navigable ? trigger(open) : {};
  return {
    navigable,
    tooltip: row.remoteChild
      ? remote?.mode === "linked"
        ? gt`Read the thread on ${{ label: row.remoteChild.label }}`
        : gt`Open on ${{ label: row.remoteChild.label }}`
      : undefined,
    triggerProps,
    onClick: (event: MouseEvent<HTMLButtonElement>) => {
      if (triggerProps.onClick) triggerProps.onClick(event);
      else open("primary");
    },
  };
}

function whisperProviders(
  row: MatterWhisperRow,
  byEnvironment: ReturnType<typeof useEnvironmentProviders>,
  local: readonly ServerProvider[] | undefined,
  entries: readonly ProviderInstanceEntry[],
) {
  if (!row.remoteChild) return { providers: local, providerEntries: entries };
  const providers = byEnvironment.get(row.remoteChild.environmentId);
  return { providers, providerEntries: deriveProviderInstanceEntries(providers ?? []) };
}

function LineageRow(props: {
  readonly row: MatterWhisperRow;
  readonly environmentId: EnvironmentId;
  readonly parentThreadId: ThreadId;
  readonly providerEntries: ReadonlyArray<ProviderInstanceEntry>;
  readonly providers: ReadonlyArray<ServerProvider> | undefined;
  readonly stopping: boolean;
  readonly stopDisabled: boolean;
  readonly onStop: (row: MatterWhisperRow) => void;
  readonly presence: MatterPresencePhase;
  readonly onPresenceEnd: (phase: MatterPresencePhase) => void;
}) {
  const gt = useGT();
  const { row, presence, onPresenceEnd } = props;
  const leaving = presence === "exit";
  const provider = props.providers?.find((entry) => entry.instanceId === row.providerInstanceId);
  const driver = matterSubagentDriver(provider?.driver ?? row.driver, row.providerInstanceId);
  const step = useWhisperStep(props.environmentId, row);
  const { navigable, tooltip, triggerProps, onClick } = useOpenLineageRow(
    row,
    props.environmentId,
    props.parentThreadId,
  );
  return (
    <li
      ref={(element) =>
        attachPresenceMotion(
          element,
          presence === "enter" ? "open" : leaving ? "close" : null,
          presence === "enter" ? "mln-row-open" : "mln-row-close",
          presence === "enter" || leaving ? () => onPresenceEnd(presence) : undefined,
          presence === "enter" ? { activeSpan: 2 / 3 } : undefined,
        )
      }
      data-matter-lineage-row
      data-kind={row.kind}
      data-presence={presence === "steady" ? undefined : presence}
      inert={leaving || undefined}
      aria-hidden={leaving || undefined}
      onAnimationEnd={(event) => {
        if (event.target === event.currentTarget && presence !== "steady") {
          onPresenceEnd(presence);
        }
      }}
    >
      <Tooltip>
        <TooltipTrigger
          delay={300}
          render={
            <button
              type="button"
              data-matter-lineage-row-open
              disabled={!navigable}
              {...triggerProps}
              onClick={onClick}
            />
          }
        >
          {row.kind === "subagent" ? (
            <ThreadRelationshipIcon
              driver={driver}
              provider={provider}
              providerEntries={props.providerEntries}
              fallbackIcon={BotIcon}
              status={row.status}
            />
          ) : (
            <TerminalIcon aria-hidden data-matter-lineage-row-glyph />
          )}
          <span data-matter-lineage-row-title>{row.title}</span>
          {row.remoteChild !== null ? <span data-matter-lineage-row-meta>{step}</span> : null}
          <span data-matter-lineage-row-time>
            {row.waitingForAccount ? (
              <T>Queued</T>
            ) : (
              <WhisperRowTimer startedAtMs={row.startedAtMs} />
            )}
          </span>
        </TooltipTrigger>
        {/* Clears the row's Stop button, which shows on the same hover. */}
        <TooltipPopup side="right" sideOffset={32}>
          {tooltip ?? row.title}
        </TooltipPopup>
      </Tooltip>
      {row.stopTarget !== null ? (
        <Tooltip>
          <TooltipTrigger
            render={
              <button
                type="button"
                data-matter-lineage-row-stop
                aria-label={gt`Stop ${{ title: row.title }}`}
                disabled={props.stopDisabled}
                data-stopping={props.stopping || undefined}
                onClick={() => props.onStop(row)}
              />
            }
          >
            <span aria-hidden data-matter-stop-glyph />
          </TooltipTrigger>
          <TooltipPopup side="top">
            <T context="verb, stops one running subagent">Stop</T>
          </TooltipPopup>
        </Tooltip>
      ) : null}
    </li>
  );
}

/** A Claude Cloud run this chat started: opens its session page; only claude.ai can stop it. */
function CloudRunLineageRow({
  run,
  presence,
  onPresenceEnd,
}: {
  readonly run: MatterCloudRun;
  readonly presence: MatterPresencePhase;
  readonly onPresenceEnd: (phase: MatterPresencePhase) => void;
}) {
  const gt = useGT();
  const needsInput = run.waitsOn === "user";
  const leaving = presence === "exit";
  const statusText = needsInput
    ? gt`Needs you`
    : run.waitsOn === "agent"
      ? gt`Waiting on this chat`
      : gt`Running`;
  return (
    <li
      ref={(element) =>
        attachPresenceMotion(
          element,
          presence === "enter" ? "open" : leaving ? "close" : null,
          presence === "enter" ? "mln-row-open" : "mln-row-close",
          presence === "enter" || leaving ? () => onPresenceEnd(presence) : undefined,
          presence === "enter" ? { activeSpan: 2 / 3 } : undefined,
        )
      }
      data-matter-lineage-row
      data-kind="cloud"
      data-state={run.state}
      data-presence={presence === "steady" ? undefined : presence}
      inert={leaving || undefined}
      aria-hidden={leaving || undefined}
      onAnimationEnd={(event) => {
        if (event.target === event.currentTarget && presence !== "steady") {
          onPresenceEnd(presence);
        }
      }}
    >
      <Link
        to="/cloud/$sessionId"
        params={{ sessionId: run.id }}
        search={{ instanceId: run.instanceId }}
        data-matter-lineage-row-open
        aria-label={
          needsInput
            ? gt`${{ title: run.title }}, cloud run, needs you`
            : gt`${{ title: run.title }}, cloud run`
        }
        onClick={() => closeMatterLineagePopover()}
      >
        <CloudMachineIcon aria-hidden data-matter-lineage-row-glyph />
        <span data-matter-lineage-row-title>{run.title}</span>
        <MatterLiveText
          data-matter-lineage-row-meta=""
          data-tone={needsInput ? "needs" : undefined}
          text={statusText}
          live={!needsInput && run.waitsOn !== "agent" && !leaving}
          hold={leaving}
        />
        <span data-matter-lineage-row-time>
          <WhisperRowTimer startedAtMs={Date.parse(run.startedAt)} />
        </span>
      </Link>
    </li>
  );
}

function LineageFooterLink(props: {
  readonly icon: ReactNode;
  readonly label: ReactNode;
  readonly count?: number;
  readonly onClick: () => void;
}) {
  return (
    <button type="button" data-matter-lineage-link onClick={props.onClick}>
      {props.icon}
      <span data-matter-lineage-link-label>{props.label}</span>
      {props.count !== undefined && props.count > 0 ? (
        <span data-matter-lineage-link-count>{props.count}</span>
      ) : null}
      <ChevronRightIcon aria-hidden data-matter-lineage-link-chevron />
    </button>
  );
}

/** Stop for one running row, and Stop all across rows and the parent's background work. */
function useMatterLineageStops(
  props: LineageThreadProps & { readonly rows: ReadonlyArray<MatterWhisperRow> },
) {
  const gt = useGT();
  const interruptTurn = useAtomCommand(threadEnvironment.interruptTurn);
  const canInterrupt = useEnvironmentScope(props.environmentId, AuthOrchestrationOperateScope);
  const [stoppingKeys, setStoppingKeys] = useState<ReadonlySet<string>>(new Set());
  const stopRow = async (row: MatterWhisperRow) => {
    if (row.stopTarget === null || stoppingKeys.has(row.key)) return;
    setStoppingKeys((current) => new Set(current).add(row.key));
    const result = await interruptTurn({
      environmentId: props.environmentId,
      input: row.stopTarget,
    });
    setStoppingKeys((current) => {
      const next = new Set(current);
      next.delete(row.key);
      return next;
    });
    if (result._tag === "Failure") {
      toastManager.add({ type: "error", title: gt`Could not stop subagent` });
    }
  };
  const stoppableRows = props.rows.filter((row) => row.stopTarget !== null);
  const canStopAll =
    canInterrupt &&
    (stoppableRows.length > 0 ||
      (props.backgroundWork.onStop !== null && props.backgroundWork.tasks.length > 0));
  return {
    canInterrupt,
    stoppingKeys,
    stopRow,
    canStopAll,
    stoppingAll: props.backgroundWork.stopping,
    stopAll: () => {
      for (const row of stoppableRows) void stopRow(row);
      if (props.backgroundWork.tasks.length > 0) void props.backgroundWork.onStop?.();
    },
  };
}

function useMatterLineageViewTitle(view: Exclude<MatterLineageView, "main">): string {
  const gt = useGT();
  if (view === "commands") return gt`Terminal`;
  return view === "previous"
    ? gt`Previous agents`
    : view === "sideChats"
      ? gt`Side chats`
      : view === "servers"
        ? gt`Servers`
        : gt`Automations`;
}

/** Previous agents, side chats, servers or automations, reusing the details card's own panels. */
function MatterLineageDrilldown(
  props: Omit<LineageThreadProps, "backgroundWork"> & {
    readonly view: Exclude<MatterLineageView, "main">;
    readonly commands?: MatterBackgroundWork["tasks"] | undefined;
  },
) {
  return (
    <div data-matter-lineage-drilldown>
      {props.view === "previous" || props.view === "sideChats" ? (
        <ThreadRelationshipsPanel
          environmentId={props.environmentId}
          threadId={props.threadId}
          showLineage={props.view === "previous"}
          showSideChats={props.view === "sideChats"}
        />
      ) : props.view === "commands" ? (
        <ul className="divide-y divide-border">
          {props.commands?.map((task) => (
            <li
              key={task.taskId}
              className="p-2 font-mono text-xs whitespace-pre-wrap wrap-anywhere"
            >
              <ShellCommandBlock
                command={commandDisplayText(task.description?.trim() || task.taskId)}
              />
            </li>
          ))}
        </ul>
      ) : props.view === "servers" ? (
        <ThreadServersPanel environmentId={props.environmentId} threadId={props.threadId} />
      ) : (
        <ThreadAutomationsPanel environmentId={props.environmentId} threadId={props.threadId} />
      )}
    </div>
  );
}

/**
 * The frosted Lineage popover body behind the Ribbon's agents button: running rows with Stop and
 * Stop all, servers and automations while they run, and drilldowns into previous agents and side
 * chats, which reuse the details card's own lineage panel.
 */
export function MatterLineagePopoverContent(
  props: LineageThreadProps & {
    readonly view: MatterLineageView;
    readonly model: ReturnType<typeof useMatterLineageModel>;
    readonly serverCount: number;
    readonly automationCount: number;
  },
) {
  const gt = useGT();
  const providersByEnvironment = useEnvironmentProviders();
  const providers = providersByEnvironment.get(props.environmentId);
  const providerEntries = deriveProviderInstanceEntries(providers ?? []);
  const { rows, cloudRuns, previousCount, sideChatCount } = props.model;
  const { canInterrupt, stoppingKeys, stopRow, canStopAll, stopAll, stoppingAll } =
    useMatterLineageStops({ ...props, rows });
  const queuedCount = rows.filter((row) => row.waitingForAccount).length;
  const runningCount = rows.length + cloudRuns.length - queuedCount;
  const needsYouCount = cloudRuns.filter((run) => run.waitsOn === "user").length;
  const drilldownTitle = useMatterLineageViewTitle(props.view === "main" ? "previous" : props.view);
  const lineageEntries = [
    ...cloudRuns.map((run) => ({ kind: "cloud" as const, key: `cloud:${run.id}`, run })),
    ...rows.map((row) => ({ kind: "row" as const, key: `row:${row.key}`, row })),
  ];
  const lineagePresence = useMatterPresence(lineageEntries, (item) => item.key);
  const lineageBaseTitle =
    needsYouCount > 0
      ? gt`Lineage · ${{ needs: needsYouCount }} needs you · ${{ running: runningCount - needsYouCount }} running`
      : runningCount > 0
        ? gt`Lineage · ${{ running: runningCount }} running`
        : gt({ context: "heading of the subagents popover" })`Lineage`;
  const lineageTitle =
    queuedCount > 0
      ? `${lineageBaseTitle} · ${gt`${{ count: queuedCount }} queued`}`
      : lineageBaseTitle;

  if (props.view !== "main") {
    return (
      <div data-matter-lineage data-view={props.view}>
        <div data-matter-lineage-header>
          <button
            type="button"
            data-matter-lineage-back
            aria-label={gt`Back to lineage`}
            onClick={() => setMatterLineageView("main")}
          >
            <ChevronLeftIcon aria-hidden />
            <T context="navigates back to the lineage list">Back</T>
          </button>
          <span data-matter-lineage-title>{drilldownTitle}</span>
        </div>
        <MatterLineageDrilldown
          environmentId={props.environmentId}
          threadId={props.threadId}
          view={props.view}
          commands={props.model.commands}
        />
      </div>
    );
  }

  return (
    <div data-matter-lineage data-view="main">
      <div data-matter-lineage-header>
        <MatterLiveText data-matter-lineage-title="" text={lineageTitle} />
        {rows.length > 0 ? (
          <button
            type="button"
            data-matter-lineage-stop-all
            disabled={!canStopAll || stoppingAll}
            onClick={stopAll}
          >
            <span aria-hidden data-matter-stop-glyph />
            {stoppingAll ? (
              <T>Stopping...</T>
            ) : (
              <T context="verb, stops every running agent">Stop all</T>
            )}
          </button>
        ) : null}
      </div>
      {lineagePresence.entries.length > 0 ? (
        <ul data-matter-lineage-rows aria-label={gt`Running agents`}>
          {lineagePresence.entries.map((entry) =>
            entry.item.kind === "cloud" ? (
              <CloudRunLineageRow
                key={entry.key}
                run={entry.item.run}
                presence={entry.phase}
                onPresenceEnd={(phase) =>
                  phase === "exit"
                    ? lineagePresence.exited(entry.key)
                    : lineagePresence.entered(entry.key)
                }
              />
            ) : (
              <LineageRow
                key={entry.key}
                row={entry.item.row}
                environmentId={props.environmentId}
                parentThreadId={props.threadId}
                {...whisperProviders(
                  entry.item.row,
                  providersByEnvironment,
                  providers,
                  providerEntries,
                )}
                stopping={stoppingKeys.has(entry.item.row.key)}
                stopDisabled={!canInterrupt || stoppingKeys.has(entry.item.row.key)}
                onStop={(target) => void stopRow(target)}
                presence={entry.phase}
                onPresenceEnd={(phase) =>
                  phase === "exit"
                    ? lineagePresence.exited(entry.key)
                    : lineagePresence.entered(entry.key)
                }
              />
            ),
          )}
        </ul>
      ) : (
        <p data-matter-lineage-empty>
          <T>Nothing running right now.</T>
        </p>
      )}
      <div data-matter-lineage-footer>
        <LineageFooterLink
          icon={<HistoryIcon aria-hidden />}
          label={<T>Previous agents</T>}
          count={previousCount}
          onClick={() => setMatterLineageView("previous")}
        />
        <LineageFooterLink
          icon={<MessagesSquareIcon aria-hidden />}
          label={<T>Side chats</T>}
          count={sideChatCount}
          onClick={() => setMatterLineageView("sideChats")}
        />
        {props.model.commands.length > 0 ? (
          <LineageFooterLink
            icon={<TerminalIcon aria-hidden />}
            label={gt`Terminal`}
            count={props.model.commands.length}
            onClick={() => setMatterLineageView("commands")}
          />
        ) : null}
        {props.serverCount > 0 ? (
          <LineageFooterLink
            icon={<MatterServerIcon />}
            label={<T context="running dev servers">Servers</T>}
            count={props.serverCount}
            onClick={() => setMatterLineageView("servers")}
          />
        ) : null}
        {props.automationCount > 0 ? (
          <LineageFooterLink
            icon={<CalendarClockIcon aria-hidden />}
            label={<T>Automations</T>}
            count={props.automationCount}
            onClick={() => setMatterLineageView("automations")}
          />
        ) : null}
      </div>
    </div>
  );
}

function useApprovalVerb(kind: ChildThreadApproval["approval"]["requestKind"]): string {
  const gt = useGT();
  switch (kind) {
    case "command":
      return gt({ context: "a subagent asks to run a command, shown before it" })`wants to run`;
    case "file-read":
      return gt({ context: "a subagent asks to read a file, shown before it" })`wants to read`;
    case "file-change":
      return gt({ context: "a subagent asks to edit a file, shown before it" })`wants to edit`;
    default:
      return gt({ context: "a subagent asks the user something, shown before it" })`asks`;
  }
}

function LiveAgentGlyph(props: {
  readonly row: MatterWhisperRow | null;
  readonly providers: ReadonlyArray<ServerProvider> | undefined;
  readonly providerEntries: ReadonlyArray<ProviderInstanceEntry>;
}) {
  const { row } = props;
  if (row !== null && row.kind !== "subagent") {
    return <TerminalIcon aria-hidden data-matter-live-glyph />;
  }
  const provider =
    row === null
      ? undefined
      : props.providers?.find((entry) => entry.instanceId === row.providerInstanceId);
  return (
    <ThreadRelationshipIcon
      driver={matterSubagentDriver(
        provider?.driver ?? row?.driver,
        row?.providerInstanceId ?? null,
      )}
      provider={provider}
      providerEntries={props.providerEntries}
      fallbackIcon={BotIcon}
      status={row?.status ?? null}
    />
  );
}

function LiveApprovalDetail({ detail }: { readonly detail: string }) {
  const gt = useGT();
  const detailId = useId();
  const [expanded, setExpanded] = useState(false);
  const { parts, hiddenLength } = approvalTextParts(detail, {
    length: 512,
    namedRuns: 32,
    tailLength: 0,
    tailNamedRuns: 0,
  });
  return (
    <div data-matter-live-line-detail>
      <button
        type="button"
        data-matter-live-line-command
        aria-expanded={expanded}
        aria-controls={detailId}
        aria-description={expanded ? undefined : gt`Show details`}
        onClick={() => setExpanded((open) => !open)}
      >
        {expanded ? (
          <>
            {gt`Hide details`}
            <ChevronUpIcon aria-hidden data-matter-live-chevron />
          </>
        ) : (
          <>
            <code>
              {parts.map((part) => part.text).join("")}
              {hiddenLength > 0 ? "…" : null}
            </code>
            <ChevronDownIcon aria-hidden data-matter-live-chevron />
          </>
        )}
      </button>
      <div id={detailId} hidden={!expanded}>
        {expanded ? <ApprovalText text={detail} /> : null}
      </div>
    </div>
  );
}

/** A child waiting on an approval: its line turns amber and takes the decision inline. */
function LiveApprovalLine(props: {
  readonly entry: ChildThreadApproval;
  readonly row: MatterWhisperRow | null;
  readonly providers: ReadonlyArray<ServerProvider> | undefined;
  readonly providerEntries: ReadonlyArray<ProviderInstanceEntry>;
  readonly presence: MatterPresencePhase;
  readonly onPresenceEnd: (phase: MatterPresencePhase) => void;
  readonly ghost?: boolean;
}) {
  const { entry, presence, onPresenceEnd } = props;
  const { approval } = entry;
  const leaving = presence === "exit";
  const isGhost = leaving || props.ghost === true;
  const gt = useGT();
  const messages = useMessages();
  const canRespond = useEnvironmentScope(entry.thread.environmentId, AuthOrchestrationOperateScope);
  const respond = useAtomCommand(threadEnvironment.respondToApproval, { reportFailure: false });
  const [responding, setResponding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const verb = useApprovalVerb(approval.requestKind);
  const detail = approval.detail || approval.requestKind;
  const title = props.row?.title ?? entry.title;
  const notes = [
    approval.appName,
    approval.reason,
    approval.fullAccessOverride
      ? fullAccessOverrideExplanation(approval.fullAccessOverride, messages)
      : undefined,
  ].filter((note): note is string => note !== undefined && note.length > 0);
  return (
    <li
      ref={(element) =>
        attachPresenceMotion(
          element,
          presence === "enter" ? "open" : leaving ? "close" : null,
          presence === "enter" ? "mlr-line-open" : "mlr-line-close",
          presence === "enter" || leaving ? () => onPresenceEnd(presence) : undefined,
          presence === "enter" ? { activeSpan: 2 / 3 } : undefined,
        )
      }
      data-matter-live-item=""
      data-matter-live-line={isGhost ? undefined : ""}
      data-kind="approval"
      data-needs=""
      data-request-id={approval.requestId}
      data-presence={presence === "steady" ? undefined : presence}
      data-matter-height-self={presence === "steady" ? undefined : ""}
      inert={leaving || undefined}
      aria-hidden={leaving || undefined}
      aria-label={isGhost ? undefined : gt`Approval from ${{ title }}`}
      onAnimationEnd={(event) => {
        if (event.target === event.currentTarget && presence !== "steady") {
          onPresenceEnd(presence);
        }
      }}
    >
      <div data-matter-live-clip="">
        <div data-matter-live-approval-body="">
          <div data-matter-live-approval-header>
            <LiveAgentGlyph
              row={props.row}
              providers={props.providers}
              providerEntries={props.providerEntries}
            />
            <div>
              <span data-matter-live-line-title>{title}</span>{" "}
              <span data-matter-live-line-ask>
                {approval.pushHooks ? messages(PUSH_HOOKS_APPROVAL_QUESTION) : verb}
              </span>
            </div>
          </div>
          {approval.pushHooks ? (
            <PushHooksApprovalDetails pushHooks={approval.pushHooks} />
          ) : (
            <LiveApprovalDetail detail={detail} />
          )}
          {approval.responseCapability !== "live" || notes.length > 0 || error !== null ? (
            <div data-matter-live-line-notes>
              {approval.responseCapability !== "live" ? (
                <p data-tone="needs">
                  <T>Provider process is gone. Interrupt or restart the child thread to respond.</T>
                </p>
              ) : null}
              {notes.map((note) => (
                <p key={note}>{note}</p>
              ))}
              {error !== null ? (
                <p role="alert" data-tone="error">
                  {error}
                </p>
              ) : null}
            </div>
          ) : null}
          <div data-matter-live-approval-footer>
            {props.row?.remoteChild ? (
              <span data-matter-live-host>
                <T>
                  on <Var>{props.row.remoteChild.label}</Var>
                </T>
              </span>
            ) : null}
            <div data-matter-live-line-actions>
              <ComposerPendingApprovalActions
                environmentId={entry.thread.environmentId}
                requestId={approval.requestId}
                isResponding={responding}
                canRespond={approval.responseCapability === "live"}
                disabled={!canRespond}
                options={approval.options}
                onRespondToApproval={async (requestId, decision) => {
                  if (!canRespond || responding) return;
                  setResponding(true);
                  setError(null);
                  const result = await respond({
                    environmentId: entry.thread.environmentId,
                    input: { threadId: entry.thread.threadId, requestId, decision },
                  });
                  if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
                    const failure = squashAtomCommandFailure(result);
                    setError(
                      failure instanceof Error
                        ? failure.message
                        : gt`Failed to submit approval decision.`,
                    );
                  }
                  setResponding(false);
                  return result;
                }}
              />
            </div>
          </div>
        </div>
      </div>
    </li>
  );
}

/** A child waiting on a question: its line turns amber and points to the composer that answers it. */
function LiveQuestionLine(props: {
  readonly entry: ChildThreadUserInput;
  readonly row: MatterWhisperRow | null;
  readonly providers: ReadonlyArray<ServerProvider> | undefined;
  readonly providerEntries: ReadonlyArray<ProviderInstanceEntry>;
  readonly presence: MatterPresencePhase;
  readonly onPresenceEnd: (phase: MatterPresencePhase) => void;
  readonly ghost?: boolean;
}) {
  const gt = useGT();
  const { presence, onPresenceEnd } = props;
  const leaving = presence === "exit";
  const isGhost = leaving || props.ghost === true;
  const title = props.row?.title ?? props.entry.title;
  const question = props.entry.userInput.questions[0]?.question.replace(/\s+/gu, " ").trim();
  return (
    <li
      ref={(element) =>
        attachPresenceMotion(
          element,
          presence === "enter" ? "open" : leaving ? "close" : null,
          presence === "enter" ? "mlr-line-open" : "mlr-line-close",
          presence === "enter" || leaving ? () => onPresenceEnd(presence) : undefined,
          presence === "enter" ? { activeSpan: 2 / 3 } : undefined,
        )
      }
      data-matter-live-item=""
      data-matter-live-line={isGhost ? undefined : ""}
      data-needs=""
      data-presence={presence === "steady" ? undefined : presence}
      data-matter-height-self={presence === "steady" ? undefined : ""}
      inert={leaving || undefined}
      aria-hidden={leaving || undefined}
      aria-label={isGhost ? undefined : gt`Question from ${{ title }}`}
      onAnimationEnd={(event) => {
        if (event.target === event.currentTarget && presence !== "steady") {
          onPresenceEnd(presence);
        }
      }}
    >
      <div data-matter-live-clip="">
        <div data-matter-live-line-main>
          <LiveAgentGlyph
            row={props.row}
            providers={props.providers}
            providerEntries={props.providerEntries}
          />
          <span data-matter-live-line-title>{title}</span>
          <span data-matter-live-line-ask>
            {gt({ context: "a subagent asks the user something, shown before it" })`asks`}
          </span>
          {question ? <span data-matter-live-line-step>{question}</span> : null}
          <span data-matter-live-line-actions data-tone="needs">
            <T>Answer below</T>
          </span>
        </div>
      </div>
    </li>
  );
}

function useWhisperStep(environmentId: EnvironmentId, row: MatterWhisperRow | undefined) {
  const step = useMatterLiveActivity(
    row && !row.waitingForAccount
      ? (row.remoteChild ??
          (row.childThreadId ? scopeThreadRef(environmentId, row.childThreadId) : null))
      : null,
    row?.title,
  );
  const gt = useGT();
  const phrase = step ?? row?.step ?? null;
  return row?.remoteChild
    ? phrase
      ? [phrase, row.remoteChild.label].join(" · ")
      : gt`on ${{ environment: row.remoteChild.label }}`
    : phrase;
}

function LiveLine(props: {
  readonly row: MatterWhisperRow;
  readonly environmentId: EnvironmentId;
  readonly parentThreadId: ThreadId;
  readonly providers: ReadonlyArray<ServerProvider> | undefined;
  readonly providerEntries: ReadonlyArray<ProviderInstanceEntry>;
  readonly stopping: boolean;
  readonly stopDisabled: boolean;
  readonly onStop: (row: MatterWhisperRow) => void;
  readonly presence: MatterPresencePhase;
  readonly onPresenceEnd: (phase: MatterPresencePhase) => void;
  readonly ghost?: boolean;
}) {
  const gt = useGT();
  const { row, presence, onPresenceEnd } = props;
  const step = useWhisperStep(props.environmentId, row);
  const leaving = presence === "exit";
  const isGhost = leaving || props.ghost === true;
  const { navigable, tooltip, triggerProps, onClick } = useOpenLineageRow(
    row,
    props.environmentId,
    props.parentThreadId,
  );
  return (
    <li
      ref={(element) =>
        attachPresenceMotion(
          element,
          presence === "enter" ? "open" : leaving ? "close" : null,
          presence === "enter" ? "mlr-line-open" : "mlr-line-close",
          presence === "enter" || leaving ? () => onPresenceEnd(presence) : undefined,
          presence === "enter" ? { activeSpan: 2 / 3 } : undefined,
        )
      }
      data-matter-live-item=""
      data-matter-live-line={isGhost ? undefined : ""}
      data-kind={row.kind}
      data-presence={presence === "steady" ? undefined : presence}
      data-matter-height-self={presence === "steady" ? undefined : ""}
      inert={leaving || undefined}
      aria-hidden={leaving || undefined}
      onAnimationEnd={(event) => {
        if (event.target === event.currentTarget && presence !== "steady") {
          onPresenceEnd(presence);
        }
      }}
    >
      <div data-matter-live-clip="">
        <div data-matter-live-line-main>
          <Tooltip>
            <TooltipTrigger
              render={
                <button
                  type="button"
                  data-matter-live-line-open
                  aria-description={tooltip}
                  disabled={!navigable}
                  {...triggerProps}
                  onClick={onClick}
                />
              }
            >
              <LiveAgentGlyph
                row={row}
                providers={props.providers}
                providerEntries={props.providerEntries}
              />
              <span data-matter-live-line-title>{row.title}</span>
              {step !== null ? (
                <>
                  <span className="sr-only">{step}</span>
                  <MatterStatusText
                    data-matter-live-line-step=""
                    text={step}
                    live={!row.remoteChild && !row.waitingForAccount && !isGhost}
                    hold={isGhost}
                    band
                  />
                </>
              ) : null}
              <span data-matter-live-line-time>
                {row.waitingForAccount ? (
                  <T>Queued</T>
                ) : (
                  <WhisperRowTimer startedAtMs={row.startedAtMs} />
                )}
              </span>
            </TooltipTrigger>
            <TooltipPopup>{tooltip ?? row.title}</TooltipPopup>
          </Tooltip>
          {row.stopTarget !== null ? (
            <Tooltip>
              <TooltipTrigger
                render={
                  <button
                    type="button"
                    data-matter-live-line-stop
                    aria-label={gt`Stop ${{ title: row.title }}`}
                    disabled={props.stopDisabled}
                    data-stopping={props.stopping || undefined}
                    onClick={() => props.onStop(row)}
                  />
                }
              >
                <span aria-hidden data-matter-stop-glyph />
              </TooltipTrigger>
              <TooltipPopup side="top">
                <T context="verb, stops one running subagent">Stop</T>
              </TooltipPopup>
            </Tooltip>
          ) : (
            <span aria-hidden data-matter-live-line-stop-slot />
          )}
        </div>
      </div>
    </li>
  );
}

function LiveCloudLine({
  run,
  presence,
  onPresenceEnd,
  ghost,
}: {
  readonly run: MatterCloudRun;
  readonly presence: MatterPresencePhase;
  readonly onPresenceEnd: (phase: MatterPresencePhase) => void;
  readonly ghost?: boolean;
}) {
  const gt = useGT();
  const needsInput = run.waitsOn === "user";
  const leaving = presence === "exit";
  const isGhost = leaving || ghost === true;
  const stepText = needsInput
    ? gt`Needs you`
    : run.waitsOn === "agent"
      ? gt`Waiting on this chat`
      : gt`Running`;
  return (
    <li
      ref={(element) =>
        attachPresenceMotion(
          element,
          presence === "enter" ? "open" : leaving ? "close" : null,
          presence === "enter" ? "mlr-line-open" : "mlr-line-close",
          presence === "enter" || leaving ? () => onPresenceEnd(presence) : undefined,
          presence === "enter" ? { activeSpan: 2 / 3 } : undefined,
        )
      }
      data-matter-live-item=""
      data-matter-live-line={isGhost ? undefined : ""}
      data-kind="cloud"
      data-state={run.state}
      data-presence={presence === "steady" ? undefined : presence}
      data-matter-height-self={presence === "steady" ? undefined : ""}
      inert={leaving || undefined}
      aria-hidden={leaving || undefined}
      onAnimationEnd={(event) => {
        if (event.target === event.currentTarget && presence !== "steady") {
          onPresenceEnd(presence);
        }
      }}
    >
      <div data-matter-live-clip="">
        <div data-matter-live-line-main>
          <Link
            to="/cloud/$sessionId"
            params={{ sessionId: run.id }}
            search={{ instanceId: run.instanceId }}
            data-matter-live-line-open
            aria-label={
              needsInput
                ? gt`${{ title: run.title }}, cloud run, needs you`
                : gt`${{ title: run.title }}, cloud run`
            }
            onClick={() => closeMatterLineagePopover()}
          >
            <CloudMachineIcon aria-hidden data-matter-live-glyph />
            <span data-matter-live-line-title>{run.title}</span>
            <MatterStatusText
              data-matter-live-line-step=""
              data-tone={needsInput ? "needs" : undefined}
              text={stepText}
              live={!needsInput && run.waitsOn !== "agent" && !isGhost}
              hold={isGhost}
              band
            />
            <span data-matter-live-line-time>
              <WhisperRowTimer startedAtMs={Date.parse(run.startedAt)} />
            </span>
          </Link>
          <span aria-hidden data-matter-live-line-stop-slot />
        </div>
      </div>
    </li>
  );
}

/** A footer link that opens one of the details card's panels in a kit popover above it. */
function LiveFooterDrill(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly threadKey: string;
  readonly view: Exclude<MatterLineageView, "main">;
  readonly commands?: MatterBackgroundWork["tasks"] | undefined;
  readonly children: ReactNode;
  readonly label: string;
  readonly tone?: "server";
}) {
  const popover = useMatterLineagePopover();
  const title = useMatterLineageViewTitle(props.view);
  const open =
    popover.threadKey === props.threadKey &&
    popover.anchor === "pill" &&
    popover.view === props.view;
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (next) openMatterLineagePopover(props.threadKey, "pill", props.view);
        else setMatterLineageView("main");
      }}
    >
      <PopoverTrigger
        render={
          <button
            type="button"
            data-matter-live-footer-link
            data-tone={props.tone}
            aria-label={props.label}
          />
        }
      >
        {props.children}
      </PopoverTrigger>
      <PopoverPopup side="top" align="start" sideOffset={6} padding="none">
        {open ? (
          <div data-matter-lineage data-view={props.view}>
            <div data-matter-lineage-header>
              <span data-matter-lineage-title>{title}</span>
            </div>
            <MatterLineageDrilldown
              environmentId={props.environmentId}
              threadId={props.threadId}
              view={props.view}
              commands={props.commands}
            />
          </div>
        ) : null}
      </PopoverPopup>
    </Popover>
  );
}

/**
 * The Whisper Pill: a live row at the top of the composer shelf while work runs, else nothing.
 * A child's approval forces it open and is answered on its line, so ChatView hides upstream's
 * approval cards while it is mounted.
 */
/** Runs during which the lead may update its asks, so the ledger is read again every few seconds. */
const MATTER_ASKS_LIVE_RUN: ReadonlySet<string> = new Set([
  "preparing",
  "queued",
  "starting",
  "running",
  "waiting",
]);

type OpenLineItem =
  | { readonly kind: "approval"; readonly key: string; readonly entry: ChildThreadApproval }
  | { readonly kind: "question"; readonly key: string; readonly entry: ChildThreadUserInput }
  | { readonly kind: "cloud"; readonly key: string; readonly run: MatterCloudRun }
  | { readonly kind: "row"; readonly key: string; readonly row: MatterWhisperRow };

function WhisperOpenLines(props: {
  readonly items: ReadonlyArray<OpenLineItem>;
  readonly requestRows: ReadonlyMap<string, MatterWhisperRow>;
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly providersByEnvironment: ReadonlyMap<EnvironmentId, ReadonlyArray<ServerProvider>>;
  readonly providers: ReadonlyArray<ServerProvider> | undefined;
  readonly providerEntries: ReadonlyArray<ProviderInstanceEntry>;
  readonly stoppingKeys: ReadonlySet<string>;
  readonly canInterrupt: boolean;
  readonly onStop: (row: MatterWhisperRow) => void;
  readonly ghost: boolean;
}) {
  const gt = useGT();
  const presence = useMatterPresence(props.items, (item) => item.key);
  if (presence.entries.length === 0) return null;
  return (
    <ul data-matter-live-lines aria-label={gt`Running agents`}>
      {presence.entries.map((entry) => {
        const onPresenceEnd = (phase: MatterPresencePhase) =>
          phase === "exit" ? presence.exited(entry.key) : presence.entered(entry.key);
        const item = entry.item;
        if (item.kind === "approval") {
          return (
            <LiveApprovalLine
              key={entry.key}
              entry={item.entry}
              row={props.requestRows.get(scopedThreadKey(item.entry.thread)) ?? null}
              providers={props.providersByEnvironment.get(item.entry.thread.environmentId)}
              providerEntries={
                item.entry.thread.environmentId === props.environmentId
                  ? props.providerEntries
                  : deriveProviderInstanceEntries(
                      props.providersByEnvironment.get(item.entry.thread.environmentId) ?? [],
                    )
              }
              presence={entry.phase}
              onPresenceEnd={onPresenceEnd}
              ghost={props.ghost}
            />
          );
        }
        if (item.kind === "question") {
          return (
            <LiveQuestionLine
              key={entry.key}
              entry={item.entry}
              row={props.requestRows.get(scopedThreadKey(item.entry.thread)) ?? null}
              providers={props.providers}
              providerEntries={props.providerEntries}
              presence={entry.phase}
              onPresenceEnd={onPresenceEnd}
              ghost={props.ghost}
            />
          );
        }
        if (item.kind === "cloud") {
          return (
            <LiveCloudLine
              key={entry.key}
              run={item.run}
              presence={entry.phase}
              onPresenceEnd={onPresenceEnd}
              ghost={props.ghost}
            />
          );
        }
        return (
          <LiveLine
            key={entry.key}
            row={item.row}
            environmentId={props.environmentId}
            parentThreadId={props.threadId}
            {...whisperProviders(
              item.row,
              props.providersByEnvironment,
              props.providers,
              props.providerEntries,
            )}
            stopping={props.stoppingKeys.has(item.row.key)}
            stopDisabled={!props.canInterrupt || props.stoppingKeys.has(item.row.key)}
            onStop={props.onStop}
            presence={entry.phase}
            onPresenceEnd={onPresenceEnd}
            ghost={props.ghost}
          />
        );
      })}
    </ul>
  );
}

interface WhisperPillSnapshot {
  readonly fingerprint: string;
  readonly threadKey: string;
  readonly expanded: boolean;
  readonly forcedOpen: boolean;
  readonly label: string;
  readonly countPrimary: string;
  readonly countTail: string;
  readonly needsYouCount: number;
  readonly asksLabel: string;
  readonly openAsks: number;
  readonly runningCount: number;
  readonly oldest: number | null;
  readonly servers: ReadonlyArray<{ readonly port: number }>;
  readonly serverLabel: string;
  readonly agentsOnly: boolean;
  readonly leadTitle: string;
  readonly leadStep: string | null;
  readonly leadStepTone: "needs" | undefined;
  readonly leadStepLive: boolean;
  readonly hasLead: boolean;
  readonly avatars: ReadonlyArray<{ readonly row: MatterWhisperRow; readonly zIndex: number }>;
  readonly cloudRuns: ReadonlyArray<MatterCloudRun>;
  readonly openLineItems: ReadonlyArray<OpenLineItem>;
  readonly requestRows: ReadonlyMap<string, MatterWhisperRow>;
  readonly askGroups: ReturnType<typeof groupMatterAsks> | null;
  readonly rows: ReadonlyArray<MatterWhisperRow>;
  readonly commands: MatterBackgroundWork["tasks"];
  readonly previousCount: number;
  readonly sideChatCount: number;
  readonly automationsBound: number;
}

export function MatterWhisperPill(props: LineageThreadProps) {
  const gt = useGT();
  const model = useMatterLineageModel(props);
  const servers = useThreadDiscoveredPorts({
    environmentId: props.environmentId,
    threadId: props.threadId,
  });
  const automations = useMatterThreadAutomationCounts(props.environmentId, props.threadId);
  const approvals = useAtomValue(childThreadApprovalsAtom(model.ref));
  // Answered in the composer below, so they mark their line but don't force the row open.
  const questions = useMatterChildQuestions(props.environmentId, props.threadId);
  const providersByEnvironment = useEnvironmentProviders();
  const providers = providersByEnvironment.get(props.environmentId);
  const providerEntries = deriveProviderInstanceEntries(providers ?? []);
  const popover = useMatterLineagePopover();
  const scrollPosition = useRef(0);
  const { rows, cloudRuns, previousCount, sideChatCount } = model;
  const stops = useMatterLineageStops({ ...props, rows });
  const latestRun = useQuietThreadShell(model.ref)?.latestRun ?? null;
  useMatterCloudRunNudge(model.threadKey, matterCloudRunNudgeKey(latestRun));
  const orchestrator = useMatterOrchestratorThread(model.ref, {
    refreshKey: matterCloudRunNudgeKey(latestRun),
    live: latestRun !== null && MATTER_ASKS_LIVE_RUN.has(latestRun.status),
  });
  const askGroups = orchestrator?.enabled === true ? groupMatterAsks(orchestrator.asks) : null;
  const openAsks = askGroups?.open.length ?? 0;
  const runningCount = rows.length + cloudRuns.length;
  const active =
    openAsks > 0 ||
    approvals.length > 0 ||
    questions.length > 0 ||
    isMatterWhisperActive({
      rowCount: runningCount,
      serverCount: servers.length,
      runningAutomationCount: automations.running,
    });
  const open = popover.threadKey === model.threadKey && popover.anchor === "pill";
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears the external lineage store when the row goes idle so a future run never mounts it open unasked
  useLayoutEffect(() => {
    if (!active && open) closeMatterLineagePopover();
  }, [active, open]);

  const expanded = open || approvals.length > 0;
  const agents = rows.filter((row) => row.kind === "subagent");
  const agentsOnly =
    !expanded && (agents.length > 0 || cloudRuns.length > 0 || questions.length > 0);
  const visibleRows = agentsOnly ? agents : rows;
  const firstStep = useWhisperStep(props.environmentId, visibleRows[0]);
  let activeSnapshot: WhisperPillSnapshot | null = null;
  if (active) {
    const forcedOpen = approvals.length > 0;
    const oldest = [
      oldestMatterWhisperStart(visibleRows),
      ...cloudRuns.map((run) => Date.parse(run.startedAt)),
    ]
      .filter((start): start is number => start !== null && Number.isFinite(start))
      .reduce<number | null>((min, start) => (min === null || start < min ? start : min), null);
    const needsYouCount =
      approvals.length +
      new Set(questions.map((entry) => entry.thread.threadId)).size +
      cloudRuns.filter((run) => run.waitsOn === "user").length;
    const requested = new Set([
      ...approvals.map((entry) => scopedThreadKey(entry.thread)),
      ...questions.map((entry) => scopedThreadKey(entry.thread)),
    ]);
    const requestRows = new Map<string, MatterWhisperRow>();
    const linesWithoutApproval =
      requested.size === 0
        ? visibleRows
        : visibleRows.filter((row) => {
            const child =
              row.remoteChild ??
              (row.childThreadId === null
                ? null
                : scopeThreadRef(props.environmentId, row.childThreadId));
            if (child === null) return true;
            const key = scopedThreadKey(child);
            if (!requested.has(key)) return true;
            requestRows.set(key, row);
            return false;
          });
    const queuedCount = linesWithoutApproval.filter((row) => row.waitingForAccount).length;
    const othersRunning =
      linesWithoutApproval.length -
      queuedCount +
      cloudRuns.filter((run) => run.waitsOn !== "user").length;
    const serverLabel =
      servers.length > 0
        ? gt`Servers on ports ${{ ports: servers.map((server) => server.port).join(", ") }}`
        : "";
    const activeLabel =
      needsYouCount > 0
        ? othersRunning > 0
          ? gt`${{ needs: needsYouCount }} needs you · ${{ running: othersRunning }} running`
          : gt`${{ count: needsYouCount }} needs you`
        : runningCount > 0
          ? othersRunning > 0
            ? gt`${{ count: othersRunning }} running`
            : ""
          : servers.length > 0
            ? gt`${plural(
                { count: servers.length },
                {
                  one: part`${{ count: servers.length }} server`,
                  other: part`${{ count: servers.length }} servers`,
                },
              )}`
            : gt`${plural(
                { count: automations.running },
                {
                  one: part`${{ count: automations.running }} automation`,
                  other: part`${{ count: automations.running }} automations`,
                },
              )} running`;
    const queuedLabel = queuedCount > 0 ? gt`${{ count: queuedCount }} queued` : "";
    const asksLabel =
      openAsks > 0
        ? gt`${plural(
            { count: openAsks },
            {
              one: part`${{ count: openAsks }} open ask`,
              other: part`${{ count: openAsks }} open asks`,
            },
          )}`
        : "";
    const label = [activeLabel, queuedLabel, asksLabel].filter(Boolean).join(" · ");
    const countPrimary = needsYouCount > 0 ? gt`${{ count: needsYouCount }} needs you` : label;
    const countTail =
      needsYouCount > 0
        ? [othersRunning > 0 ? gt`${{ count: othersRunning }} running` : "", queuedLabel]
            .filter(Boolean)
            .join(" · ")
        : "";
    const cloudLead =
      cloudRuns.find((run) => run.waitsOn === "user") ??
      (visibleRows.length === 0 ? cloudRuns[0] : undefined);
    const questionLead = questions[0];
    const lead =
      cloudLead === undefined && questionLead === undefined ? (visibleRows[0] ?? null) : null;
    const hasLead = questionLead !== undefined || lead !== null || cloudLead !== undefined;
    const leadTitle =
      questionLead !== undefined
        ? questionLead.title
        : lead !== null
          ? lead.title
          : cloudLead !== undefined
            ? cloudLead.title
            : label;
    const leadStep =
      questionLead !== undefined
        ? gt`Asks you`
        : lead !== null
          ? firstStep
          : cloudLead !== undefined
            ? cloudLead.waitsOn === "user"
              ? gt`Needs you`
              : cloudLead.waitsOn === "agent"
                ? gt`Waiting on this chat`
                : gt`Running`
            : null;
    const leadStepTone: "needs" | undefined =
      questionLead !== undefined || (cloudLead !== undefined && cloudLead.waitsOn === "user")
        ? "needs"
        : undefined;
    const leadStepLive =
      lead !== null
        ? firstStep !== null && !lead.waitingForAccount
        : cloudLead !== undefined
          ? cloudLead.waitsOn === null
          : false;
    const avatars = stackMatterWhisperAvatars(
      uniqueMatterWhisperAgents(visibleRows, (row) =>
        row.kind === "subagent"
          ? (matterSubagentDriver(
              providersByEnvironment
                .get(row.remoteChild?.environmentId ?? props.environmentId)
                ?.find((entry) => entry.instanceId === row.providerInstanceId)?.driver ??
                row.driver,
              row.providerInstanceId,
            ) ?? "agent")
          : "command",
      ),
    );
    const openLineItems: OpenLineItem[] = [
      ...approvals.map((entry) => ({
        kind: "approval" as const,
        key: JSON.stringify([
          "approval",
          entry.thread.environmentId,
          entry.thread.threadId,
          entry.approval.requestId,
        ]),
        entry,
      })),
      ...questions.map((entry) => ({
        kind: "question" as const,
        key: JSON.stringify(["question", entry.thread.threadId, entry.userInput.requestId]),
        entry,
      })),
      ...cloudRuns.map((run) => ({ kind: "cloud" as const, key: `cloud:${run.id}`, run })),
      ...linesWithoutApproval.map((row) => ({ kind: "row" as const, key: `row:${row.key}`, row })),
    ];
    activeSnapshot = {
      fingerprint: [
        model.threadKey,
        expanded ? "1" : "0",
        forcedOpen ? "1" : "0",
        label,
        leadTitle,
        leadStep ?? "",
        leadStepTone ?? "",
        leadStepLive ? "1" : "0",
        String(openAsks),
        String(previousCount),
        String(sideChatCount),
        String(automations.bound),
        servers.map((server) => server.port).join(","),
        openLineItems.map((item) => item.key).join("|"),
        rows
          .map(
            (row) => `${row.key}:${row.title}:${row.step ?? ""}:${row.waitingForAccount ? 1 : 0}`,
          )
          .join("|"),
        cloudRuns.map((run) => `${run.id}:${run.state}:${run.waitsOn ?? ""}`).join("|"),
      ].join("\0"),
      threadKey: model.threadKey,
      expanded,
      forcedOpen,
      label,
      countPrimary,
      countTail,
      needsYouCount,
      asksLabel,
      openAsks,
      runningCount,
      oldest,
      servers,
      serverLabel,
      agentsOnly,
      leadTitle,
      leadStep,
      leadStepTone,
      leadStepLive,
      hasLead,
      avatars,
      cloudRuns,
      openLineItems,
      requestRows,
      askGroups,
      rows,
      commands: model.commands,
      previousCount,
      sideChatCount,
      automationsBound: automations.bound,
    };
  }

  const [saved, setSaved] = useState<WhisperPillSnapshot | null>(activeSnapshot);
  const [crossfade, setCrossfade] = useState<{
    readonly seq: number;
    readonly leaving: WhisperPillSnapshot;
  } | null>(null);
  if (activeSnapshot !== null) {
    if (
      saved !== null &&
      saved.threadKey === activeSnapshot.threadKey &&
      saved.expanded !== activeSnapshot.expanded
    ) {
      setCrossfade({ seq: (crossfade?.seq ?? 0) + 1, leaving: saved });
      setSaved(activeSnapshot);
    } else if (saved?.fingerprint !== activeSnapshot.fingerprint) {
      setSaved(activeSnapshot);
    }
  } else if (crossfade !== null) {
    setCrossfade(null);
  }
  const pillPresence = useMatterPresence(
    activeSnapshot !== null ? [activeSnapshot] : [],
    () => "pill",
  );
  const entry = pillPresence.entries[0];
  if (entry === undefined) return null;
  const phase = entry.phase;
  const leaving = phase === "exit";
  const shown = leaving ? (saved ?? entry.item) : entry.item;

  const renderLabelView = (data: WhisperPillSnapshot, hold: boolean) => (
    <>
      <MatterLiveText
        data-tone={data.needsYouCount > 0 ? "needs" : undefined}
        text={data.countPrimary}
        hold={hold}
      />
      {data.countTail ? (
        <>
          {" · "}
          <MatterLiveText text={data.countTail} hold={hold} />
        </>
      ) : null}
    </>
  );

  const renderTimer = (oldest: number | null) =>
    oldest !== null ? (
      <span data-matter-live-timer>
        <WhisperRowTimer startedAtMs={oldest} />
      </span>
    ) : null;

  const renderServerChip = (list: ReadonlyArray<{ readonly port: number }>) =>
    list.length > 0 ? (
      <span data-matter-live-server>
        <MatterServerIcon />
        <span>:{list[0]!.port}</span>
        {list.length > 1 ? <span>+{list.length - 1}</span> : null}
      </span>
    ) : null;

  const renderFolded = (data: WhisperPillSnapshot, ghost: boolean) => {
    const serverChip = renderServerChip(data.servers);
    const content = (
      <>
        {data.avatars.length > 0 || data.cloudRuns.length > 0 ? (
          <span data-matter-whisper-avatars aria-hidden>
            {data.avatars.map(({ row, zIndex }) => {
              const provider = providersByEnvironment
                .get(row.remoteChild?.environmentId ?? props.environmentId)
                ?.find((candidate) => candidate.instanceId === row.providerInstanceId);
              const driver =
                row.kind === "subagent"
                  ? matterSubagentDriver(provider?.driver ?? row.driver, row.providerInstanceId)
                  : null;
              return (
                <span key={row.key} data-matter-whisper-avatar style={{ zIndex }}>
                  {driver ? (
                    <ProviderInstanceIcon
                      driverKind={driver}
                      displayName={provider?.displayName ?? driver}
                      acpRegistryIconUrl={provider?.iconUrl}
                      showBadge={false}
                      size="compact"
                    />
                  ) : row.kind === "subagent" ? (
                    <BotIcon />
                  ) : (
                    <TerminalIcon />
                  )}
                </span>
              );
            })}
            {data.cloudRuns.length > 0 ? (
              <span
                data-matter-whisper-avatar
                data-cloud=""
                data-needs={data.cloudRuns.some((run) => run.waitsOn === "user") || undefined}
                style={{ zIndex: 0 }}
              >
                <CloudMachineIcon />
              </span>
            ) : null}
          </span>
        ) : null}
        <span data-matter-live-lead aria-hidden>
          <MatterLiveText data-matter-live-line-title="" text={data.leadTitle} hold={ghost} />
          {data.leadStep !== null ? (
            <MatterStatusText
              // Another agent's step never waits its turn under this one's title.
              key={data.leadTitle}
              data-matter-live-line-step=""
              data-tone={data.leadStepTone}
              text={data.leadStep}
              live={data.leadStepLive && !ghost}
              hold={ghost}
              band
            />
          ) : null}
        </span>
        {!data.agentsOnly && serverChip ? (
          <>
            {serverChip}
            {ghost ? null : <span className="sr-only">{data.serverLabel}</span>}
          </>
        ) : null}
        {data.runningCount > 0 ? (
          <span data-matter-live-count aria-hidden>
            {renderLabelView(data, ghost)}
          </span>
        ) : null}
        {data.openAsks > 0 && data.hasLead ? (
          <MatterLiveText data-matter-live-asks="" aria-hidden text={data.asksLabel} hold={ghost} />
        ) : null}
        {renderTimer(data.oldest)}
        <ChevronUpIcon aria-hidden data-matter-live-chevron />
      </>
    );
    if (ghost) return <div data-matter-live-toggle>{content}</div>;
    return (
      <button
        type="button"
        data-matter-live-toggle
        aria-expanded={false}
        aria-label={gt`Lineage: ${{ label: data.label }}`}
        onClick={(event) =>
          toggleMatterWhisper(event.currentTarget, () =>
            openMatterLineagePopover(data.threadKey, "pill"),
          )
        }
      >
        {content}
      </button>
    );
  };

  const renderOpen = (data: WhisperPillSnapshot, ghost: boolean) => {
    const serverChip = renderServerChip(data.servers);
    const headContent = (
      <>
        <span data-matter-live-count>{renderLabelView(data, ghost)}</span>
        {renderTimer(data.oldest)}
      </>
    );
    return (
      <>
        {data.forcedOpen || ghost ? (
          <div data-matter-live-head data-matter-live-toggle={data.forcedOpen ? undefined : ""}>
            {headContent}
            {data.forcedOpen ? null : <ChevronDownIcon aria-hidden data-matter-live-chevron />}
          </div>
        ) : (
          <button
            type="button"
            data-matter-live-toggle
            data-matter-live-head
            aria-expanded
            aria-label={gt`Lineage: ${{ label: data.label }}`}
            onClick={(event) => toggleMatterWhisper(event.currentTarget, closeMatterLineagePopover)}
          >
            {headContent}
            <ChevronDownIcon aria-hidden data-matter-live-chevron />
          </button>
        )}
        <MatterWhisperScroller
          key={data.threadKey}
          ghost={ghost}
          positionRef={scrollPosition}
          revealKey={data.openLineItems
            .filter((item) => item.kind === "approval")
            .map((item) => item.key)
            .join("|")}
        >
          <WhisperOpenLines
            key={ghost ? `ghost:${data.threadKey}` : data.threadKey}
            items={data.openLineItems}
            requestRows={data.requestRows}
            environmentId={props.environmentId}
            threadId={props.threadId}
            providersByEnvironment={providersByEnvironment}
            providers={providers}
            providerEntries={providerEntries}
            stoppingKeys={stops.stoppingKeys}
            canInterrupt={stops.canInterrupt}
            onStop={(target) => void stops.stopRow(target)}
            ghost={ghost}
          />
          {data.askGroups !== null ? (
            <MatterWhisperAsks
              asks={data.askGroups}
              rows={data.rows}
              environmentId={props.environmentId}
              threadId={props.threadId}
              leavingSnapshot={ghost}
            />
          ) : null}
        </MatterWhisperScroller>
        <div data-matter-live-footer>
          {data.commands.length > 0 ? (
            <LiveFooterDrill
              environmentId={props.environmentId}
              threadId={props.threadId}
              threadKey={data.threadKey}
              view="commands"
              commands={data.commands}
              label={gt`Terminal`}
            >
              <TerminalIcon aria-hidden />
              {gt`Terminal`}
              <span data-matter-live-footer-count>{data.commands.length}</span>
            </LiveFooterDrill>
          ) : null}
          {data.servers.length > 0 ? (
            <LiveFooterDrill
              environmentId={props.environmentId}
              threadId={props.threadId}
              threadKey={data.threadKey}
              view="servers"
              tone="server"
              label={data.serverLabel}
            >
              {serverChip}
            </LiveFooterDrill>
          ) : null}
          <LiveFooterDrill
            environmentId={props.environmentId}
            threadId={props.threadId}
            threadKey={data.threadKey}
            view="previous"
            label={gt`Previous agents ${{ count: data.previousCount }}`}
          >
            <T>Previous agents</T>
            {data.previousCount > 0 ? (
              <span data-matter-live-footer-count>{data.previousCount}</span>
            ) : null}
          </LiveFooterDrill>
          <LiveFooterDrill
            environmentId={props.environmentId}
            threadId={props.threadId}
            threadKey={data.threadKey}
            view="sideChats"
            label={gt`Side chats ${{ count: data.sideChatCount }}`}
          >
            <T>Side chats</T>
            {data.sideChatCount > 0 ? (
              <span data-matter-live-footer-count>{data.sideChatCount}</span>
            ) : null}
          </LiveFooterDrill>
          {data.automationsBound > 0 ? (
            <LiveFooterDrill
              environmentId={props.environmentId}
              threadId={props.threadId}
              threadKey={data.threadKey}
              view="automations"
              label={gt`Automations ${{ count: data.automationsBound }}`}
            >
              <CalendarClockIcon aria-hidden />
              <T>Automations</T>
              <span data-matter-live-footer-count>{data.automationsBound}</span>
            </LiveFooterDrill>
          ) : null}
          {data.rows.length > 0 ? (
            <button
              type="button"
              data-matter-live-stop-all
              disabled={!stops.canStopAll || stops.stoppingAll}
              onClick={stops.stopAll}
            >
              <span aria-hidden data-matter-stop-glyph />
              {stops.stoppingAll ? (
                <T>Stopping...</T>
              ) : (
                <T context="verb, stops every running agent">Stop all</T>
              )}
            </button>
          ) : null}
        </div>
      </>
    );
  };

  return (
    <div
      ref={(element) =>
        attachPresenceMotion(
          element,
          phase === "enter" ? "open" : leaving ? "close" : null,
          phase === "enter" ? "mlr-pill-open" : "mlr-pill-close",
          phase === "enter" || leaving
            ? () => (leaving ? pillPresence.exited(entry.key) : pillPresence.entered(entry.key))
            : undefined,
          phase === "enter" ? { activeSpan: 2 / 3 } : undefined,
        )
      }
      data-matter-whisper-wrap=""
      data-presence={phase === "steady" ? undefined : phase}
      data-matter-height-self={phase === "steady" ? undefined : ""}
      inert={leaving || undefined}
      aria-hidden={leaving || undefined}
      onAnimationEnd={(event) => {
        if (event.target !== event.currentTarget || phase === "steady") return;
        if (phase === "exit") pillPresence.exited(entry.key);
        else pillPresence.entered(entry.key);
      }}
    >
      <div
        ref={attachMatterWhisperHoverGlide}
        data-matter-whisper-row=""
        data-matter-whisper-pill={leaving ? undefined : ""}
        data-expanded={shown.expanded ? "true" : "false"}
        onKeyDown={
          open && approvals.length === 0 && popover.view === "main"
            ? (event) => foldMatterWhisperOnEscape(event, closeMatterLineagePopover)
            : undefined
        }
      >
        <div data-matter-whisper-hover-pill="" aria-hidden="true" />
        <div
          data-matter-live-active=""
          data-matter-live-enter={
            crossfade !== null ? (shown.expanded ? "open" : "folded") : undefined
          }
        >
          {shown.expanded ? renderOpen(shown, leaving) : renderFolded(shown, leaving)}
        </div>
        {crossfade !== null ? (
          <div
            key={`leave:${crossfade.seq}`}
            ref={(element) =>
              endWithoutAnimation(element, "mlr-crossfade-out", () => setCrossfade(null))
            }
            data-matter-live-leave={crossfade.leaving.expanded ? "open" : "folded"}
            inert
            aria-hidden="true"
            onAnimationEnd={(event) => {
              if (event.target === event.currentTarget) setCrossfade(null);
            }}
          >
            {crossfade.leaving.expanded
              ? renderOpen(crossfade.leaving, true)
              : renderFolded(crossfade.leaving, true)}
          </div>
        ) : null}
      </div>
    </div>
  );
}
