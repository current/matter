import {
  AuthOrchestrationOperateScope,
  type EnvironmentId,
  type OrchestrationV2PendingBackgroundTask,
  type ServerProvider,
  type ThreadId,
} from "@t3tools/contracts";
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  matterCloudRunNudgeKey,
  matterCloudRunsForThread,
  type MatterCloudRun,
} from "@t3tools/client-runtime/matter/cloud-runs";
import { Link, useNavigate } from "@tanstack/react-router";
import { T, useGT, useMessages, Var, plural, part } from "gt-react";
import {
  BotIcon,
  CalendarClockIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  ChevronUpIcon,
  CloudIcon,
  GlobeIcon,
  HistoryIcon,
  MessagesSquareIcon,
  TerminalIcon,
} from "lucide-react";
import { useLayoutEffect, useState, type ReactNode } from "react";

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
import { threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { buildThreadRouteParams } from "../../threadRoutes";
import { useSideThreadTrigger } from "../../hooks/useSideThreadTrigger";
import { useMatterCloudRunNudge, useMatterCloudRuns } from "../cloud/useMatterCloudRuns.matter";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { toastManager } from "../ui/toast";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { AgentElapsed } from "./AgentElapsed";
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

function WhisperRowTimer({ startedAtMs }: { readonly startedAtMs: number | null }) {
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

function LineageRow(props: {
  readonly row: MatterWhisperRow;
  readonly environmentId: EnvironmentId;
  readonly parentThreadId: ThreadId;
  readonly providerEntries: ReadonlyArray<ProviderInstanceEntry>;
  readonly providers: ReadonlyArray<ServerProvider> | undefined;
  readonly stopping: boolean;
  readonly stopDisabled: boolean;
  readonly onStop: (row: MatterWhisperRow) => void;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const trigger = useSideThreadTrigger();
  const { row } = props;
  const provider = props.providers?.find((entry) => entry.instanceId === row.providerInstanceId);
  const driver = row.driver ?? provider?.driver;
  const open = (intent: Parameters<typeof openSideThread>[0]["intent"]) => {
    if (row.childThreadId === null) return;
    closeMatterLineagePopover();
    openSideThread({
      threadRef: scopeThreadRef(props.environmentId, row.childThreadId),
      panelRef: scopeThreadRef(props.environmentId, props.parentThreadId),
      intent,
      navigate: (threadRef) =>
        void navigate({
          to: "/$environmentId/$threadId",
          params: buildThreadRouteParams(threadRef),
        }),
    });
  };
  const triggerProps = row.childThreadId === null || row.remoteLabel !== null ? {} : trigger(open);
  const navigable = row.childThreadId !== null && row.remoteLabel === null;
  return (
    <li data-matter-lineage-row data-kind={row.kind}>
      <Tooltip>
        <TooltipTrigger
          delay={300}
          render={
            <button
              type="button"
              data-matter-lineage-row-open
              disabled={!navigable}
              {...triggerProps}
              onClick={(event) => {
                if (triggerProps.onClick) triggerProps.onClick(event);
                else open("primary");
              }}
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
          {row.remoteLabel !== null ? (
            <span data-matter-lineage-row-meta>
              <T>
                on <Var>{row.remoteLabel}</Var>
              </T>
            </span>
          ) : null}
          <span data-matter-lineage-row-time>
            <WhisperRowTimer startedAtMs={row.startedAtMs} />
          </span>
        </TooltipTrigger>
        {/* Clears the row's Stop button, which shows on the same hover. */}
        <TooltipPopup side="right" sideOffset={32}>
          {row.title}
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
function CloudRunLineageRow({ run }: { readonly run: MatterCloudRun }) {
  const gt = useGT();
  const needsInput = run.state === "needs_input";
  return (
    <li data-matter-lineage-row data-kind="cloud" data-state={run.state}>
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
        <CloudIcon aria-hidden data-matter-lineage-row-glyph />
        <span data-matter-lineage-row-title>{run.title}</span>
        {needsInput ? (
          <span data-matter-lineage-row-meta data-tone="needs">
            <T>Needs you</T>
          </span>
        ) : (
          <span data-matter-lineage-row-meta>
            <T>Running</T>
          </span>
        )}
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

/**
 * The frosted Lineage popover body, shared by the Whisper Pill and the Ribbon's agents button:
 * running rows with Stop and Stop all, servers and automations while they run, and drilldowns
 * into previous agents and side chats, which reuse the details card's own lineage panel.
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
  const interruptTurn = useAtomCommand(threadEnvironment.interruptTurn);
  const canInterrupt = useEnvironmentScope(props.environmentId, AuthOrchestrationOperateScope);
  const [stoppingKeys, setStoppingKeys] = useState<ReadonlySet<string>>(new Set());
  const { rows, cloudRuns, previousCount, sideChatCount } = props.model;
  const runningCount = rows.length + cloudRuns.length;
  const needsYouCount = cloudRuns.filter((run) => run.state === "needs_input").length;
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
  const stoppableRows = rows.filter((row) => row.stopTarget !== null);
  const canStopAll =
    canInterrupt &&
    (stoppableRows.length > 0 ||
      (props.backgroundWork.onStop !== null && props.backgroundWork.tasks.length > 0));
  const stopAll = () => {
    for (const row of stoppableRows) void stopRow(row);
    if (props.backgroundWork.tasks.length > 0) void props.backgroundWork.onStop?.();
  };
  const stoppingAll = props.backgroundWork.stopping;

  if (props.view !== "main") {
    const title =
      props.view === "previous"
        ? gt`Previous agents`
        : props.view === "sideChats"
          ? gt`Side chats`
          : props.view === "servers"
            ? gt`Servers`
            : gt`Automations`;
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
          <span data-matter-lineage-title>{title}</span>
        </div>
        <div data-matter-lineage-drilldown>
          {props.view === "previous" || props.view === "sideChats" ? (
            <ThreadRelationshipsPanel
              environmentId={props.environmentId}
              threadId={props.threadId}
              showLineage={props.view === "previous"}
              showSideChats={props.view === "sideChats"}
            />
          ) : props.view === "servers" ? (
            <ThreadServersPanel environmentId={props.environmentId} threadId={props.threadId} />
          ) : (
            <ThreadAutomationsPanel environmentId={props.environmentId} threadId={props.threadId} />
          )}
        </div>
      </div>
    );
  }

  return (
    <div data-matter-lineage data-view="main">
      <div data-matter-lineage-header>
        <span data-matter-lineage-title>
          {needsYouCount > 0 ? (
            <T>
              Lineage · <Var>{needsYouCount}</Var> needs you ·{" "}
              <Var>{runningCount - needsYouCount}</Var> running
            </T>
          ) : runningCount > 0 ? (
            <T>
              Lineage · <Var>{runningCount}</Var> running
            </T>
          ) : (
            <T context="heading of the subagents popover">Lineage</T>
          )}
        </span>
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
      {runningCount > 0 ? (
        <ul data-matter-lineage-rows aria-label={gt`Running agents`}>
          {cloudRuns.map((run) => (
            <CloudRunLineageRow key={run.id} run={run} />
          ))}
          {rows.map((row) => (
            <LineageRow
              key={row.key}
              row={row}
              environmentId={props.environmentId}
              parentThreadId={props.threadId}
              providerEntries={providerEntries}
              providers={providers}
              stopping={stoppingKeys.has(row.key)}
              stopDisabled={!canInterrupt || stoppingKeys.has(row.key)}
              onStop={(target) => void stopRow(target)}
            />
          ))}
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
        {props.serverCount > 0 ? (
          <LineageFooterLink
            icon={<GlobeIcon aria-hidden />}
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

/** The frosted Lineage popover, anchored above the pill or below the Ribbon's agents button. */
export function MatterLineagePopover(
  props: LineageThreadProps & {
    readonly anchor: "pill" | "ribbon";
    /** Forces the popup closed before unmounting so Base UI never strands an open portal. */
    readonly closed?: boolean;
    readonly model: ReturnType<typeof useMatterLineageModel>;
    readonly serverCount: number;
    readonly automationCount: number;
    readonly trigger: ReactNode;
  },
) {
  const popover = useMatterLineagePopover();
  const open =
    props.closed !== true &&
    popover.threadKey === props.model.threadKey &&
    popover.anchor === props.anchor;
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (next) openMatterLineagePopover(props.model.threadKey, props.anchor);
        else closeMatterLineagePopover();
      }}
    >
      {props.trigger}
      <PopoverPopup
        data-matter-frosted=""
        data-matter-lineage-popup={props.anchor}
        side={props.anchor === "pill" ? "top" : "bottom"}
        align={props.anchor === "pill" ? "start" : "end"}
        sideOffset={6}
        padding="none"
      >
        {open ? (
          <MatterLineagePopoverContent
            environmentId={props.environmentId}
            threadId={props.threadId}
            backgroundWork={props.backgroundWork}
            view={popover.view}
            model={props.model}
            serverCount={props.serverCount}
            automationCount={props.automationCount}
          />
        ) : null}
      </PopoverPopup>
    </Popover>
  );
}

/**
 * A 28px pill floating above the composer while subagents, background commands, servers or
 * automations run. Idle, it renders nothing. It replaces upstream's background work line.
 */
export function MatterWhisperPill(props: LineageThreadProps) {
  const gt = useGT();
  const model = useMatterLineageModel(props);
  const servers = useThreadDiscoveredPorts({
    environmentId: props.environmentId,
    threadId: props.threadId,
  });
  const automations = useMatterThreadAutomationCounts(props.environmentId, props.threadId);
  const runningAutomations = automations.running;
  const providersByEnvironment = useEnvironmentProviders();
  const providers = providersByEnvironment.get(props.environmentId);
  const popover = useMatterLineagePopover();
  const { rows, cloudRuns } = model;
  const latestRun = useQuietThreadShell(model.ref)?.latestRun ?? null;
  useMatterCloudRunNudge(model.threadKey, matterCloudRunNudgeKey(latestRun));
  const runningCount = rows.length + cloudRuns.length;
  const active = isMatterWhisperActive({
    rowCount: runningCount,
    serverCount: servers.length,
    runningAutomationCount: runningAutomations,
  });
  const open = popover.threadKey === model.threadKey && popover.anchor === "pill";
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears the external lineage popover store when the pill goes idle so Base UI closes cleanly and a future run never reopens it unasked
  useLayoutEffect(() => {
    if (!active && open) closeMatterLineagePopover();
  }, [active, open]);
  if (!active && !open) {
    return null;
  }
  const oldest = [
    oldestMatterWhisperStart(rows),
    ...cloudRuns.map((run) => Date.parse(run.startedAt)),
  ]
    .filter((start): start is number => start !== null && Number.isFinite(start))
    .reduce<number | null>((min, start) => (min === null || start < min ? start : min), null);
  const needsYouCount = cloudRuns.filter((run) => run.state === "needs_input").length;
  const cloudNeedsInput = needsYouCount > 0;
  const avatars = stackMatterWhisperAvatars(
    uniqueMatterWhisperAgents(rows, (row) =>
      row.kind === "subagent"
        ? (row.driver ??
          providers?.find((entry) => entry.instanceId === row.providerInstanceId)?.driver ??
          "agent")
        : "command",
    ),
  );
  const label =
    needsYouCount > 0
      ? runningCount > needsYouCount
        ? gt`${{ needs: needsYouCount }} needs you · ${{ running: runningCount - needsYouCount }} running`
        : gt`${{ count: needsYouCount }} needs you`
      : runningCount > 0
        ? gt`${{ count: runningCount }} running`
        : servers.length > 0
          ? gt`${plural(
              { count: servers.length },
              {
                one: part`${{ count: servers.length }} server`,
                other: part`${{ count: servers.length }} servers`,
              },
            )}`
          : gt`${plural(
              { count: runningAutomations },
              {
                one: part`${{ count: runningAutomations }} automation`,
                other: part`${{ count: runningAutomations }} automations`,
              },
            )} running`;
  return (
    <div data-matter-whisper-pill-row>
      <MatterLineagePopover
        {...props}
        anchor="pill"
        closed={!active}
        model={model}
        serverCount={servers.length}
        automationCount={automations.bound}
        trigger={
          <PopoverTrigger
            render={
              <button
                type="button"
                data-matter-whisper-pill
                data-open={(active && open) || undefined}
                aria-label={gt`Lineage: ${{ label }}`}
              />
            }
          >
            {avatars.length > 0 || cloudRuns.length > 0 ? (
              <span data-matter-whisper-avatars aria-hidden>
                {avatars.map(({ row, zIndex }) => {
                  const provider = providers?.find(
                    (entry) => entry.instanceId === row.providerInstanceId,
                  );
                  const driver = row.kind === "subagent" ? (row.driver ?? provider?.driver) : null;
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
                {cloudRuns.length > 0 ? (
                  <span
                    data-matter-whisper-avatar
                    data-cloud=""
                    data-needs={cloudNeedsInput || undefined}
                    style={{ zIndex: 0 }}
                  >
                    <CloudIcon />
                  </span>
                ) : null}
              </span>
            ) : null}
            <span data-matter-whisper-label aria-hidden>
              {needsYouCount > 0 ? (
                <>
                  <span data-tone="needs">{gt`${{ count: needsYouCount }} needs you`}</span>
                  {runningCount > needsYouCount
                    ? ` · ${gt`${{ count: runningCount - needsYouCount }} running`}`
                    : null}
                </>
              ) : (
                label
              )}
            </span>
            {oldest !== null ? (
              <span data-matter-whisper-timer>
                <WhisperRowTimer startedAtMs={oldest} />
              </span>
            ) : null}
            {servers.length > 0 ? (
              <span data-matter-whisper-server>
                <GlobeIcon aria-hidden />
                {servers.length > 1 ? (
                  <span data-matter-whisper-server-count>{servers.length}</span>
                ) : null}
                <span className="sr-only">
                  {gt`Servers on ports ${{ ports: servers.map((server) => server.port).join(", ") }}`}
                </span>
              </span>
            ) : null}
            <ChevronUpIcon aria-hidden data-matter-whisper-chevron />
          </PopoverTrigger>
        }
      />
    </div>
  );
}
