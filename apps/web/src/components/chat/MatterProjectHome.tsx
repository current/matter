import { useAtomValue } from "@effect/atom-react";
import { Link } from "@tanstack/react-router";
import { parseScopedProjectKey, scopedProjectKey } from "@t3tools/client-runtime/environment";
import {
  compactAge,
  timelineRaisesHand,
  withDescendantWork,
  withNativeSubagentWork,
  withOrchestratorAsks,
  workingDescendantSince,
  workingNativeSubagentKeys,
  withMachinesAway,
} from "@t3tools/client-runtime/matter/timeline-feed";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { filterVisibleThreadListThreads } from "@t3tools/client-runtime/state/thread-list";
import { resolveThreadCurrentPullRequestLink } from "@t3tools/client-runtime/thread-pull-requests";
import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ScopedProjectRef } from "@t3tools/contracts/environment";
import { matterBotFamilyBotId } from "@t3tools/contracts/orchestrationV2";
import { machinesAwayAtom } from "../../state/presentation";
import { useFormattingLocale } from "~/i18n/I18nProvider";
import { useGT, plural, part } from "gt-react";
import { CheckIcon, ArrowRightIcon, GitBranchIcon, MonitorIcon } from "lucide-react";
import { useState } from "react";
import * as Atom from "effect/reactivity/Atom";
import { useNowMinute } from "~/hooks/useNowMinute";
import { useDelegatedUnderParent, useQuietThreadShells } from "~/state/entities";
import { environmentThreadShells } from "~/state/threads";
import { useEnvironmentProvidersIgnoringCheckedAt } from "~/state/environments";
import { PULL_REQUEST_STATE_PRESENTATION } from "../pullRequest/pullRequestIcons";
import { WorktreeGlyph, SpinnerGlyph, WaitingGlyph } from "../sidebar/matter/MatterTimelineIcons";
import { toMatterThreadItem } from "../sidebar/matter/matterSidebar.logic";
import { Badge } from "../ui/badge";
import { InlineButton } from "../ui/button";
import { Empty, EmptyDescription } from "../ui/empty";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import { useMatterOrchestratorSummaries } from "./matterOrchestrator.matter";
import { attachListedAncestors } from "../sidebar/matter/matterFinalSidebar.logic";
import { isShownUnderParent } from "@t3tools/client-runtime/state/threads";
import { DiffStatLabel } from "./DiffStatLabel";
import { ProviderInstanceIcon } from "./ProviderInstanceIcon";

const card = "rounded-xl border border-border/60 bg-card";

function projectThreads(
  threads: ReadonlyArray<EnvironmentThreadShell>,
  delegatedUnderParent: ReadonlySet<string>,
  project: ScopedProjectRef,
) {
  return filterVisibleThreadListThreads(
    threads.filter(
      (thread) =>
        thread.environmentId === project.environmentId &&
        thread.projectId === project.projectId &&
        !matterBotFamilyBotId(thread),
    ),
    { delegatedUnderParent },
  );
}

function useProjectThreads(project: ScopedProjectRef) {
  return projectThreads(useQuietThreadShells(), useDelegatedUnderParent(), project);
}

const NO_PROJECT = Atom.make(false);
const projectHasThreadsAtom = Atom.family((key: string) => {
  const project = parseScopedProjectKey(key);
  return Atom.make(
    (get) =>
      project !== null &&
      projectThreads(
        get(environmentThreadShells.quietThreadShellsAtom),
        get(environmentThreadShells.delegatedUnderParentAtom),
        project,
      ).length > 0,
  );
});

export function useProjectHasThreads(project: ScopedProjectRef | null): boolean {
  return useAtomValue(project ? projectHasThreadsAtom(scopedProjectKey(project)) : NO_PROJECT);
}

export function ProjectMetadata({
  project,
  host,
  branch,
}: {
  project: ScopedProjectRef;
  host: string | undefined;
  branch: string | null;
}) {
  const gt = useGT();
  const threads = useProjectThreads(project);
  const worktrees = new Set(
    threads.flatMap((thread) =>
      thread.worktreePath && thread.settledOverride !== "settled" ? [thread.worktreePath] : [],
    ),
  );
  const count = worktrees.size;
  return (
    <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-muted-foreground text-xs">
      {host && (
        <span className="flex min-w-0 max-w-full items-center gap-1">
          <MonitorIcon className="size-3.5 shrink-0" />
          <SharedTooltipTrigger render={<span className="truncate" />} label={host}>
            {host}
          </SharedTooltipTrigger>
        </span>
      )}
      {branch && (
        <span className="flex min-w-0 max-w-full items-center gap-1">
          <GitBranchIcon className="size-3.5 shrink-0" />
          <SharedTooltipTrigger render={<span className="truncate" />} label={branch}>
            {branch}
          </SharedTooltipTrigger>
        </span>
      )}
      {worktrees.size > 0 && (
        <span className="flex items-center gap-1">
          <WorktreeGlyph className="size-3.5" />
          {gt`${plural({ count }, { one: part`${{ count }} active worktree`, other: part`${{ count }} active worktrees` })}`}
        </span>
      )}
    </div>
  );
}

