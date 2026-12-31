import { AuthOrchestrationReadScope, AuthSettingsWriteScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { MatterBot } from "@t3tools/contracts/matterNativeBots";
import type { MatterRoutineWatchState } from "@t3tools/contracts/matterRoutineTriggers";
import type { ScheduledTask } from "@t3tools/contracts/scheduledTask";
import { useNavigate } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { useGT, useMessages } from "gt-react";
import { useState } from "react";
import { useLocalStorage } from "../../../hooks/useLocalStorage";
import { useClientSettings } from "../../../hooks/useSettings";
import {
  useQuietThreadProjection,
  useThreadError,
  useThreadHistory,
  useThreadStatus,
} from "../../../state/entities";
import { useEnvironmentScope } from "../../../state/session";
import { formatDateTimeTimestamp, formatShortTimestamp } from "../../../timestampFormat";
import { Button } from "../../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../../ui/dialog";
import { MatterBotRoutineRetry } from "./MatterBotRoutineRetry";
import { useMatterRoutineLabel } from "./MatterRoutineTriggerFields";
import { botWatchOutcome, routineReviewKey, type RoutineProblem } from "./botWatchOutcome";
import type { useOpenWatchChat, WatchChat } from "./useOpenWatchChat";

const ReviewKeys = Schema.Array(Schema.String);
const EMPTY: readonly string[] = [];

export function useRoutineReviewKeys() {
  return useLocalStorage("mattr:bots:routine-reviews:v1", EMPTY, ReviewKeys);
}

export function useRoutineReviews(
  environmentId: EnvironmentId | null,
  bot: MatterBot | null,
  routines: readonly ScheduledTask[] | undefined,
  watchChat: ReturnType<typeof useOpenWatchChat>,
  edit?: { threadId: string; projectId: string; open: (task: ScheduledTask) => void },
) {
  const messages = useMessages();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const format = (at: string, timeOnly = false) =>
    timeOnly
      ? formatShortTimestamp(at, timestampFormat)
      : formatDateTimeTimestamp(at, timestampFormat);
  const [keys, save] = useRoutineReviewKeys();
  const [selected, select] = useState<string | null>(null);
  const reviewed = new Set(keys);
  const rows = routines?.map((task) => {
    const watch = botWatchOutcome(task, format, messages);
    const issues =
      watch?.issues.map((issue) => {
        const key = environmentId && routineReviewKey(environmentId, task, issue);
        return { ...issue, key, reviewed: !!key && reviewed.has(key) };
      }) ?? [];
    const needsReview = issues.some((issue) => !issue.recovered && !issue.reviewed);
    const allReviewed = issues.length > 0 && issues.every((issue) => issue.reviewed);
    const id = JSON.stringify([
      environmentId,
      task.botId,
      task.id,
      task.createdAt,
      ...issues.map((issue) => issue.key ?? task.updatedAt),
    ]);
    return { task, watch, issues, needsReview, allReviewed, id };
  });
  // Resolve the selection against the live list so a recurrence never replaces an open review.
  const row = selected && rows?.find(({ id }) => id === selected);
  const dialog =
    row && row.watch && bot && environmentId && row.task.botId === bot.id ? (
      <RoutineReview
        environmentId={environmentId}
        task={row.task}
        bot={bot}
        watch={row.watch}
        issues={row.issues}
        problemChat={watchChat(row.task, row.watch)}
        edit={
          edit && edit.threadId === row.task.threadId && edit.projectId === row.task.projectId
            ? edit.open
            : undefined
        }
        close={() => select(null)}
        mark={(key, value) =>
          save((current) => {
            const others = current.filter((item) => item !== key);
            return value ? [key, ...others].slice(0, 512) : others;
          })
        }
      />
    ) : null;
  return { rows, select, dialog };
}

function RoutineReview({
  environmentId,
  task,
  bot,
  watch,
  issues,
  problemChat,
  edit,
  close,
  mark,
}: {
  environmentId: EnvironmentId;
  task: ScheduledTask;
  bot: MatterBot;
  watch: NonNullable<ReturnType<typeof botWatchOutcome>>;
  issues: readonly (RoutineProblem & {
    key: string | null;
    reviewed: boolean;
  })[];
  problemChat: WatchChat;
  edit: ((task: ScheduledTask) => void) | undefined;
  close: () => void;
  mark: (key: string, value: boolean) => void;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const canRead = useEnvironmentScope(environmentId, AuthOrchestrationReadScope);
  const canManageGmail = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const format = (at: string) => formatDateTimeTimestamp(at, timestampFormat);
  const trigger = task.matterTrigger;
  const source = useMatterRoutineLabel(task);
  const incident = task.matterIncident;
  const page = trigger?.type === "watch" ? task.matterWatch : null;
  const check = trigger?.type === "watch" || trigger?.type === "gmail";
  const next = task.nextRunAt && format(task.nextRunAt);
  const schedule =
    task.blockedByPolicy ??
    (!bot.enabled
      ? gt`Bot paused`
      : !task.enabled
        ? gt`Routine paused`
        : task.schedule.type === "webhook"
          ? (source ?? gt`On webhook`)
          : next
            ? check
              ? gt`Next check ${{ time: next }}`
              : gt`Next run ${{ time: next }}`
            : gt`No further run scheduled`);
  if (!canRead) return null;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogPopup showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>{task.title}</DialogTitle>
          <DialogDescription>{schedule}</DialogDescription>
        </DialogHeader>
        <DialogPanel>
          {check ? (
            <div className="text-sm text-muted-foreground wrap-anywhere">
              {source}
              {trigger.type === "watch" ? (
                <div>
                  {trigger.url} ·{" "}
                  {trigger.extract.kind === "page"
                    ? gt`Page text`
                    : trigger.extract.kind === "selector"
                      ? gt`CSS selector ${{ selector: trigger.extract.selector }}`
                      : gt`JSON path ${{ path: trigger.extract.path }}`}
                </div>
              ) : null}
              {page?.changedAt && page.preview ? (
                <div className="mt-2">
                  {gt`Last change ${{ time: format(page.changedAt) }}`}
                  <blockquote className="border-s-2 ps-2">{page.preview}</blockquote>
                </div>
              ) : null}
            </div>
          ) : null}
          {issues.map(({ kind, label, date, history, error, key, reviewed }) => (
            <div
              key={kind}
              role="group"
              aria-label={label}
              className="space-y-2 text-sm wrap-anywhere"
            >
              <div>
                <div className="font-medium">
                  {label}
                  {date ? ` · ${date}` : null}
                </div>
                {kind === "missed" && incident ? (
                  <div>{gt`Noticed ${{ time: format(incident.observedAt) }}. No message was sent for this slot.`}</div>
                ) : history ? (
                  <div className="text-muted-foreground">{history}</div>
                ) : kind === "check" ? (
                  <div>{gt`The failed check didn’t start a chat turn. A new check can start one.`}</div>
                ) : kind === "scheduler" ? (
                  <div>{gt`The host didn’t identify the affected occurrence. Check the chat and queue before starting another run.`}</div>
                ) : watch.problem?.status === "stale" ? (
                  <div>{gt`This run may still be in progress. Check the chat and queue for partial work before starting another run.`}</div>
                ) : !watch.problem ? (
                  <div>{gt`The prompt didn’t reach the chat.`}</div>
                ) : !error ? (
                  <div>{gt`Check the chat for partial work before starting another run.`}</div>
                ) : null}
                {error ? <div className="text-muted-foreground">{error}</div> : null}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {kind === "turn" && watch.problem ? (
                  <OriginalMessage
                    environmentId={environmentId}
                    task={task}
                    problem={watch.problem}
                    bot={bot}
                    chat={problemChat}
                  />
                ) : null}
                {key ? (
                  <Button variant="outline" size="xs" onClick={() => mark(key, !reviewed)}>
                    {reviewed ? gt`Undo` : gt`Mark reviewed`}
                  </Button>
                ) : null}
                {reviewed ? (
                  <span className="text-xs text-muted-foreground">{gt`Reviewed on this device`}</span>
                ) : null}
              </div>
            </div>
          ))}
          {watch.activity ? (
            <div className="text-sm text-muted-foreground">{watch.activity}</div>
          ) : null}
          {edit &&
          task.schedule.type === "once" &&
          !next &&
          task.enabled &&
          watch.problem?.status !== "stale" ? (
            <p className="text-sm">{gt`To schedule another run, edit the routine and choose a future date.`}</p>
          ) : null}
          {issues.some((issue) => issue.key) ? (
            <p className="text-xs text-muted-foreground">{gt`Review marks stay on this device. They don’t run or change the routine.`}</p>
          ) : null}
        </DialogPanel>
        <DialogFooter>
          {trigger?.type === "gmail" && canManageGmail ? (
            <Button
              variant="outline"
              onClick={() =>
                void navigate({
                  to: "/bots/matter/$botId",
                  params: { botId: bot.id },
                  search: { environmentId, tab: "settings" },
                })
              }
            >{gt`Review connection`}</Button>
          ) : null}
          {edit ? (
            <Button
              variant="outline"
              onClick={() => {
                close();
                edit(task);
              }}
            >{gt`Edit routine`}</Button>
          ) : null}
          <Button onClick={close}>{gt`Done`}</Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

function OriginalMessage({
  environmentId,
  task,
  problem,
  bot,
  chat,
}: {
  environmentId: EnvironmentId;
  task: ScheduledTask;
  problem: NonNullable<MatterRoutineWatchState["lastProblem"]>;
  bot: MatterBot;
  chat: WatchChat;
}) {
  const gt = useGT();
  const open = chat?.open;
  const ref = open ? { environmentId, threadId: problem.threadId } : null;
  const status = useThreadStatus(ref);
  const error = useThreadError(ref);
  const detail = useQuietThreadProjection(ref);
  const projection = detail?.projection;
  const history = useThreadHistory(ref);
  const message = projection?.messages.find((item) => item.id === problem.messageId);
  // A loaded page can disprove a match. Older confirmed turns can still page in on reveal.
  const available =
    open &&
    (!projection ||
      (projection.thread.id === problem.threadId &&
        projection.thread.projectId === task.projectId)) &&
    !error &&
    status !== "deleted" &&
    (message
      ? message.role === "user" &&
        message.scheduledTaskId === task.id &&
        message.threadId === problem.threadId &&
        (!problem.runId || !message.runId || message.runId === problem.runId)
      : (problem.status !== "stale" || problem.runId) &&
        (status !== "live" || history.hasMoreHistory || history.gaps?.length));
  return (
    <>
      {available ? (
        <Button variant="outline" size="xs" onClick={open}>{gt`View original message`}</Button>
      ) : (
        <span className="text-xs text-muted-foreground">{gt`Original message unavailable`}</span>
      )}
      {task.matterWatch?.retry ? (
        <MatterBotRoutineRetry
          environmentId={environmentId}
          bot={bot}
          task={task}
          problem={problem}
          canRetry={
            !!available &&
            !!chat?.canRetry &&
            (!detail || detail.environmentId === environmentId) &&
            (!message || message.runId === problem.runId)
          }
        />
      ) : null}
    </>
  );
}
