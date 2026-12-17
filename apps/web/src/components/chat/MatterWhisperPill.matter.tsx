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
  CloudIcon,
  HistoryIcon,
  MessagesSquareIcon,
  TerminalIcon,
} from "lucide-react";
import { useId, useLayoutEffect, useState, type MouseEvent, type ReactNode } from "react";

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
import { useSideThreadTrigger } from "../../hooks/useSideThreadTrigger";
import { useMatterCloudRunNudge, useMatterCloudRuns } from "../cloud/useMatterCloudRuns.matter";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { toastManager } from "../ui/toast";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { AgentElapsed } from "./AgentElapsed";
import { ApprovalText } from "./ApprovalText";
import { ComposerPendingApprovalActions } from "./ComposerPendingApprovalActions";
import { useMatterChildQuestions } from "./matterChildQuestions.matter";
import { useMatterOrchestratorThread } from "./matterOrchestrator.matter";
import { MatterWhisperAsks } from "./MatterWhisperAsks.matter";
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

/** Opens a running row's child thread (side pane or route, as the click asks); remote ones can't. */
function useOpenLineageRow(
  row: MatterWhisperRow,
  environmentId: EnvironmentId,
  parentThreadId: ThreadId,
) {
  const navigate = useNavigate();
  const trigger = useSideThreadTrigger();
  const open = (intent: Parameters<typeof openSideThread>[0]["intent"]) => {
    if (row.childThreadId === null) return;
    closeMatterLineagePopover();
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
  const navigable = row.childThreadId !== null && row.remoteChild === null;
  const triggerProps = navigable ? trigger(open) : {};
  return {
    navigable,
    triggerProps,
    onClick: (event: MouseEvent<HTMLButtonElement>) => {
      if (triggerProps.onClick) triggerProps.onClick(event);
      else open("primary");
    },
  };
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
  const { row } = props;
  const provider = props.providers?.find((entry) => entry.instanceId === row.providerInstanceId);
  const driver = row.driver ?? provider?.driver;
  const { navigable, triggerProps, onClick } = useOpenLineageRow(
    row,
    props.environmentId,
    props.parentThreadId,
  );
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
          {row.remoteChild !== null ? (
            <span data-matter-lineage-row-meta>
              <T>
                on <Var>{row.remoteChild.label}</Var>
              </T>
            </span>
          ) : null}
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
  const needsInput = run.waitsOn === "user";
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
            {run.waitsOn === "agent" ? <T>Waiting on this chat</T> : <T>Running</T>}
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
          {queuedCount > 0 ? ` · ${gt`${{ count: queuedCount }} queued`}` : null}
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
      {runningCount > 0 || queuedCount > 0 ? (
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
      driver={row?.driver ?? provider?.driver}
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
}) {
  const { entry } = props;
  const { approval } = entry;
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
      data-matter-live-line
      data-kind="approval"
      data-needs=""
      data-request-id={approval.requestId}
      aria-label={gt`Approval from ${{ title }}`}
    >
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
    </li>
  );
}

/** A child waiting on a question: its line turns amber and points to the composer that answers it. */
function LiveQuestionLine(props: {
  readonly entry: ChildThreadUserInput;
  readonly row: MatterWhisperRow | null;
  readonly providers: ReadonlyArray<ServerProvider> | undefined;
  readonly providerEntries: ReadonlyArray<ProviderInstanceEntry>;
}) {
  const gt = useGT();
  const title = props.row?.title ?? props.entry.title;
  const question = props.entry.userInput.questions[0]?.question.replace(/\s+/gu, " ").trim();
  return (
    <li data-matter-live-line data-needs="" aria-label={gt`Question from ${{ title }}`}>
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
    </li>
  );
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
}) {
  const gt = useGT();
  const { row } = props;
  const { navigable, triggerProps, onClick } = useOpenLineageRow(
    row,
    props.environmentId,
    props.parentThreadId,
  );
  return (
    <li data-matter-live-line data-kind={row.kind}>
      <div data-matter-live-line-main>
        <button
          type="button"
          data-matter-live-line-open
          disabled={!navigable}
          {...triggerProps}
          onClick={onClick}
        >
          <LiveAgentGlyph
            row={row}
            providers={props.providers}
            providerEntries={props.providerEntries}
          />
          <span data-matter-live-line-title>{row.title}</span>
          {row.remoteChild !== null ? (
            <span data-matter-live-line-step>
              <T>
                on <Var>{row.remoteChild.label}</Var>
              </T>
            </span>
          ) : row.step !== null ? (
            <span data-matter-live-line-step>{row.step}</span>
          ) : null}
          <span data-matter-live-line-time>
            {row.waitingForAccount ? (
              <T>Queued</T>
            ) : (
              <WhisperRowTimer startedAtMs={row.startedAtMs} />
            )}
          </span>
        </button>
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
    </li>
  );
}