function useProjectRows(project: ScopedProjectRef, nowIso: string) {
  const threads = useProjectThreads(project);
  const providers = useEnvironmentProvidersIgnoringCheckedAt().get(project.environmentId);
  const shells = useQuietThreadShells();
  const delegatedUnderParent = useDelegatedUnderParent();
  // The sidebar and project home share a single orchestrator snapshot keyed by environment list.
  const summaries = useMatterOrchestratorSummaries(
    [...new Set(shells.map((thread) => thread.environmentId))].toSorted(),
  );
  const children = shells.filter(
    (thread) =>
      thread.archivedAt === null &&
      !thread.lineage.sideChat &&
      !thread.lineage.workflowStep &&
      isShownUnderParent(
        { environmentId: thread.environmentId, threadId: thread.id },
        thread.lineage,
        delegatedUnderParent,
      ),
  );
  const away = useAtomValue(machinesAwayAtom);
  const childItems = withMachinesAway(
    withNativeSubagentWork(
      children.map((thread) => toMatterThreadItem(thread, null, nowIso)),
      workingNativeSubagentKeys(shells),
    ),
    away,
  );
  const needsParents = new Set(
    attachListedAncestors(
      childItems.filter((item) => item.attention === "needs"),
      shells,
    ).map((child) => child.ancestorKey),
  );
  const listed = threads.map((thread) => {
    const instance = thread.runtime?.providerInstanceId ?? thread.modelSelection.instanceId;
    const provider = providers?.find((entry) => entry.instanceId === instance);
    const item = toMatterThreadItem(thread, null, nowIso, provider?.driver);
    const snapshot = resolveThreadCurrentPullRequestLink(thread.pullRequests)?.snapshot;
    return {
      ...item,
      instance,
      agent: provider?.displayName ?? item.providerName ?? instance,
      snapshot,
    };
  });
  const working = workingDescendantSince([...listed, ...childItems]);
  return withMachinesAway(
    withOrchestratorAsks(withDescendantWork(listed, working), summaries),
    away,
  )
    .map((item) => ({ ...item, needs: timelineRaisesHand(item, needsParents) }))
    .sort((a, b) => b.activityAt.localeCompare(a.activityAt));
}

type Row = ReturnType<typeof useProjectRows>[number];

function AgentIcon({ row }: { row: Row }) {
  return (
    <SharedTooltipTrigger
      label={row.agent}
      render={<span className="flex size-4 shrink-0 items-center justify-center" />}
    >
      {row.driver ? (
        <ProviderInstanceIcon
          driverKind={row.driver}
          displayName={row.agent}
          iconClassName="size-3.5"
        />
      ) : (
        <span>{row.agent.slice(0, 1)}</span>
      )}
    </SharedTooltipTrigger>
  );
}

