/* oxlint-disable shadcn/no-unknown-classes -- The mk-row and mk-pill primitives come from matter/kit.css. */
import { useNavigate } from "@tanstack/react-router";
import { connectionStatusTitle } from "@t3tools/client-runtime/connection";
import { extractReplyExcerpt } from "@t3tools/client-runtime/matter/message-reply";
import type { EnvironmentThreadShell, ThreadStructure } from "@t3tools/client-runtime/state/models";
import { runOutcomeText } from "@t3tools/client-runtime/state/thread-activity-announcement";
import { resolveThreadListStatus } from "@t3tools/client-runtime/state/thread-status";
import { threadErrorText } from "@t3tools/client-runtime/state/threads";
import { AuthOrchestrationReadScope } from "@t3tools/contracts/auth";
import type { MatterBotActivity, MatterBotWithActivity } from "@t3tools/contracts/matterNativeBots";
import type { ScheduledTask } from "@t3tools/contracts/scheduledTask";
import * as DateTime from "effect/DateTime";
import { useGT, useMessages } from "gt-react";
import {
  ArrowUpRightIcon,
  CalendarClockIcon,
  ChevronRightIcon,
  CircleAlertIcon,
  HistoryIcon,
  LaptopIcon,
  type LucideIcon,
  MessageSquareIcon,
  PauseCircleIcon,
} from "lucide-react";

import { useClientSettings } from "../../../hooks/useSettings";
import { useQuietThreadProjection, useThreadError, useThreadStatus } from "../../../state/entities";
import type { EnvironmentPresentation } from "../../../state/environments";
import { useEnvironmentQuery } from "../../../state/query";
import { serverEnvironment } from "../../../state/server";
import { useEnvironmentScope } from "../../../state/session";
import { useEnvironmentShellStatus } from "../../../state/shell";
import { formatDateTimeTimestamp } from "../../../timestampFormat";
import { WorkspacePageContainer } from "../../WorkspacePageContainer";
import { SettingsRow, SettingsSection } from "../../settings/settingsLayout";
import { Button } from "../../ui/button";
import { useOpenThreadPage } from "../../workflows/WorkflowThreadPane";
import type { MatterBotTab } from "./MatterBotPage";
import { MatterBotUsage } from "./MatterBotUsage";
import { useMatterRoutineLabel } from "./MatterRoutineTriggerFields";
import { useRoutineReviews } from "./MatterBotRoutineReview";
import { bumpMatterBots, matterBotErrorMessage } from "./matterBotsApi";
import { useOpenWatchChat } from "./useOpenWatchChat";

