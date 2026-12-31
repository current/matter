// oxlint-disable effecttsgo/global-date -- Calendar dates use the viewer's supplied time zone.
import type { EnvironmentId, ScheduledTaskId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { matterBotMainThreadId, type MatterBot } from "@t3tools/contracts/matterNativeBots";
import type { MatterTask } from "@t3tools/contracts/matterTasks";
import { isMatterBotDirectChat } from "@t3tools/contracts/orchestrationV2";
import type { ScheduledTask } from "@t3tools/contracts/scheduledTask";
import { backgroundWorkHoldsCompletion } from "@t3tools/shared/orchestrationV2PendingBackgroundWork";
import * as DateTime from "effect/DateTime";
import type { EnvironmentThreadShell } from "../state/models.ts";
import { watchReplyRetry } from "./watchReply.ts";
import { effectiveSnoozed } from "../state/threadSettled.ts";
import { resolveThreadListStatus } from "../state/threadStatus.ts";

const priority = {
  approval: 0,
  input: 1,
  plan: 2,
  missed: 3,
  checkFailed: 3,
  replyFailed: 3,
  overdue: 4,
  dueToday: 5,
  upcoming: 6,
  recovered: 7,
  running: 8,
  completed: 9,
  nextRun: 10,
  nextCheck: 10,
} as const;

export type BotDayRow = {
  readonly key: string;
  readonly botId: string;
  readonly botName: string;
  readonly threadId: ThreadId;
  readonly title: string;
  readonly linkedChatTitle: string | null;
  readonly kind: keyof typeof priority;
  readonly at: string | null;
  readonly routineId: ScheduledTaskId | null;
};

type BriefInput = {
  readonly environmentId: EnvironmentId;
  readonly nowMs: number;
  readonly timeZone: string;
  readonly bots: readonly MatterBot[];
  readonly shells: readonly EnvironmentThreadShell[];
  readonly routines: readonly ScheduledTask[] | null;
  readonly tasks: readonly MatterTask[] | null;
  readonly isReviewed?: (task: ScheduledTask, source: "incident" | "turn") => boolean;
};

type Chat = { bot: MatterBot; shell: EnvironmentThreadShell };

function directChats({ environmentId, bots, shells, nowMs }: BriefInput) {
  const now = new Date(nowMs).toISOString();
  const visible = new Map<ThreadId, EnvironmentThreadShell>();
  for (const shell of shells) {
    if (
      shell.environmentId === environmentId &&
      (shell.id.startsWith("matter-bot-") || shell.id.startsWith("matter-topic-")) &&
      shell.id === shell.source.id &&
      shell.projectId === shell.source.projectId &&
      shell.archivedAt === null &&
      shell.deletedAt === null &&
      shell.handoff?.state !== "departing" &&
      shell.handoff?.state !== "departed" &&
      isMatterBotDirectChat(shell.source, shell.lineage.rootThreadId)
    )
      visible.set(shell.id, shell);
  }

  const owners = new Map<ThreadId, MatterBot>();
  for (const bot of bots) {
    if (
      !bot.enabled ||
      bot.archivedAt !== null ||
      bot.mainThreadId !== matterBotMainThreadId(bot.id)
    )
      continue;
    const main = visible.get(bot.mainThreadId);
    if (
      main?.lineage.rootThreadId === bot.mainThreadId &&
      (bot.projectId === null || bot.projectId === main.projectId)
    )
      owners.set(main.id, bot);
  }

  const chats = new Map<string, Chat>();
  for (const shell of visible.values()) {
    const root = shell.lineage.rootThreadId;
    const bot = owners.get(root);
    if (
      !bot ||
      (shell.id !== root && !shell.id.startsWith("matter-topic-")) ||
      shell.projectId !== visible.get(root)?.projectId ||
      shell.settledOverride === "settled" ||
      effectiveSnoozed(shell, { now })
    )
      continue;
    chats.set(shell.id, { bot, shell });
  }
  return chats;
}

// Compare day numbers independent of local midnight offsets. Reject dates JS would roll forward.
function calendarDay(value: string) {
  if (!/^\d{4}-\d\d-\d\d$/.test(value) || value.startsWith("0000")) return NaN;
  const date = new Date(value + "T00:00:00Z");
  return Number.isFinite(date.getTime()) && date.toISOString().startsWith(value)
    ? date.getTime() / 86_400_000
    : NaN;
}

function instant(value: string | null | undefined) {
  if (
    !value ||
    !/^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d)$/.test(
      value,
    ) ||
    !Number.isFinite(calendarDay(value.slice(0, 10)))
  )
    return NaN;
  return Date.parse(value);
}