export function MatterProjectHome({
  project,
  onOpen,
}: {
  project: ScopedProjectRef;
  onOpen: (id: ThreadId) => void;
}) {
  const gt = useGT();
  const nowIso = `${useNowMinute()}:00Z`;
  const rows = useProjectRows(project, nowIso);
  const [view, setView] = useState("threads");
  const [filter, setFilter] = useState("all");
  const [limit, setLimit] = useState(10);
  const filters = [
    { value: "all", label: gt`All`, rows },
    {
      value: "active",
      label: gt`Active`,
      rows: rows.filter((row) => row.attention === "running" && !row.needs),
    },
    { value: "needs", label: gt`Needs you`, rows: rows.filter((row) => row.needs) },
    { value: "pr", label: gt`PRs`, rows: rows.filter((row) => row.pullRequest) },
  ];
  const filtered = filters.find((entry) => entry.value === filter)?.rows ?? rows;
  return (
    <section
      data-testid="project-home"
      className="mx-auto mt-4 w-full max-w-(--chat-content-max-width) space-y-3 pb-10 text-sm"
    >
      {rows.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <ToggleGroup
            value={[view]}
            onValueChange={([value]) => {
              if (value) setView(value);
            }}
          >
            <Toggle value="threads">{gt`Threads`}</Toggle>
            <Toggle value="activity">{gt`Activity`}</Toggle>
          </ToggleGroup>
          {view === "threads" && (
            <div className="max-w-full overflow-x-auto">
              <ToggleGroup
                variant="segmented"
                size="segmented"
                value={[filter]}
                onValueChange={([value]) => {
                  if (value) {
                    setFilter(value);
                    setLimit(10);
                  }
                }}
              >
                {filters.map((entry) => (
                  <Toggle key={entry.value} value={entry.value}>
                    <span
                      className={
                        entry.value === "needs" && entry.rows.length ? "text-warning" : undefined
                      }
                    >
                      <span>{entry.label}</span>{" "}
                      <span className="tabular-nums opacity-80">{entry.rows.length}</span>
                    </span>
                  </Toggle>
                ))}
              </ToggleGroup>
            </div>
          )}
        </div>
      )}
      {rows.length === 0 ? (
        <div className={card}>
          <Empty>
            <EmptyDescription>{gt`No threads yet`}</EmptyDescription>
          </Empty>
        </div>
      ) : view === "activity" ? (
        <Activity rows={rows} now={nowIso} />
      ) : filtered.length === 0 ? (
        <div className={card}>
          <Empty>
            <EmptyDescription>{gt`No threads found`}</EmptyDescription>
          </Empty>
        </div>
      ) : (
        <div className={`${card} divide-y divide-border/50 overflow-hidden`}>
          {filtered.slice(0, limit).map((row) => {
            const pr = row.pullRequest && PULL_REQUEST_STATE_PRESENTATION[row.pullRequest.state];
            const diff = row.snapshot;
            return (
              <button
                key={row.key}
                type="button"
                onClick={() => onOpen(row.ref.threadId)}
                className="flex min-h-13 w-full cursor-pointer items-center gap-2.5 px-4 py-2 text-left text-muted-foreground text-xs hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
              >
                <span className="flex size-4 shrink-0 items-center justify-center" aria-hidden>
                  {row.needs ? (
                    <span className="size-2 rounded-full bg-warning" />
                  ) : row.attention === "running" ? (
                    row.waitsOnBackground ? (
                      <WaitingGlyph className="size-3.5" />
                    ) : (
                      <SpinnerGlyph className="size-3.5 visible-animate-spin text-(--mk-success)" />
                    )
                  ) : row.failed ? (
                    <span className="size-2 rounded-full bg-current text-destructive" />
                  ) : row.unread ? (
                    <span className="size-1.5 rounded-full bg-primary" />
                  ) : (
                    <CheckIcon className="size-3.5" />
                  )}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-foreground text-sm" dir="auto">
                    {row.title}
                  </span>
                  {row.branch && (
                    <span className="block truncate font-mono text-2xs">{row.branch}</span>
                  )}
                </span>
                {row.settled && <span>{gt`Settled`}</span>}
                {row.pullRequest && pr && (
                  <Badge variant="secondary">
                    <span className={`inline-flex items-center gap-1 ${pr.toneClassName}`}>
                      <pr.Icon className="size-3" />#{row.pullRequest.number}
                    </span>
                  </Badge>
                )}
                {diff?.additions != null && diff.deletions != null && (
                  <DiffStatLabel
                    layout="inline"
                    additions={diff.additions}
                    deletions={diff.deletions}
                  />
                )}
                <AgentIcon row={row} />
                <time dateTime={row.activityAt} className="min-w-8 text-right tabular-nums">
                  {compactAge(row.activityAt, Date.parse(nowIso))}
                </time>
              </button>
            );
          })}
          <div className="flex items-center justify-between bg-background/40 px-4 py-2.5 text-muted-foreground text-xs">
            {filtered.length > limit && (
              <InlineButton
                tone="muted"
                onClick={() => setLimit(limit + 10)}
              >{gt`Show more`}</InlineButton>
            )}
            <Link
              to="/settings/archived"
              className="ml-auto inline-flex items-center gap-1 hover:text-foreground"
            >
              {gt`View archived threads`}
              <ArrowRightIcon className="size-3" />
            </Link>
          </div>
        </div>
      )}
    </section>
  );
}

function localDay(date: Date) {
  return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86400000;
}

const levels = [
  "bg-foreground/8",
  "bg-foreground/25",
  "bg-foreground/45",
  "bg-foreground/65",
  "bg-foreground/90",
];