function LiveCloudLine({ run }: { readonly run: MatterCloudRun }) {
  const gt = useGT();
  const needsInput = run.waitsOn === "user";
  return (
    <li data-matter-live-line data-kind="cloud" data-state={run.state}>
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
          <CloudIcon aria-hidden data-matter-live-glyph />
          <span data-matter-live-line-title>{run.title}</span>
          <span data-matter-live-line-step data-tone={needsInput ? "needs" : undefined}>
            {needsInput ? (
              <T>Needs you</T>
            ) : run.waitsOn === "agent" ? (
              <T>Waiting on this chat</T>
            ) : (
              <T>Running</T>
            )}
          </span>
          <span data-matter-live-line-time>
            <WhisperRowTimer startedAtMs={Date.parse(run.startedAt)} />
          </span>
        </Link>
        <span aria-hidden data-matter-live-line-stop-slot />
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
  if (!active) return null;

  const forcedOpen = approvals.length > 0;
  const expanded = open || forcedOpen;
  const agents = rows.filter((row) => row.kind === "subagent");
  const agentsOnly =
    !expanded && (agents.length > 0 || cloudRuns.length > 0 || questions.length > 0);
  const visibleRows = agentsOnly ? agents : rows;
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
  const labelView =
    needsYouCount > 0 ? (
      <>
        <span data-tone="needs">{gt`${{ count: needsYouCount }} needs you`}</span>
        {othersRunning > 0 ? ` · ${gt`${{ count: othersRunning }} running`}` : null}
        {queuedLabel ? ` · ${queuedLabel}` : null}
      </>
    ) : (
      label
    );
  const timer =
    oldest !== null ? (
      <span data-matter-live-timer>
        <WhisperRowTimer startedAtMs={oldest} />
      </span>
    ) : null;
  const serverChip =
    servers.length > 0 ? (
      <span data-matter-live-server>
        <MatterServerIcon />
        <span>:{servers[0]!.port}</span>
        {servers.length > 1 ? <span>+{servers.length - 1}</span> : null}
      </span>
    ) : null;

  if (!expanded) {
    const cloudLead =
      cloudRuns.find((run) => run.waitsOn === "user") ??
      (visibleRows.length === 0 ? cloudRuns[0] : undefined);
    const questionLead = questions[0];
    const lead =
      cloudLead === undefined && questionLead === undefined ? (visibleRows[0] ?? null) : null;
    const avatars = stackMatterWhisperAvatars(
      uniqueMatterWhisperAgents(visibleRows, (row) =>
        row.kind === "subagent"
          ? (row.driver ??
            providers?.find((entry) => entry.instanceId === row.providerInstanceId)?.driver ??
            "agent")
          : "command",
      ),
    );
    return (
      <div data-matter-whisper-pill data-expanded="false">
        <button
          type="button"
          data-matter-live-toggle
          aria-expanded={false}
          aria-label={gt`Lineage: ${{ label }}`}
          onClick={() => openMatterLineagePopover(model.threadKey, "pill")}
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
                  data-needs={cloudRuns.some((run) => run.waitsOn === "user") || undefined}
                  style={{ zIndex: 0 }}
                >
                  <CloudIcon />
                </span>
              ) : null}
            </span>
          ) : null}
          <span data-matter-live-lead aria-hidden>
            {questionLead !== undefined ? (
              <>
                <span data-matter-live-line-title>{questionLead.title}</span>
                <span data-matter-live-line-step data-tone="needs">
                  <T>Asks you</T>
                </span>
              </>
            ) : lead !== null ? (
              <>
                <span data-matter-live-line-title>{lead.title}</span>
                {lead.step !== null ? <span data-matter-live-line-step>{lead.step}</span> : null}
              </>
            ) : cloudLead !== undefined ? (
              <>
                <span data-matter-live-line-title>{cloudLead.title}</span>
                <span
                  data-matter-live-line-step
                  data-tone={cloudLead.waitsOn === "user" ? "needs" : undefined}
                >
                  {cloudLead.waitsOn === "user" ? (
                    <T>Needs you</T>
                  ) : cloudLead.waitsOn === "agent" ? (
                    <T>Waiting on this chat</T>
                  ) : (
                    <T>Running</T>
                  )}
                </span>
              </>
            ) : (
              <span data-matter-live-line-title>{label}</span>
            )}
          </span>
          {!agentsOnly && serverChip ? (
            <>
              {serverChip}
              <span className="sr-only">{serverLabel}</span>
            </>
          ) : null}
          {runningCount > 0 ? (
            <span data-matter-live-count aria-hidden>
              {labelView}
            </span>
          ) : null}
          {openAsks > 0 &&
          (questionLead !== undefined || lead !== null || cloudLead !== undefined) ? (
            <span data-matter-live-asks aria-hidden>
              {asksLabel}
            </span>
          ) : null}
          {timer}
          <ChevronUpIcon aria-hidden data-matter-live-chevron />
        </button>
      </div>
    );
  }

  const headContent = (
    <>
      <span data-matter-live-count>{labelView}</span>
      {timer}
    </>
  );
  return (
    <div data-matter-whisper-pill data-expanded="true">
      {forcedOpen ? (
        <div data-matter-live-head>{headContent}</div>
      ) : (
        <button
          type="button"
          data-matter-live-toggle
          data-matter-live-head
          aria-expanded
          aria-label={gt`Lineage: ${{ label }}`}
          onClick={() => closeMatterLineagePopover()}
        >
          {headContent}
          <ChevronDownIcon aria-hidden data-matter-live-chevron />
        </button>
      )}
      {approvals.length > 0 || questions.length > 0 || runningCount > 0 ? (
        <ul data-matter-live-lines aria-label={gt`Running agents`}>
          {approvals.map((entry) => (
            <LiveApprovalLine
              key={JSON.stringify([
                entry.thread.environmentId,
                entry.thread.threadId,
                entry.approval.requestId,
              ])}
              entry={entry}
              row={requestRows.get(scopedThreadKey(entry.thread)) ?? null}
              providers={providersByEnvironment.get(entry.thread.environmentId)}
              providerEntries={
                entry.thread.environmentId === props.environmentId
                  ? providerEntries
                  : deriveProviderInstanceEntries(
                      providersByEnvironment.get(entry.thread.environmentId) ?? [],
                    )
              }
            />
          ))}
          {questions.map((entry) => (
            <LiveQuestionLine
              key={JSON.stringify([entry.thread.threadId, entry.userInput.requestId])}
              entry={entry}
              row={requestRows.get(scopedThreadKey(entry.thread)) ?? null}
              providers={providers}
              providerEntries={providerEntries}
            />
          ))}
          {cloudRuns.map((run) => (
            <LiveCloudLine key={run.id} run={run} />
          ))}
          {linesWithoutApproval.map((row) => (
            <LiveLine
              key={row.key}
              row={row}
              environmentId={props.environmentId}
              parentThreadId={props.threadId}
              providers={providers}
              providerEntries={providerEntries}
              stopping={stops.stoppingKeys.has(row.key)}
              stopDisabled={!stops.canInterrupt || stops.stoppingKeys.has(row.key)}
              onStop={(target) => void stops.stopRow(target)}
            />
          ))}
        </ul>
      ) : null}
      {askGroups !== null ? (
        <MatterWhisperAsks
          asks={askGroups}
          rows={rows}
          environmentId={props.environmentId}
          threadId={props.threadId}
        />
      ) : null}
      <div data-matter-live-footer>
        {model.commands.length > 0 ? (
          <LiveFooterDrill
            environmentId={props.environmentId}
            threadId={props.threadId}
            threadKey={model.threadKey}
            view="commands"
            commands={model.commands}
            label={gt`Terminal`}
          >
            <TerminalIcon aria-hidden />
            {gt`Terminal`}
            <span data-matter-live-footer-count>{model.commands.length}</span>
          </LiveFooterDrill>
        ) : null}
        {servers.length > 0 ? (
          <LiveFooterDrill
            environmentId={props.environmentId}
            threadId={props.threadId}
            threadKey={model.threadKey}
            view="servers"
            tone="server"
            label={serverLabel}
          >
            {serverChip}
          </LiveFooterDrill>
        ) : null}
        <LiveFooterDrill
          environmentId={props.environmentId}
          threadId={props.threadId}
          threadKey={model.threadKey}
          view="previous"
          label={gt`Previous agents ${{ count: previousCount }}`}
        >
          <T>Previous agents</T>
          {previousCount > 0 ? <span data-matter-live-footer-count>{previousCount}</span> : null}
        </LiveFooterDrill>
        <LiveFooterDrill
          environmentId={props.environmentId}
          threadId={props.threadId}
          threadKey={model.threadKey}
          view="sideChats"
          label={gt`Side chats ${{ count: sideChatCount }}`}
        >
          <T>Side chats</T>
          {sideChatCount > 0 ? <span data-matter-live-footer-count>{sideChatCount}</span> : null}
        </LiveFooterDrill>
        {automations.bound > 0 ? (
          <LiveFooterDrill
            environmentId={props.environmentId}
            threadId={props.threadId}
            threadKey={model.threadKey}
            view="automations"
            label={gt`Automations ${{ count: automations.bound }}`}
          >
            <CalendarClockIcon aria-hidden />
            <T>Automations</T>
            <span data-matter-live-footer-count>{automations.bound}</span>
          </LiveFooterDrill>
        ) : null}
        {rows.length > 0 ? (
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
    </div>
  );
}
