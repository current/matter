/* oxlint-disable shadcn/no-unknown-classes -- mk-row and mk-empty come from matter/kit.css. */
import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { deadlineAfter } from "@t3tools/client-runtime/clock";
import { buildBotDayBrief, type BotDayRow } from "@t3tools/client-runtime/matter/bot-watch";
import { MatterBot, MatterTaskListResponse, type ScheduledTask } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { Atom } from "effect/reactivity";
import { msg, useGT, useLocale, useMessages } from "gt-react";
import {
  CalendarDaysIcon,
  CalendarClockIcon,
  ChevronRightIcon,
  CircleAlertIcon,
  CircleCheckIcon,
  CircleHelpIcon,
  ClockIcon,
  ListChecksIcon,
  type LucideIcon,
  ShieldQuestionIcon,
} from "lucide-react";
import { useContext, useEffect, useState, useSyncExternalStore } from "react";

import { matterApiConfigFor, matterApiRequest } from "../../../addons/matterApi";
import { useDeadlinePassed, useNowAfter } from "../../../hooks/useDeadline";
import { useClientSettings } from "../../../hooks/useSettings";
import { useStableCallback } from "../../../hooks/useStableCallback";
import {
  getDocumentActivity,
  subscribeDocumentActivity,
  subscribeDocumentReturn,
} from "../../../lib/documentActivity";
import { useVisibleThreadShells } from "../../../state/entities";
import { serverEnvironment } from "../../../state/server";
import { environmentThreadShells } from "../../../state/threads";
import { formatDayAwareTimestamp } from "../../../timestampFormat";
import { Button } from "../../ui/button";
import { DialogDescription, DialogHeader, DialogPanel, DialogTitle } from "../../ui/dialog";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "../../ui/empty";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../../ui/select";
import { useSidebarMobile } from "../../ui/sidebar";
import { useOpenThreadPage } from "../../workflows/WorkflowThreadPane";
import { botWatchOutcome, routineReviewKey } from "./botWatchOutcome";
import { useRoutineReviewKeys } from "./MatterBotRoutineReview";
import { matterBotsApi, useMatterBotsQuery, useMatterBotsRevision } from "./matterBotsApi";
import { currentBotDayHost, type BotDayHost } from "./useBotDayHosts";
import type { useMatterBotRoster } from "./matterBotHosts";

const status: Record<BotDayRow["kind"], [LucideIcon, string]> = {
  approval: [ShieldQuestionIcon, msg("Needs your approval")],
  input: [CircleHelpIcon, msg("Needs your input")],
  plan: [ListChecksIcon, msg("Plan ready for review")],
  missed: [CircleAlertIcon, msg("Missed run")],
  checkFailed: [CircleAlertIcon, msg("Check failed")],
  replyFailed: [CircleAlertIcon, msg("Reply failed")],
  overdue: [CircleAlertIcon, msg("Overdue")],
  dueToday: [CalendarDaysIcon, msg("Due today")],
  upcoming: [CalendarDaysIcon, msg("Due soon")],
  recovered: [CircleCheckIcon, msg("Check recovered")],
  running: [ClockIcon, msg("Running")],
  completed: [CircleCheckIcon, msg("Completed")],
  nextRun: [CalendarClockIcon, msg("Next run")],
  nextCheck: [CalendarClockIcon, msg("Next check")],
};

const decodeBots = Schema.decodeUnknownSync(Schema.Array(MatterBot));
const decodeTasks = Schema.decodeUnknownSync(MatterTaskListResponse);

function localDay(nowMs: number, locale: string) {
  const date = new Intl.DateTimeFormat(locale, { weekday: "long", month: "long", day: "numeric" });
  return { date: date.format(nowMs), timeZone: date.resolvedOptions().timeZone };
}