function Activity({ rows, now }: { rows: Row[]; now: string }) {
  const gt = useGT();
  const locale = useFormattingLocale();
  const today = new Date(now);
  const last = localDay(today);
  const monday = last - ((today.getDay() + 6) % 7);
  const first = monday - 51 * 7;
  const counts = new Map<number, number>();
  const agents = new Map<string, { row: Row; count: number }>();
  for (const row of rows) {
    const date = localDay(new Date(row.createdAt));
    if (date < first || date > last) continue;
    counts.set(date, (counts.get(date) ?? 0) + 1);
    if (date >= monday)
      agents.set(row.instance, { row, count: (agents.get(row.instance)?.count ?? 0) + 1 });
  }
  const ranked = [...agents.values()].sort((a, b) => b.count - a.count);
  const busiest = [...counts].sort((a, b) => b[1] - a[1])[0];
  const format = new Intl.DateTimeFormat(locale, {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
  const label = (day: number) => format.format(day * 86400000);
  const month = new Intl.DateTimeFormat(locale, { month: "short", timeZone: "UTC" });
  const weekday = new Intl.DateTimeFormat(locale, { weekday: "short", timeZone: "UTC" });
  if (!busiest)
    return (
      <div className={card}>
        <Empty>
          <EmptyDescription>{gt`No threads in the last 52 weeks`}</EmptyDescription>
        </Empty>
      </div>
    );
  const summary = gt`Threads started · 52 weeks`;
  const peak = gt`Busiest day`;
  return (
    <div className="space-y-3 text-muted-foreground text-xs">
      <div className={`${card} px-4 py-3`}>
        <div className="flex flex-wrap justify-between gap-2">
          <span className="font-medium text-foreground">{summary}</span>
          <span>
            {peak} · {label(busiest[0])} · {busiest[1]}
          </span>
        </div>
        <div className="mt-3 overflow-x-auto">
          <div
            role="img"
            aria-label={`${summary}. ${peak} · ${label(busiest[0])} · ${busiest[1]}`}
            className="grid min-w-[610px] grid-cols-[auto_1fr] gap-x-2 gap-y-1 text-3xs"
          >
            <div className="col-start-2 grid grid-cols-52 gap-0.5">
              {Array.from({ length: 52 }, (_, week) => {
                const date = new Date((first + week * 7) * 86400000);
                if (date.getUTCDate() > 7 || week > 49) return null;
                return (
                  <span
                    key={week}
                    className="col-span-3 truncate"
                    style={{ gridColumnStart: week + 1 }}
                  >
                    {month.format(date)}
                  </span>
                );
              })}
            </div>
            <div className="grid grid-rows-7 items-center gap-0.5 leading-none">
              {[0, 2, 4].map((offset) => (
                <span key={offset} style={{ gridRowStart: offset + 1 }}>
                  {weekday.format((first + offset) * 86400000)}
                </span>
              ))}
            </div>
            <div
              className="grid grid-flow-col grid-cols-52 grid-rows-7 gap-0.5"
              data-testid="activity-calendar"
            >
              {Array.from({ length: last - first + 1 }, (_, index) => {
                const day = first + index;
                const count = counts.get(day) ?? 0;
                const description = `${label(day)} · ${count}`;
                return (
                  <SharedTooltipTrigger
                    key={day}
                    label={description}
                    render={
                      <span
                        className={`aspect-square rounded-xs hover:ring-1 hover:ring-foreground/60 ${levels[Math.ceil((4 * count) / busiest[1])]}`}
                      />
                    }
                  />
                );
              })}
            </div>
          </div>
        </div>
        <div className="mt-2 flex items-center justify-end gap-1 text-2xs">
          {gt({ context: "heatmap intensity" })`Less`}
          {levels.map((level) => (
            <span key={level} className={`size-2.5 rounded-xs ${level}`} />
          ))}
          {gt({ context: "heatmap intensity" })`More`}
        </div>
      </div>
      <div className={`${card} px-4 py-3`}>
        <h2 className="mb-2 font-medium text-foreground">{gt`This week · By agent`}</h2>
        {ranked.length === 0 && <p>{gt`No threads this week`}</p>}
        {ranked.map(({ row, count }) => (
          <div className="flex h-8 items-center gap-2" key={row.instance}>
            <AgentIcon row={row} />
            <span className="w-1/4 truncate">{row.agent}</span>
            <div className="h-1 flex-1 rounded-full bg-foreground/8">
              <div
                className="h-full rounded-full bg-foreground/60"
                style={{ width: `${(100 * count) / (ranked[0]?.count ?? 1)}%` }}
              />
            </div>
            <span className="min-w-7 text-right tabular-nums">{count}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