export function MatterBotOverview({
  host,
  bot,
  signInSite,
  error,
  shell,
  onTab,
}: {
  host: EnvironmentPresentation | null;
  bot: MatterBotWithActivity | null;
  signInSite: string | undefined;
  error: unknown;
  shell: EnvironmentThreadShell | null;
  onTab: (tab: MatterBotTab) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const openThread = useOpenThreadPage();
  const online = host?.connection.phase === "connected";
  const connection = !host
    ? gt`Unknown`
    : host.connection.phase === "available" || host.connection.phase === "offline"
      ? gt`Disconnected`
      : connectionStatusTitle(host.connection, messages);
  const shellStatus = useEnvironmentShellStatus(host?.environmentId ?? null);
  const chat =
    bot &&
    online &&
    shellStatus === "live" &&
    shell?.environmentId === host?.environmentId &&
    shell?.id === bot.mainThreadId
      ? shell
      : null;
  const ref = chat && { environmentId: chat.environmentId, threadId: chat.id };
  const detail = useQuietThreadProjection(ref);
  const threadStatus = useThreadStatus(ref);
  const thread = threadStatus === "live" ? detail?.projection : undefined;
  const chatError = useThreadError(ref);
  const canRead = useEnvironmentScope(host?.environmentId ?? null, AuthOrchestrationReadScope);
  const usageThread =
    canRead &&
    chat &&
    !chatError &&
    detail?.environmentId === chat.environmentId &&
    thread?.thread.id === chat.id &&
    thread.thread.projectId === chat.projectId &&
    (bot?.projectId === null || bot?.projectId === chat.projectId)
      ? thread
      : null;
  const watchChat = useOpenWatchChat(
    host?.environmentId ?? null,
    bot,
    threadStatus === "deleted" || chatError ? null : chat?.source,
  );
  const tasks = useEnvironmentQuery(
    host && online && bot && canRead
      ? serverEnvironment.scheduledTasksLive({ environmentId: host.environmentId, input: {} })
      : null,
    messages,
  );
  const routines =
    bot && online && canRead && !tasks.error
      ? tasks.data?.tasks.filter((task) => task.botId === bot.id)
      : undefined;
  const reviews = useRoutineReviews(host?.environmentId ?? null, bot, routines, watchChat);
  const next = reviews.rows
    ?.filter(({ task }) => task.enabled)
    .toSorted(
      (a, b) =>
        Number(b.needsReview) - Number(a.needsReview) || nextTime(a.task) - nextTime(b.task),
    )
    .slice(0, 3);
  const recent = reviews.rows
    ?.filter(
      ({ task, issues }) =>
        issues.length || task.lastRunStatus !== "never" || task.matterWatch?.checkedAt,
    )
    .toSorted(
      (a, b) =>
        Number(b.needsReview) - Number(a.needsReview) ||
        Number(!!b.watch?.failed) - Number(!!a.watch?.failed) ||
        lastActivity(b.task) - lastActivity(a.task),
    )
    .slice(0, 3);
  const navigate = useNavigate();
  const openRoutines = () => onTab("routines");
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const site = bot?.grants.browser && signInSite;
  const summary =
    chat && bot ? chatSummary(chat, site ? "idle" : bot.activity, thread, routines, gt) : null;
  const chatTitle =
    threadStatus === "deleted"
      ? gt`This bot's chat is no longer there.`
      : !bot?.mainThreadId
        ? gt`No runs yet`
        : shellStatus === "synchronizing"
          ? gt`Checking…`
          : (summary?.title ?? gt`Chat status unavailable`);
  return (
    <div
      data-mla-settings=""
      data-matter-bot-overview=""
      className="topbar-scroll-fade min-h-0 flex-1 overflow-y-auto"
    >
      <WorkspacePageContainer width="readable" className="max-w-2xl gap-5 px-4 pt-4">
        <SettingsSection
          title={gt({ context: "bot page tab" })`Overview`}
          headerAction={
            ref && threadStatus !== "deleted" ? (
              <Button variant="outline" size="xs" onClick={() => openThread(ref)}>
                {gt`Workspace`}
                <ArrowUpRightIcon />
              </Button>
            ) : null
          }
        >
          {bot && online ? (
            <>
              {!bot.enabled ? (
                <OverviewRow
                  icon={PauseCircleIcon}
                  title={gt({ context: "bot state" })`Paused`}
                  detail={gt`A paused bot keeps its chat but runs no routines and answers no one.`}
                  action={gt`Open settings`}
                  onClick={() => onTab("settings")}
                />
              ) : site ? (
                <OverviewRow
                  icon={CircleAlertIcon}
                  title={gt`Sign in needed on ${{ site }}`}
                  action={gt({ context: "bot page tab" })`Computer`}
                  onClick={() => onTab("computer")}
                />
              ) : null}
              <OverviewRow
                icon={summary?.attention ? CircleAlertIcon : MessageSquareIcon}
                title={chatTitle}
                status={
                  summary?.at ? formatDateTimeTimestamp(summary.at, timestampFormat) : undefined
                }
                detail={
                  (chatError ? threadErrorText(chatError, messages) : null) ??
                  (summary?.text && extractReplyExcerpt(summary.text.slice(0, 1000)))
                }
                action={gt`Open chat`}
                onClick={() => onTab("chat")}
              />
            </>
          ) : online && error ? (
            <SettingsRow
              title={gt`This bot isn't available`}
              description={matterBotErrorMessage(error)}
              control={
                <Button variant="outline" size="xs" onClick={bumpMatterBots}>{gt`Retry`}</Button>
              }
            />
          ) : online ? (
            <SettingsRow title={gt`Loading…`} />
          ) : null}
          <OverviewRow
            icon={LaptopIcon}
            title={host ? gt`Runs on ${{ host: host.label }}` : gt`Host status`}
            status={connection}
            tone={online ? "success" : "warning"}
            detail={
              online
                ? gt`Routines run while this machine is awake and Matter is running.`
                : gt`Routines may still be running. Reconnect to check their status.`
            }
            action={gt`All bots`}
            onClick={() => void navigate({ to: "/bots" })}
          />
        </SettingsSection>

        {bot && online ? (
          <SettingsSection
            title={gt`Routines`}
            headerAction={
              <Button variant="outline" size="xs" onClick={openRoutines}>
                {routines?.length === 0 ? gt`Set up` : gt`Manage`}
              </Button>
            }
          >
            {tasks.error ? (
              <SettingsRow
                title={gt`Could not load routines`}
                description={tasks.error}
                control={
                  <Button variant="outline" size="xs" onClick={tasks.refresh}>{gt`Retry`}</Button>
                }
              />
            ) : !next ? (
              <SettingsRow title={gt`Loading routines…`} />
            ) : routines?.length === 0 ? (
              <SettingsRow
                title={gt`No routines yet`}
                description={gt`A routine sends ${{ name: bot.name }} a prompt on a schedule, in its own chat, like a standing check-in.`}
              />
            ) : !bot.enabled ? (
              <SettingsRow title={gt({ context: "bot state" })`Paused`} />
            ) : next.length === 0 ? (
              <SettingsRow title={gt`No enabled routines`} />
            ) : (
              next.map(({ task }) => (
                <NextRoutine key={task.id} task={task} onClick={openRoutines} />
              ))
            )}
          </SettingsSection>
        ) : null}

        {recent?.length ? (
          <SettingsSection
            title={
              recent.some(({ task }) => task.matterWatch || task.matterIncident)
                ? gt`Recent runs and checks`
                : gt`Recent runs`
            }
          >
            {recent.map(({ task, watch, id, issues, allReviewed }) => {
              const outcome = watch ?? lastOutcome(task, thread, gt, messages);
              const time =
                task.lastRunAt && formatDateTimeTimestamp(task.lastRunAt, timestampFormat);
              return (
                <OverviewRow
                  key={task.id}
                  icon={outcome.failed ? CircleAlertIcon : HistoryIcon}
                  title={task.title}
                  status={outcome.label}
                  tone={outcome.failed && !allReviewed ? "danger" : "neutral"}
                  detail={watch?.details ?? [time, task.lastRunError].filter(Boolean).join(" · ")}
                  action={allReviewed ? gt`Reviewed` : issues.length ? gt`Review` : undefined}
                  onClick={issues.length ? () => reviews.select(id) : openRoutines}
                />
              );
            })}
          </SettingsSection>
        ) : null}

        {reviews.dialog}
        {usageThread ? <MatterBotUsage key={usageThread.thread.id} thread={usageThread} /> : null}
      </WorkspacePageContainer>
    </div>
  );
}

function lastActivity(task: ScheduledTask) {
  return Math.max(
    ...[
      task.matterIncident?.observedAt,
      task.matterWatch?.checkedAt,
      task.matterWatch?.lastTurn?.startedAt,
      task.lastRunAt,
    ].map((at) => (at ? Date.parse(at) : -Infinity)),
  );
}

function nextTime(task: ScheduledTask) {
  if (task.blockedByPolicy) return -Infinity;
  return task.nextRunAt ? Date.parse(task.nextRunAt) : Infinity;
}

function NextRoutine({ task, onClick }: { task: ScheduledTask; onClick: () => void }) {
  const gt = useGT();
  const trigger = useMatterRoutineLabel(task);
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const time = task.nextRunAt && formatDateTimeTimestamp(task.nextRunAt, timestampFormat);
  const schedule =
    task.schedule.type === "webhook"
      ? (trigger ?? gt`On webhook`)
      : !time
        ? gt`Not scheduled`
        : trigger
          ? gt`Next check ${{ time }}`
          : gt`Next run ${{ time }}`;
  const problem = task.blockedByPolicy;
  return (
    <OverviewRow
      icon={problem ? CircleAlertIcon : CalendarClockIcon}
      title={task.title}
      detail={problem || schedule}
      onClick={onClick}
    />
  );
}

function lastOutcome(
  task: ScheduledTask,
  thread: ThreadStructure | undefined,
  gt: ReturnType<typeof useGT>,
  messages: ReturnType<typeof useMessages>,
) {
  if (task.lastRunStatus === "failed") return { label: gt`Failed`, failed: true };
  if (task.lastRunStatus === "running") return { label: gt`Running`, failed: false };
  // The scheduler records success on dispatch. Only the corresponding chat turn can confirm completion.
  const message = thread?.messages.findLast((entry) => entry.scheduledTaskId === task.id);
  const run = message && thread?.runs.findLast((entry) => entry.userMessageId === message.id);
  if (
    run &&
    task.lastRunAt &&
    DateTime.toEpochMillis(run.requestedAt) >= Date.parse(task.lastRunAt)
  ) {
    const label = runOutcomeText(run.status, messages);
    if (label) return { label, failed: run.status === "failed" };
  }
  return { label: gt`Sent to chat`, failed: false };
}

function chatSummary(
  shell: EnvironmentThreadShell,
  activity: MatterBotActivity,
  thread: ThreadStructure | undefined,
  routines: readonly ScheduledTask[] | undefined,
  gt: ReturnType<typeof useGT>,
) {
  const state = resolveThreadListStatus(shell);
  if (state === "approval" || state === "input") {
    const requestId = shell.source.pendingRuntimeRequest?.id;
    const kind = state === "approval" ? "approval_request" : "user_input_request";
    const request =
      requestId &&
      thread?.turnItems.findLast((item) => item.type === kind && item.requestId === requestId);
    return {
      attention: true,
      title: state === "approval" ? gt`Needs approval` : gt`Needs your input`,
      text:
        request?.type === "user_input_request"
          ? request.questions[0]?.question
          : request?.type === "approval_request"
            ? (request.reason ?? request.appName)
            : shell.pendingBackgroundTasks.find((task) => task.needsUserAction)?.description,
    };
  }
  if (shell.hasActionableProposedPlan) {
    const plan = thread?.turnItems.findLast((item) => item.type === "proposed_plan");
    return { attention: true, title: gt`Plan ready`, text: plan?.markdown };
  }
  if (state === "request" || activity === "needs-you") {
    return { attention: true, title: gt`Needs you` };
  }
  if (state === "limited" || state === "failed" || activity === "failed") {
    return {
      attention: true,
      title: state === "limited" ? gt`Usage limit reached` : gt`Failed`,
      text: shell.runtime?.lastError,
    };
  }
  const run = shell.latestRun;
  const runId = shell.runtime?.activeRunId ?? run?.runId;
  const message =
    runId &&
    thread?.messages.findLast(
      (entry) => entry.runId === runId && !entry.streaming && entry.role !== "system",
    );
  const waiting =
    state === "waiting" || shell.runtime?.status === "waiting" || activity === "waiting";
  if (waiting || state === "working" || state === "preparing" || activity === "working") {
    return {
      title: waiting
        ? gt({ context: "bot state" })`Waiting`
        : gt({ context: "bot state" })`Working`,
      text: message?.scheduledTaskId
        ? routines?.find((task) => task.id === message.scheduledTaskId)?.title
        : message &&
            (message.role === "assistant" ||
              (message.createdBy === "user" && !message.workflowScript))
          ? message.text
          : shell.pendingBackgroundTasks[0]?.description,
    };
  }
  if (!run) return { title: gt`No runs yet` };
  const outcomes: Partial<Record<typeof run.status, string>> = {
    completed: gt`Completed`,
    interrupted: gt`Interrupted`,
    cancelled: gt`Cancelled`,
    rolled_back: gt`Rolled back`,
  };
  return {
    title: outcomes[run.status] ?? gt({ context: "bot state" })`Idle`,
    at: run.completedAt,
    text: run.status === "completed" && message?.role === "assistant" ? message.text : null,
  };
}

function OverviewRow({
  icon: Icon,
  title,
  detail,
  status,
  tone,
  action,
  onClick,
}: {
  icon: LucideIcon;
  title: string;
  detail?: string | null | undefined;
  status?: string | undefined;
  tone?: "success" | "danger" | "warning" | "neutral" | undefined;
  action?: string | undefined;
  onClick: () => void;
}) {
  return (
    <div className="p-1.5">
      <button
        type="button"
        className="mk-row w-full focus-visible:outline-2 focus-visible:outline-ring"
        onClick={onClick}
      >
        <Icon aria-hidden />
        <span className="flex min-w-0 flex-1 flex-col gap-0.5 py-1.5">
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="line-clamp-2 font-medium wrap-anywhere">{title}</span>
            {status ? (
              <span
                className={tone ? "mk-pill" : "text-xs text-muted-foreground wrap-anywhere"}
                data-dot=""
                data-tone={tone}
              >
                {status}
              </span>
            ) : null}
            {action ? (
              <span className="ms-auto text-xs text-muted-foreground wrap-anywhere">{action}</span>
            ) : null}
          </span>
          {detail ? (
            <span className="text-xs text-muted-foreground wrap-anywhere">
              {action ? detail : <span className="line-clamp-2">{detail}</span>}
            </span>
          ) : null}
        </span>
        <ChevronRightIcon aria-hidden />
      </button>
    </div>
  );
}
