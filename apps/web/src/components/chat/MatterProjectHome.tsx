import { compactAge } from "@t3tools/client-runtime/matter/timeline-feed";
import { filterVisibleThreadListThreads } from "@t3tools/client-runtime/state/thread-list";
import { resolveThreadCurrentPullRequestLink } from "@t3tools/client-runtime/thread-pull-requests";
import type { ScopedProjectRef, ThreadId } from "@t3tools/contracts";
import { useFormattingLocale } from "~/i18n/I18nProvider";
import { useGT } from "gt-react";
import {
  CircleAlertIcon,
  CircleCheckIcon,
  CircleDotIcon,
  GitBranchIcon,
  MonitorIcon,
} from "lucide-react";
import { useState } from "react";
import { useNowMinute } from "~/hooks/useNowMinute";
import { useDelegatedUnderParent, useQuietThreadShells } from "~/state/entities";
import { useEnvironmentProvidersIgnoringCheckedAt } from "~/state/environments";
import { PULL_REQUEST_STATE_PRESENTATION } from "../pullRequest/pullRequestIcons";
import { WorktreeGlyph, SpinnerGlyph } from "../sidebar/matter/MatterTimelineIcons";
import { toMatterThreadItem } from "../sidebar/matter/matterSidebar.logic";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Empty, EmptyDescription } from "../ui/empty";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import { DiffStatLabel } from "./DiffStatLabel";
import { ProviderInstanceIcon } from "./ProviderInstanceIcon";

function useProjectThreads(project: ScopedProjectRef) {
  const threads = useQuietThreadShells();
  const delegatedUnderParent = useDelegatedUnderParent();
  return filterVisibleThreadListThreads(
    threads.filter(
      (thread) =>
        thread.environmentId === project.environmentId && thread.projectId === project.projectId,
    ),
    { delegatedUnderParent },
  );
}

export function ProjectMetadata({
  project,
  host,
  branch,
  path,
}: {
  project: ScopedProjectRef;
  host: string | undefined;
  branch: string | null;
  path: string;
}) {
  const gt = useGT();
  const threads = useProjectThreads(project);
  const worktrees = new Set(
    threads.flatMap((thread) =>
      thread.worktreePath && thread.settledOverride !== "settled" ? [thread.worktreePath] : [],
    ),
  );
  return (
    <div className="mt-1 flex w-full items-center gap-3 text-muted-foreground text-xs">
      <SharedTooltipTrigger
        render={<span className="min-w-0 flex-1 truncate" dir="ltr" />}
        label={path}
      >
        {path}
      </SharedTooltipTrigger>
      {host && (
        <span className="flex max-w-1/4 items-center gap-1">
          <MonitorIcon className="size-3.5 shrink-0" />
          <SharedTooltipTrigger render={<span className="truncate" />} label={host}>
            {host}
          </SharedTooltipTrigger>
        </span>
      )}
      {branch && (
        <span className="flex max-w-1/4 items-center gap-1">
          <GitBranchIcon className="size-3.5 shrink-0" />
          <SharedTooltipTrigger render={<span className="truncate" />} label={branch}>
            {branch}
          </SharedTooltipTrigger>
        </span>
      )}
      {worktrees.size > 0 && (
        <SharedTooltipTrigger
          render={<span className="flex shrink-0 items-center gap-1" />}
          label={gt`Worktrees`}
        >
          <WorktreeGlyph className="size-3.5" />
          {worktrees.size}
        </SharedTooltipTrigger>
      )}
    </div>
  );
}