// The built-in inbox watch includes its account in the routine title.
function label(title: string) {
  return title
    .replace(/\S+/g, (word) =>
      /@|:\/\/|www\.|^(?:token|password|api[_-]?key)=/i.test(word) ? "…" : word,
    )
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120);
}

function compareRows(a: BotDayRow, b: BotDayRow) {
  const rank = priority[a.kind] - priority[b.kind];
  if (rank) return rank;
  const descending =
    a.kind === "completed" || a.kind === "recovered" || priority[a.kind] === priority.missed;
  if (a.at !== b.at) {
    if (a.at === null) return 1;
    if (b.at === null) return -1;
    return (a.at < b.at ? -1 : 1) * (descending ? -1 : 1);
  }
  return a.key < b.key ? -1 : a.key > b.key ? 1 : 0;
}

export function buildBotDayBrief(input: BriefInput): readonly BotDayRow[] {
  const { environmentId, nowMs, timeZone, tasks, routines, isReviewed } = input;
  if (!Number.isFinite(new Date(nowMs).getTime())) return [];
  const chats = directChats(input);
  if (!chats.size) return [];

  let formatter: Intl.DateTimeFormat;
  try {
    formatter = new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
  } catch {
    // A device can supply a zone this JS runtime doesn't recognize.
    return [];
  }
  const today = formatter.format(nowMs);
  const parts = formatter.formatToParts(nowMs);
  const part = (type: string) => parts.find((p) => p.type === type)?.value;
  const day = calendarDay(`${part("year")}-${part("month")}-${part("day")}`);
  const rows = new Map<string, BotDayRow>();
  function add(
    chat: Chat,
    kind: BotDayRow["kind"],
    at: string | null,
    title: string,
    id: string,
    routineId: ScheduledTaskId | null = null,
  ) {
    const { bot, shell } = chat;
    const key = JSON.stringify([environmentId, bot.id, shell.id, kind, routineId, id]);
    rows.set(key, {
      key,
      botId: bot.id,
      botName: label(bot.name),
      threadId: shell.id,
      kind,
      at,
      title: label(title) || label(bot.name),
      linkedChatTitle:
        kind === "overdue" || kind === "dueToday" || kind === "upcoming"
          ? label(shell.id === bot.mainThreadId ? bot.name : shell.title) || label(bot.name)
          : null,
      routineId,
    });
  }

  for (const task of tasks ?? []) {
    const ref = task.linkedThreadRef;
    if (
      !task.dueDate ||
      task.status === "done" ||
      task.completedAt ||
      ref?.environmentId !== environmentId
    )
      continue;
    const chat = chats.get(ref.threadId);
    if (!chat || (task.projectId !== null && task.projectId !== chat.shell.projectId)) continue;
    const days = calendarDay(task.dueDate) - day;
    if (days <= 7)
      add(
        chat,
        days < 0 ? "overdue" : days === 0 ? "dueToday" : "upcoming",
        task.dueDate,
        task.title,
        task.id,
      );
  }

  const coveredChats = new Set<ThreadId>();
  for (const task of routines ?? []) {
    const chat = task.threadId && chats.get(task.threadId);
    if (
      !chat ||
      task.botId !== chat.bot.id ||
      task.threadId !== chat.bot.mainThreadId ||
      task.projectId !== chat.shell.projectId
    )
      continue;

    const event = (kind: BotDayRow["kind"], at: string | null, id: string) => {
      const ms = instant(at);
      const future = kind === "nextCheck" || kind === "nextRun";
      if (
        Number.isFinite(ms) &&
        (future ? ms > nowMs : ms <= nowMs) &&
        formatter.format(ms) === today
      ) {
        add(chat, kind, new Date(ms).toISOString(), task.title, id, task.id);
      }
    };

    const incident = task.matterIncident;
    const watch = task.matterWatch;
    if (incident?.recoveredAt) {
      event("recovered", incident.recoveredAt, incident.id);
    } else if (incident && !isReviewed?.(task, "incident")) {
      event(
        incident.kind === "missed" ? "missed" : "checkFailed",
        incident.kind === "missed" ? incident.occurredAt : incident.observedAt,
        incident.id,
      );
    } else if (!incident && watch?.failures && !isReviewed?.(task, "incident")) {
      event("checkFailed", watch.checkedAt, task.id);
    }

    // A later delivery or quiet poll does not clear an earlier failed reply.
    const { lastTurn, lastProblem } = watch ?? {};
    const earlier = lastProblem?.messageId !== lastTurn?.messageId ? lastProblem : undefined;
    for (const original of [lastTurn, earlier]) {
      if (!original || original.threadId !== task.threadId) continue;
      const { source } = chat.shell;
      const turn = watchReplyRetry(watch, original) ?? original;
      const matches = turn.runId !== null && turn.runId === source.latestRunId;
      if (matches || (original.runId && original.runId === source.latestRunId)) {
        coveredChats.add(chat.shell.id);
      }

      // Shell and routine updates travel separately. A matching run can already have ended.
      const pending = turn.status === "accepted" || turn.status === "dispatching";
      const terminal =
        matches &&
        source.latestRunCompletedAt &&
        DateTime.toEpochMillis(source.latestRunCompletedAt) <= nowMs;
      const status =
        terminal && (pending || turn.status === "completed") ? source.status : turn.status;
      if (status === "failed" || status === "dispatch_failed") {
        if (status !== turn.status || !isReviewed?.(task, "turn"))
          event("replyFailed", turn.startedAt, turn.messageId);
      } else if (status === "completed") {
        event("completed", turn.startedAt, turn.messageId);
      } else if (status === "accepted" || status === "dispatching") {
        event("running", turn.startedAt, turn.messageId);
      }
    }

    if (
      task.enabled &&
      !task.blockedByPolicy &&
      task.schedule.type !== "webhook" &&
      task.matterTrigger?.type !== "event" &&
      task.matterTrigger?.type !== "webhook"
    ) {
      const check = task.matterTrigger?.type === "watch" || task.matterTrigger?.type === "gmail";
      event(check ? "nextCheck" : "nextRun", task.nextRunAt, task.id);
    }
  }

  for (const chat of chats.values()) {
    const { bot, shell } = chat;
    const title = shell.id === bot.mainThreadId ? bot.name : shell.title;
    const status = resolveThreadListStatus(shell);
    if (status === "approval" || status === "input" || shell.hasActionableProposedPlan) {
      const at = instant(
        status === "approval"
          ? shell.pendingApprovalAt
          : status === "input"
            ? shell.pendingUserInputAt
            : null,
      );
      add(
        chat,
        status === "approval" || status === "input" ? status : "plan",
        at <= nowMs ? new Date(at).toISOString() : null,
        title,
        shell.id,
      );
      continue;
    }

    const { source, latestRun } = shell;
    if (
      !latestRun ||
      latestRun.runId !== source.latestRunId ||
      coveredChats.has(shell.id) ||
      source.status !== latestRun.status ||
      source.latestRunBackgroundWake ||
      source.activityRunWaitingForAccount
    )
      continue;
    const kind = source.status;
    if (kind !== "completed" && kind !== "failed" && kind !== "running") continue;
    // Older hosts synthesize latestRun.completedAt from updatedAt, which also moves on a rename.
    const stamp = kind === "running" ? source.latestRunStartedAt : source.latestRunCompletedAt;
    if (!stamp) continue;
    const ms = DateTime.toEpochMillis(stamp);
    if (ms > nowMs || formatter.format(ms) !== today) continue;
    if (
      kind !== "running" &&
      (source.activeRunId ||
        source.activityRunStatus ||
        shell.remoteWorking ||
        backgroundWorkHoldsCompletion(shell.pendingBackgroundTasks) ||
        instant(shell.latestUserMessageAt) > ms)
    )
      continue;
    add(
      chat,
      kind === "failed" ? "replyFailed" : kind,
      new Date(ms).toISOString(),
      title,
      latestRun.runId,
    );
  }
  return [...rows.values()].sort(compareRows).slice(0, 100);
}