export default function MatterBotDayBrief({
  hosts,
  roster,
  nowMs,
  close,
}: {
  hosts: readonly BotDayHost[];
  roster: ReturnType<typeof useMatterBotRoster>["roomHosts"];
  nowMs: number;
  close: () => void;
}) {
  const gt = useGT();
  const locale = useLocale();
  const [selected, select] = useState(hosts[0] ?? null);
  const expired = useDeadlinePassed(selected?.expiresAt ?? null);
  const host = (selected && !expired && hosts.includes(selected) ? selected : hosts[0]) ?? null;
  if (selected && !expired && !hosts.includes(selected)) select(hosts[0] ?? null);
  const [returnedAt, setReturnedAt] = useState(Date.now);
  const refresh = useStableCallback(() => setReturnedAt(Date.now()));
  const { visible } = useSyncExternalStore(subscribeDocumentActivity, getDocumentActivity);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the board can change on another device while this window is away
  useEffect(() => subscribeDocumentReturn(refresh), [refresh]);
  const now = useNowAfter(Math.max(nowMs, returnedAt));
  const { date, timeZone } = localDay(now, locale);
  const revision = useMatterBotsRevision();
  const identities = roster
    .find((entry) => entry.environmentId === host?.environmentId)
    ?.bots.map((bot) => [
      bot.remoteBotId,
      bot.defaultConversationId,
      bot.name,
      bot.metadata["activity"] === "offline",
    ]);
  const label = (item: BotDayHost) =>
    hosts.some((other) => other !== item && other.label === item.label)
      ? `${item.label} · ${item.environmentId.slice(0, 8)}`
      : item.label;
  const picker = hosts.length > 1;
  return (
    <>
      <DialogHeader>
        <DialogTitle>{gt`Today`}</DialogTitle>
        <DialogDescription>{host && !picker ? `${date} · ${host.label}` : date}</DialogDescription>
        {picker ? (
          <Select
            value={host?.environmentId ?? null}
            onValueChange={(id) => select(hosts.find((item) => item.environmentId === id) ?? null)}
          >
            <SelectTrigger size="sm" aria-label={gt`Computer`}>
              <SelectValue>{host ? label(host) : gt`Choose a computer`}</SelectValue>
            </SelectTrigger>
            <SelectPopup alignItemWithTrigger={false}>
              {hosts.map((item) => (
                <SelectItem key={item.environmentId} value={item.environmentId}>
                  {label(item)}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        ) : null}
      </DialogHeader>
      {hosts.length === 0 ? (
        <DialogPanel>
          <Empty>
            <EmptyHeader>
              <EmptyTitle>{gt`No connected bot computers`}</EmptyTitle>
              <EmptyDescription>
                {gt`Reconnect a computer running Matter Bots to see today's summary.`}
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        </DialogPanel>
      ) : host && visible ? (
        <DialogPanel>
          <HostBrief
            key={JSON.stringify([
              host.environmentId,
              host.sessionId,
              revision,
              identities,
              date,
              timeZone,
              returnedAt,
            ])}
            host={host}
            nowMs={now}
            timeZone={timeZone}
            refresh={refresh}
            close={close}
          />
        </DialogPanel>
      ) : null}
    </>
  );
}

interface BriefProps {
  host: BotDayHost;
  nowMs: number;
  timeZone: string;
  refresh: () => void;
  close: () => void;
}

function HostBrief(props: BriefProps) {
  const gt = useGT();
  const registry = useContext(RegistryContext);
  const { host } = props;
  const roster = useMatterBotsQuery(host.environmentId, async (signal) => {
    if (!currentBotDayHost(registry, host)) return null;
    const bots = await matterBotsApi.list(
      matterApiConfigFor(host.prepared),
      AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
    );
    return currentBotDayHost(registry, host) ? decodeBots(bots) : null;
  });
  if (roster.loading) return <p role="status" className="mk-empty">{gt`Loading…`}</p>;
  if (!roster.data || roster.error) {
    return (
      <div className="mk-empty" role="status">
        {gt`Could not load bots`}
        <Button variant="outline" size="xs" onClick={props.refresh}>{gt`Retry`}</Button>
      </div>
    );
  }
  return <DayRows {...props} bots={roster.data} />;
}

function DayRows({
  host,
  bots,
  nowMs,
  timeZone,
  refresh,
  close,
}: BriefProps & { bots: readonly MatterBot[] }) {
  const gt = useGT();
  const messages = useMessages();
  const locale = useLocale();
  const registry = useContext(RegistryContext);
  const navigate = useNavigate();
  const openThread = useOpenThreadPage();
  const { isMobile, setOpenMobile } = useSidebarMobile();
  const { environmentId } = host;
  const [keys] = useRoutineReviewKeys();
  const reviewed = new Set(keys);
  const isReviewed = (task: ScheduledTask, source: "incident" | "turn") => {
    if (!reviewed.size) return false;
    const issue = botWatchOutcome(task, (at) => at, messages)?.issues.find(({ kind }) =>
      source === "turn" ? kind === "turn" : kind === "missed" || kind === "check",
    );
    const key = issue && routineReviewKey(environmentId, task, issue);
    return !!key && reviewed.has(key);
  };
  // The shared subscription normally stays warm for five minutes. This copy lives only for this open session.
  const [schedule] = useState(() =>
    serverEnvironment.scheduledTasksLive({ environmentId, input: {} }).pipe(Atom.setIdleTTL(0)),
  );
  const live = useAtomValue(schedule);
  const [answerBy] = useState(() => deadlineAfter(15_000));
  const unanswered = useDeadlinePassed(live._tag === "Initial" ? answerBy : null);
  const board = useMatterBotsQuery(environmentId, async (signal) => {
    if (!currentBotDayHost(registry, host)) return null;
    const result = await matterApiRequest<unknown>(
      matterApiConfigFor(host.prepared),
      "/api/mattr/tasks",
      {
        signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
      },
    );
    if (!currentBotDayHost(registry, host)) return null;
    return decodeTasks(result).tasks.filter(
      (task) => task.linkedThreadRef?.environmentId === environmentId,
    );
  });
  const shells = useVisibleThreadShells();
  const routines = live._tag === "Success" ? live.value.tasks : null;
  const now = useNowAfter(live._tag === "Success" ? Math.max(nowMs, live.timestamp) : nowMs);
  const input = {
    environmentId,
    bots,
    nowMs: now,
    timeZone,
    isReviewed,
    tasks: board.data,
    routines,
  };
  const rows = buildBotDayBrief({ ...input, shells });
  const open = useStableCallback((row: BotDayRow, at: number) => {
    if (!currentBotDayHost(registry, host)) return;
    const latest = registry.get(schedule);
    const current = buildBotDayBrief({
      ...input,
      nowMs: at,
      shells: registry.get(environmentThreadShells.visibleThreadShellsAtom),
      routines: latest._tag === "Success" ? latest.value.tasks : null,
    });
    if (
      !current.some(
        (item) =>
          item.key === row.key &&
          item.threadId === row.threadId &&
          item.routineId === row.routineId,
      )
    ) {
      refresh();
      return;
    }
    close();
    if (isMobile) setOpenMobile(false);
    if (row.routineId) {
      void navigate({
        to: "/settings/scheduled-tasks",
        search: { environmentId, taskId: row.routineId },
      });
    } else {
      openThread({ environmentId, threadId: row.threadId });
    }
  });

  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const deadline = new Intl.DateTimeFormat(locale, {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });
  const time = ({ at, kind, routineId }: BotDayRow) => {
    if (!at || kind === "dueToday") return null;
    if (kind === "overdue" || kind === "upcoming")
      return deadline.format(new Date(at + "T00:00:00Z"));
    const value = formatDayAwareTimestamp(at, timestampFormat, nowMs, undefined, messages);
    return routineId && (kind === "completed" || kind === "replyFailed" || kind === "running")
      ? gt`Started ${{ time: value }}`
      : value;
  };

  const [limit, setLimit] = useState(5);
  const loading = board.loading || (live._tag === "Initial" && !unanswered);
  const partial = [
    (unanswered || live._tag === "Failure") && gt`Routines unavailable`,
    !board.loading && !board.data && gt`Task deadlines unavailable`,
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <div>
      {rows.length ? (
        <ul>
          {rows.slice(0, limit).map((row) => {
            const [Icon, text] = status[row.kind];
            const action = row.routineId ? gt`View routine` : gt`Open chat`;
            const state =
              row.kind === "running" && row.routineId ? gt`Awaiting reply` : messages(text);
            const detail = [
              state,
              row.botName !== row.title && row.botName,
              time(row),
              row.linkedChatTitle !== row.botName &&
                row.linkedChatTitle !== row.title &&
                row.linkedChatTitle,
            ]
              .filter(Boolean)
              .join(" · ");
            return (
              <li key={row.key}>
                <button
                  type="button"
                  className="mk-row w-full focus-visible:outline-2 focus-visible:outline-ring"
                  onClick={() => open(row, Date.now())}
                >
                  <Icon aria-hidden />
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5 py-1.5">
                    <span className="line-clamp-2 font-medium wrap-anywhere">{row.title}</span>
                    <span className="text-xs text-muted-foreground wrap-anywhere">{detail}</span>
                  </span>
                  <span
                    className={
                      row.linkedChatTitle ? "shrink-0 text-xs text-muted-foreground" : "sr-only"
                    }
                  >
                    {action}
                  </span>
                  <ChevronRightIcon aria-hidden />
                </button>
              </li>
            );
          })}
          {rows.length > 5 ? (
            <li className="flex justify-center pt-2">
              <Button
                size="xs"
                variant="ghost"
                onClick={() => setLimit(rows.length > limit ? limit + 10 : 5)}
              >
                {rows.length > limit ? gt`Show more` : gt`Show less`}
              </Button>
            </li>
          ) : null}
        </ul>
      ) : !loading ? (
        <div className="mk-empty" role="status">
          <CalendarDaysIcon aria-hidden />
          <p className="mk-empty-title">{gt`Nothing to show today`}</p>
          <p>{gt`Decisions, deadlines and activity from visible bot chats appear here.`}</p>
        </div>
      ) : null}
      {loading ? (
        <p
          role="status"
          className="py-2 text-center text-xs text-muted-foreground"
        >{gt`Loading…`}</p>
      ) : null}
      {partial ? (
        <div
          role="status"
          className="flex items-center justify-between gap-2 px-2 pt-2 text-xs text-muted-foreground"
        >
          {partial}
          <Button variant="outline" size="xs" onClick={refresh}>{gt`Retry`}</Button>
        </div>
      ) : null}
    </div>
  );
}