function useProjectRows(project: ScopedProjectRef, nowIso: string) {
  const threads = useProjectThreads(project);
  const providers = useEnvironmentProvidersIgnoringCheckedAt().get(project.environmentId);
  return threads
    .map((thread) => {
      const instance = thread.runtime?.providerInstanceId ?? thread.modelSelection.instanceId;
      const provider = providers?.find((entry) => entry.instanceId === instance);
      const item = toMatterThreadItem(thread, null, nowIso, provider?.driver);
      const snapshot = resolveThreadCurrentPullRequestLink(thread.pullRequests)?.snapshot;
      return {
        ...item,
        instance,
        agent: provider?.displayName ?? item.providerName ?? instance,
        snapshot,
        needs: item.attention === "needs" || (item.failed && item.unread),
      };
    })
    .filter((item) => !item.botId)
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
  const filtered = rows.filter((row) =>
    filter === "active"
      ? row.attention === "running"
      : filter === "needs"
        ? row.needs
        : filter === "pr"
          ? row.pullRequest
          : true,
  );
  return (
    <section
      data-testid="project-home"
      className="mx-auto mt-4 w-full max-w-(--chat-content-max-width) pb-10 text-sm"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-border border-b pb-2">
        <ToggleGroup
          value={[view]}
          onValueChange={([value]) => {
            if (value) setView(value);
          }}
        >
          <Toggle value="threads">{gt`Threads`}</Toggle>
          <Toggle value="activity">{gt`Activity`}</Toggle>
        </ToggleGroup>
        {view === "threads" && rows.length > 0 && (
          <ToggleGroup
            variant="default"
            size="segmented"
            value={[filter]}
            onValueChange={([value]) => {
              if (value) {
                setFilter(value);
                setLimit(10);
              }
            }}
          >
            <Toggle value="all">{gt`All`}</Toggle>
            <Toggle value="active">{gt`Active`}</Toggle>
            <Toggle value="needs">{gt`Needs you`}</Toggle>
            <Toggle value="pr">{gt`PRs`}</Toggle>
          </ToggleGroup>
        )}
      </div>
      {rows.length === 0 ? (
        <Empty>
          <EmptyDescription>{gt`No threads yet`}</EmptyDescription>
        </Empty>
      ) : view === "activity" ? (
        <Activity rows={rows} now={nowIso} />
      ) : filtered.length === 0 ? (
        <Empty>
          <EmptyDescription>{gt`No threads found`}</EmptyDescription>
        </Empty>
      ) : (
        <div className="pt-1">
          {filtered.slice(0, limit).map((row) => {
            const Status =
              row.needs || row.failed
                ? CircleAlertIcon
                : row.attention === "running"
                  ? SpinnerGlyph
                  : row.unread
                    ? CircleDotIcon
                    : CircleCheckIcon;
            const PrIcon =
              row.pullRequest && PULL_REQUEST_STATE_PRESENTATION[row.pullRequest.state].Icon;
            const diff = row.snapshot;
            return (
              <button
                key={row.key}
                type="button"
                onClick={() => onOpen(row.ref.threadId)}
                className="flex h-10 w-full cursor-pointer items-center gap-2.5 rounded-lg px-2 text-left text-muted-foreground text-xs hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
              >
                <Status
                  className={
                    row.needs
                      ? "size-3.5 shrink-0 text-warning"
                      : row.attention === "running"
                        ? "size-3.5 shrink-0 text-primary"
                        : "size-3.5 shrink-0"
                  }
                />
                <span className="min-w-0 flex-1 truncate text-foreground text-sm" dir="auto">
                  {row.title}
                </span>
                {row.branch && (
                  <span className="flex max-w-1/4 items-center gap-1">
                    <GitBranchIcon className="size-3 shrink-0" />
                    <span className="truncate">{row.branch}</span>
                  </span>
                )}
                {row.pullRequest && PrIcon && (
                  <Badge variant="secondary">
                    <PrIcon />#{row.pullRequest.number}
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
          {filtered.length > limit && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setLimit(limit + 10)}
            >{gt`Show more`}</Button>
          )}
        </div>
      )}
    </section>
  );
}

function localDay(date: Date) {
  return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86400000;
}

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
  if (!busiest)
    return (
      <Empty>
        <EmptyDescription>{gt`No threads in the last 52 weeks`}</EmptyDescription>
      </Empty>
    );
  return (
    <div className="pt-4 text-muted-foreground text-xs">
      <div className="flex flex-wrap justify-between gap-2">
        <span>{gt`Threads started · 52 weeks`}</span>
        <span>
          {gt`Busiest day`} · {label(busiest[0])} · {busiest[1]}
        </span>
      </div>
      <div
        className="mt-3 grid grid-flow-col grid-cols-52 grid-rows-7 gap-0.5"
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
                  aria-label={description}
                  className="aspect-square rounded-xs bg-foreground/8 hover:ring-1 hover:ring-foreground/60"
                  style={
                    count
                      ? {
                          backgroundColor: `color-mix(in srgb, var(--foreground) ${22 + 64 * Math.sqrt(count / busiest[1])}%, transparent)`,
                        }
                      : undefined
                  }
                />
              }
            />
          );
        })}
      </div>
      <h2 className="mt-6 mb-2 font-medium text-foreground">{gt`This week · By agent`}</h2>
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
  );
}
