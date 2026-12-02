/* oxlint-disable shadcn/no-unknown-classes -- the `mfs-*` classes come from the fork stylesheet matter/sidebar.css, which loads outside Tailwind. */
import { Menu as MenuPrimitive } from "@base-ui/react/menu";
import type { MatterCloudRun } from "@t3tools/client-runtime/matter/cloud-runs";
import { useNavigate, useLocation } from "@tanstack/react-router";
import { useGT } from "gt-react";
import {
  ArrowUpDownIcon,
  BellIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  ClockIcon,
  InboxIcon,
  ListChecksIcon,
  SearchIcon,
  SquarePenIcon,
  XIcon,
} from "lucide-react";
import { useState, type KeyboardEvent, type MouseEvent as ReactMouseEvent } from "react";

import { openContextMenuFromKeyboard } from "../../../contextMenuSource";
import { shortcutLabelForCommand } from "../../../keybindings";
import { readIssueListPreferences } from "../../issue/issueListPreferences";
import { IssueGlyph } from "../../issue/issuePresentation";
import { PullRequestGlyph } from "../../pullRequest/pullRequestIcons";
import { readPullRequestListPreferences } from "../../pullRequest/pullRequestListPreferences";
import { useSidebarMobile } from "../../ui/sidebar";
import {
  buildThreadGroups,
  compactAge,
  countNeedsYou,
  countOpenPullRequests,
  indexChildrenByParent,
  parentsWithNeedsChild,
  shouldAutoExpand,
  subagentStatus,
  summarizeProjects,
  threadRowStatus,
  type MatterListFilter,
  type MatterThreadGroup,
} from "./matterFinalSidebar.logic";
import { filterThreadsByQuery, type MatterThreadItem } from "./matterSidebar.logic";
import {
  MatterBrandMenu,
  MatterCrew,
  MatterFooter,
  MatterMenuPopup,
  MatterMenuRadioItem,
  MatterProviderMark,
  useCrewBots,
} from "./MatterDefaultSidebarParts";
import { MatterDefaultCloudRunRow } from "./MatterCloudRunRows.matter";
import { MatterTip } from "./MatterSidebarParts";
import { StalledGlyph } from "./MatterTimelineIcons";
import {
  useMatterCollapsedGroups,
  useMatterInboxProjectFilter,
  useMatterSortMode,
} from "./matterSidebarStore";
import { MatterGoalModeGlyph } from "../../chat/MatterComposerModeControl.matter";
import type { MatterSidebarModel } from "./useMatterSidebarModel";
import { MatterRowTitle, menuAnchorOf, renameTriggers } from "./MatterSidebarActions.matter";
import { warmThreadOnPress } from "./matterThreadPressPrefetch";
import { MatterDesignNavItem } from "../../matterDesign/matterDesignEntry";
import { JumpHintBadge } from "../SidebarThreadRow";
import { defaultSubagentRows, matterNavigationOrder } from "./matterThreadNavigation.logic";
import { useMatterThreadShortcuts } from "./useMatterThreadShortcuts";
import { useMatterNoActivity } from "./useMatterNoActivity";

const SUBAGENT_PREVIEW_LIMIT = 5;
const NO_CLOUD_RUNS: ReadonlyArray<MatterCloudRun> = [];
const SEARCH_RESULT_LIMIT = 50;
const ALL_ACTIVITY = "__all__";
const NO_PROJECT_GROUP = "__none__";

const PR_GLYPH = {
  open: PullRequestGlyph.pullRequest,
  draft: PullRequestGlyph.draft,
  merged: PullRequestGlyph.merged,
  closed: PullRequestGlyph.closed,
} as const;

function rowMenuHandler(model: MatterSidebarModel, item: MatterThreadItem) {
  return (event: ReactMouseEvent) => {
    event.preventDefault();
    model.actions.openThreadMenu(item, menuAnchorOf(event));
  };
}

function noActivityLabel(gt: ReturnType<typeof useGT>): string {
  return gt("No activity", { $context: "thread status: agent has sent nothing" });
}

function ThreadTrailing({
  item,
  nowMs,
  quietSince,
  onOpen,
}: {
  item: MatterThreadItem;
  nowMs: number;
  quietSince: string | null;
  onOpen: () => void;
}) {
  const gt = useGT();
  const status = threadRowStatus(item, nowMs);
  const pr = item.pullRequest;
  if (status.tone === "muted" && pr !== null) {
    const Glyph = PR_GLYPH[pr.state];
    return (
      <span className="mfs-pr" data-state={pr.state}>
        <Glyph aria-hidden />
        {`#${pr.number}`}
      </span>
    );
  }
  if (quietSince !== null) {
    return (
      <MatterTip label={noActivityLabel(gt)} side="top">
        <span className="mfs-a" data-tone="quiet" aria-hidden onClick={onOpen}>
          {compactAge(quietSince, nowMs)}
          <StalledGlyph />
        </span>
      </MatterTip>
    );
  }
  return (
    <span className="mfs-a" data-tone={status.tone}>
      {status.age}
    </span>
  );
}

function SubagentRow({
  model,
  item,
  nowMs,
  jumpLabel,
}: {
  model: MatterSidebarModel;
  item: MatterThreadItem;
  nowMs: number;
  jumpLabel: string | undefined;
}) {
  const gt = useGT();
  const onContextMenu = rowMenuHandler(model, item);
  const status = subagentStatus(item, nowMs);
  const active = item.key === model.activeThreadKey;
  const label =
    status.age ??
    (status.tone === "needs"
      ? gt("Needs you")
      : status.tone === "failed"
        ? gt("Failed")
        : gt("Done"));
  return (
    <li data-matter-subagent={item.key}>
      <div
        className="mfs-sub"
        data-active={active ? "" : undefined}
        data-done={status.tone === "done" || status.tone === "failed" ? "" : undefined}
        onContextMenu={onContextMenu}
        onKeyDown={openContextMenuFromKeyboard}
      >
        <button
          type="button"
          className="mfs-hit"
          aria-label={item.title}
          aria-current={active ? "page" : undefined}
          onClick={() => model.actions.openThread(item)}
          onPointerDown={(event) => warmThreadOnPress(event, item.ref)}
          {...renameTriggers(model, item)}
        />
        <span className="mfs-pm">
          <MatterProviderMark driver={item.driver} />
        </span>
        <MatterRowTitle model={model} item={item} className="mfs-t" />
        {jumpLabel !== undefined ? (
          <JumpHintBadge label={jumpLabel} />
        ) : (
          <span className="mfs-st" data-tone={status.tone}>
            {label}
          </span>
        )}
      </div>
    </li>
  );
}

function ThreadRow({
  model,
  item,
  subagents,
  cloudRuns,
  expanded,
  onToggle,
  showAll,
  onShowAll,
  jumpLabels,
}: {
  model: MatterSidebarModel;
  item: MatterThreadItem;
  subagents: ReadonlyArray<MatterThreadItem>;
  cloudRuns: ReadonlyArray<MatterCloudRun>;
  expanded: boolean;
  onToggle: () => void;
  showAll: boolean;
  onShowAll: () => void;
  jumpLabels: ReadonlyMap<string, string> | null;
}) {
  const gt = useGT();
  const onContextMenu = rowMenuHandler(model, item);
  const active = item.key === model.activeThreadKey;
  const hasSubagents = subagents.length > 0 || cloudRuns.length > 0;
  const visible = defaultSubagentRows(subagents, {
    expanded: true,
    showAll,
    limit: SUBAGENT_PREVIEW_LIMIT,
  });
  const hidden = subagents.length - visible.length;
  const jumpLabel = jumpLabels?.get(item.key);
  const quietSince = useMatterNoActivity(
    item.ref,
    item.attention === "running" && !item.waitsOnBackground,
  );
  return (
    <li data-matter-thread-row={item.key}>
      <div
        className="mfs-row"
        data-active={active ? "" : undefined}
        data-unread={item.unread || item.attention === "needs" ? "" : undefined}
        onContextMenu={onContextMenu}
        onKeyDown={openContextMenuFromKeyboard}
      >
        <button
          type="button"
          className="mfs-hit"
          aria-label={item.title}
          aria-current={active ? "page" : undefined}
          aria-description={quietSince === null ? undefined : noActivityLabel(gt)}
          onClick={() => model.actions.openThread(item)}
          onPointerDown={(event) => warmThreadOnPress(event, item.ref)}
          {...renameTriggers(model, item)}
        />
        <span className="mfs-pm" data-parent={hasSubagents ? "" : undefined}>
          <MatterProviderMark driver={item.driver} />
          {hasSubagents ? (
            <button
              type="button"
              className="mfs-disclose"
              aria-expanded={expanded}
              aria-label={
                expanded
                  ? gt("Hide subagents of {title}", { title: item.title })
                  : gt("Show {count} subagents of {title}", {
                      count: subagents.length + cloudRuns.length,
                      title: item.title,
                    })
              }
              onClick={onToggle}
            >
              <ChevronRightIcon aria-hidden />
            </button>
          ) : null}
        </span>
        <MatterRowTitle model={model} item={item} className="mfs-t" />
        <MatterGoalModeGlyph mode={item.interactionMode} />
        {jumpLabel !== undefined ? (
          <JumpHintBadge label={jumpLabel} />
        ) : (
          <ThreadTrailing
            item={item}
            nowMs={model.nowMs}
            quietSince={quietSince}
            onOpen={() => model.actions.openThread(item)}
          />
        )}
      </div>
      {hasSubagents && expanded ? (
        <ul className="mfs-tree" aria-label={gt("Subagents of {title}", { title: item.title })}>
          {cloudRuns.map((run) => (
            <MatterDefaultCloudRunRow key={run.id} run={run} nowMs={model.nowMs} />
          ))}
          {visible.map((child) => (
            <SubagentRow
              key={child.key}
              model={model}
              item={child}
              nowMs={model.nowMs}
              jumpLabel={jumpLabels?.get(child.key)}
            />
          ))}
          {hidden > 0 ? (
            <li>
              <div className="mfs-sub">
                <button
                  type="button"
                  className="mfs-hit"
                  aria-label={gt("Show {count} more subagents", { count: hidden })}
                  onClick={onShowAll}
                />
                <span className="mfs-t mfs-more">{gt("{count} more", { count: hidden })}</span>
              </div>
            </li>
          ) : null}
        </ul>
      ) : null}
    </li>
  );
}

function ThreadGroup({
  model,
  group,
  childrenByParent,
  collapsed,
  onToggleCollapsed,
  isExpanded,
  onToggleExpanded,
  showsAll,
  onShowAll,
  jumpLabels,
}: {
  model: MatterSidebarModel;
  group: MatterThreadGroup;
  childrenByParent: ReadonlyMap<string, ReadonlyArray<MatterThreadItem>>;
  collapsed: boolean;
  onToggleCollapsed: (() => void) | null;
  isExpanded: (
    item: MatterThreadItem,
    subagents: ReadonlyArray<MatterThreadItem>,
    hasCloudRuns: boolean,
  ) => boolean;
  onToggleExpanded: (item: MatterThreadItem, expanded: boolean) => void;
  showsAll: ReadonlySet<string>;
  onShowAll: (item: MatterThreadItem) => void;
  jumpLabels: ReadonlyMap<string, string> | null;
}) {
  const gt = useGT();
  const name = group.name ?? gt("No project");
  return (
    <section
      aria-label={onToggleCollapsed ? name : gt("Recent")}
      data-matter-group={group.key ?? ""}
    >
      {onToggleCollapsed ? (
        <button
          type="button"
          className="mfs-lab"
          aria-expanded={!collapsed}
          data-menu-open={
            model.menu?.kind === "project" && model.menu.project.key === group.key ? "" : undefined
          }
          onClick={onToggleCollapsed}
          onContextMenu={
            group.key === null
              ? undefined
              : (event) => {
                  event.preventDefault();
                  model.actions.openProjectMenu(group.key!, menuAnchorOf(event));
                }
          }
          onKeyDown={group.key === null ? undefined : openContextMenuFromKeyboard}
        >
          <span>{name}</span>
          <em>{group.items.length}</em>
          {collapsed && group.items.some((item) => item.attention === "running") ? (
            <span
              role="img"
              aria-label={gt("Running")}
              className="mfs-dot"
              style={{ background: "var(--success)" }}
            />
          ) : null}
          <ChevronDownIcon
            aria-hidden
            className="mfs-fold"
            style={collapsed ? { rotate: "-90deg" } : undefined}
          />
        </button>
      ) : null}
      {collapsed ? null : (
        <ul>
          {group.items.map((item) => {
            const subagents = childrenByParent.get(item.key) ?? [];
            const cloudRuns = model.cloudRuns.get(item.key) ?? NO_CLOUD_RUNS;
            const expanded = isExpanded(item, subagents, cloudRuns.length > 0);
            return (
              <ThreadRow
                key={item.key}
                model={model}
                item={item}
                subagents={subagents}
                cloudRuns={cloudRuns}
                expanded={expanded}
                onToggle={() => onToggleExpanded(item, !expanded)}
                showAll={showsAll.has(item.key)}
                onShowAll={() => onShowAll(item)}
                jumpLabels={jumpLabels}
              />
            );
          })}
        </ul>
      )}
    </section>
  );
}

/**
 * The default Matter rail ("final choice"): brand row, search, New thread, a 2x2 nav grid, the
 * activity scope, project groups with nested subagents, Crew, and Footer A's usage meters.
 */
export function MatterDefaultSidebar({ model }: { model: MatterSidebarModel }) {
  const gt = useGT();
  const navigate = useNavigate();
  const pathname = useLocation({ select: (location) => location.pathname });
  const { isMobile, setOpenMobile } = useSidebarMobile();
  const { items, children, projects, activeThreadKey, nowMs, keybindings, actions } = model;
  const [storedProjectFilter, setProjectFilter] = useMatterInboxProjectFilter();
  const [sort, setSort] = useMatterSortMode();
  const [collapsedGroups, setCollapsedGroups] = useMatterCollapsedGroups();
  const [filter, setFilter] = useState<MatterListFilter>("all");
  const [query, setQuery] = useState("");
  const [expansion, setExpansion] = useState<Readonly<Record<string, boolean>>>({});
  const [showsAll, setShowsAll] = useState<ReadonlySet<string>>(new Set());
  const crew = useCrewBots();

  const closeMobile = () => {
    if (isMobile) setOpenMobile(false);
  };
  const projectFilter =
    storedProjectFilter !== null && projects.some((project) => project.key === storedProjectFilter)
      ? storedProjectFilter
      : null;
  const projectSummary = summarizeProjects(items);
  const childrenByParent = indexChildrenByParent(children);
  const needsChildParents = parentsWithNeedsChild(childrenByParent);
  const groups = buildThreadGroups(items, projects, {
    sort,
    projectFilter,
    filter,
    needsChildParents,
  });
  const needsCount = countNeedsYou(items, children) + crew.needsCount;
  const openPullRequests = countOpenPullRequests(items);
  const searching = query.trim().length > 0;
  const results = searching
    ? filterThreadsByQuery(
        [...items, ...children].filter(
          (item) => projectFilter === null || item.projectKey === projectFilter,
        ),
        query,
      ).slice(0, SEARCH_RESULT_LIMIT)
    : [];
  const atDefault = filter === "all" && projectFilter === null && !searching;
  const scopeName =
    projectFilter === null
      ? gt("All activity")
      : (projects.find((project) => project.key === projectFilter)?.name ?? gt("All activity"));
  const activeProjectKey =
    items.find((item) => item.key === activeThreadKey)?.projectKey ??
    children.find((item) => item.key === activeThreadKey)?.projectKey ??
    null;
  const searchHint = shortcutLabelForCommand(keybindings, "commandPalette.toggle") ?? "⌘K";
  const newThreadHint = shortcutLabelForCommand(keybindings, "chat.new");

  // A tree opened for the open thread stays open after leaving it (until toggled), so moving
  // between subagents never collapses a tree and shifts the rows under the pointer.
  const activeTreeKey =
    children.find((child) => child.key === activeThreadKey)?.ancestorKey ??
    (activeThreadKey !== null && childrenByParent.has(activeThreadKey) ? activeThreadKey : null);
  if (activeTreeKey !== null && expansion[activeTreeKey] === undefined) {
    setExpansion((current) => ({ ...current, [activeTreeKey]: true }));
  }
  const isExpanded = (
    item: MatterThreadItem,
    subagents: ReadonlyArray<MatterThreadItem>,
    hasCloudRuns: boolean,
  ) => expansion[item.key] ?? (hasCloudRuns || shouldAutoExpand(item, subagents, activeThreadKey));
  const onToggleExpanded = (item: MatterThreadItem, next: boolean) =>
    setExpansion((current) => ({ ...current, [item.key]: next }));
  const isGroupCollapsed = (group: MatterThreadGroup) =>
    sort === "project" &&
    filter === "all" &&
    collapsedGroups.includes(group.key ?? NO_PROJECT_GROUP);
  const navigationOrder = searching
    ? results
    : matterNavigationOrder(
        groups.flatMap((group) => (isGroupCollapsed(group) ? [] : group.items)),
        (row) => {
          const subagents = childrenByParent.get(row.key) ?? [];
          return defaultSubagentRows(subagents, {
            expanded: isExpanded(row, subagents, (model.cloudRuns.get(row.key)?.length ?? 0) > 0),
            showAll: showsAll.has(row.key),
            limit: SUBAGENT_PREVIEW_LIMIT,
          });
        },
      );
  const jumpLabels = useMatterThreadShortcuts(
    model,
    navigationOrder,
    children.find((child) => child.key === activeThreadKey)?.ancestorKey ?? null,
  );
  const toggleGroup = (key: string) =>
    setCollapsedGroups((current) =>
      current.includes(key) ? current.filter((entry) => entry !== key) : [...current, key],
    );
  const resetView = () => {
    setFilter("all");
    setProjectFilter(null);
    setQuery("");
  };
  const go = (to: () => void) => {
    closeMobile();
    to();
  };

  const onSearchKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Escape" && query !== "") {
      event.preventDefault();
      setQuery("");
    } else if (event.key === "Enter" && results[0]) {
      event.preventDefault();
      actions.openThread(results[0]);
      setQuery("");
    }
  };

  const nothingListed = groups.length === 0;

  return (
    <div className="mfs" data-matter-sidebar="default">
      <div className="mfs-ws">
        <MatterBrandMenu onNavigate={closeMobile} />
        <MatterTip label={gt("All activity")}>
          <button
            type="button"
            className="mfs-wi"
            aria-label={gt("Show all activity")}
            data-on={atDefault ? "" : undefined}
            onClick={resetView}
          >
            <InboxIcon aria-hidden />
          </button>
        </MatterTip>
      </div>

      <div className="mfs-hd">
        <label className="mfs-fld">
          <SearchIcon aria-hidden />
          <input
            type="text"
            role="searchbox"
            enterKeyHint="search"
            value={query}
            onChange={(event) => setQuery(event.currentTarget.value)}
            onKeyDown={onSearchKeyDown}
            placeholder={gt("Search threads")}
            aria-label={gt("Search threads")}
          />
          {query !== "" ? (
            <button
              type="button"
              className="mfs-clear"
              aria-label={gt("Clear thread search")}
              onClick={() => setQuery("")}
            >
              <XIcon aria-hidden />
            </button>
          ) : (
            <kbd className="mfs-kbd">{searchHint}</kbd>
          )}
        </label>
        <button
          type="button"
          className="mfs-nt"
          onClick={() => actions.newThread(projectFilter ?? activeProjectKey)}
        >
          <SquarePenIcon aria-hidden />
          {gt("New thread")}
          {newThreadHint ? <em>{newThreadHint}</em> : null}
        </button>
      </div>

      <nav className="mfs-qn" aria-label={gt("Sidebar navigation")}>
        <button
          type="button"
          className="mfs-ni"
          aria-current={pathname === "/tasks" ? "page" : undefined}
          onClick={() => go(() => void navigate({ to: "/tasks" }))}
        >
          <ListChecksIcon aria-hidden />
          <span>{gt("Tasks")}</span>
        </button>
        <button
          type="button"
          className="mfs-ni"
          aria-current={pathname === "/issues" ? "page" : undefined}
          onClick={() =>
            go(() => void navigate({ to: "/issues", search: readIssueListPreferences() }))
          }
        >
          <IssueGlyph.issue aria-hidden />
          <span>{gt("Issues", { $context: "sidebar link to the list of issues" })}</span>
        </button>
        <button
          type="button"
          className="mfs-ni"
          aria-current={pathname === "/pull-requests" ? "page" : undefined}
          onClick={() =>
            go(
              () =>
                void navigate({
                  to: "/pull-requests",
                  search: readPullRequestListPreferences(),
                }),
            )
          }
        >
          <PullRequestGlyph.pullRequest aria-hidden />
          <span>{gt("PRs")}</span>
          {openPullRequests > 0 ? <em>{openPullRequests}</em> : null}
        </button>
        <button
          type="button"
          className="mfs-ni"
          aria-current={pathname === "/settings/scheduled-tasks" ? "page" : undefined}
          onClick={() => go(() => void navigate({ to: "/settings/scheduled-tasks" }))}
        >
          <ClockIcon aria-hidden />
          <span>{gt("Automations")}</span>
        </button>
        <MatterDesignNavItem className="mfs-ni" pathname={pathname} go={go} />
        <button
          type="button"
          className="mfs-ni"
          aria-pressed={filter === "needs"}
          onClick={() => setFilter((current) => (current === "needs" ? "all" : "needs"))}
        >
          <BellIcon aria-hidden />
          <span>{gt("Needs you")}</span>
          {needsCount > 0 ? <span className="mfs-cnt">{needsCount}</span> : null}
        </button>
      </nav>

      <div className="mfs-aa">
        <MenuPrimitive.Root>
          <MenuPrimitive.Trigger
            className="mfs-scope"
            aria-label={gt("Activity scope: {scope}", { scope: scopeName })}
          >
            <span>{scopeName}</span>
            <ChevronRightIcon aria-hidden />
          </MenuPrimitive.Trigger>
          <MatterMenuPopup>
            <MenuPrimitive.RadioGroup
              value={projectFilter ?? ALL_ACTIVITY}
              onValueChange={(value: string) =>
                setProjectFilter(value === ALL_ACTIVITY ? null : value)
              }
            >
              <MatterMenuRadioItem
                value={ALL_ACTIVITY}
                label={gt("All activity")}
                hint={<em>{items.filter((item) => !item.settled && !item.snoozed).length}</em>}
              />
              {projects.map((project) => {
                const summary = projectSummary.get(project.key);
                return (
                  <MatterMenuRadioItem
                    key={project.key}
                    value={project.key}
                    label={project.name}
                    hint={
                      <>
                        {summary?.running ? (
                          <span
                            role="img"
                            aria-label={gt("Running")}
                            className="mfs-dot"
                            style={{ background: "var(--success)" }}
                          />
                        ) : null}
                        {summary ? <em>{summary.count}</em> : null}
                      </>
                    }
                  />
                );
              })}
            </MenuPrimitive.RadioGroup>
          </MatterMenuPopup>
        </MenuPrimitive.Root>
        <MatterTip label={sort === "project" ? gt("Sorted by project") : gt("Sorted by recent")}>
          <button
            type="button"
            className="mfs-sort"
            aria-label={sort === "project" ? gt("Sort by recent activity") : gt("Group by project")}
            onClick={() => setSort(sort === "project" ? "recent" : "project")}
          >
            <ArrowUpDownIcon aria-hidden />
          </button>
        </MatterTip>
      </div>

      <div className="mfs-list">
        {searching ? (
          <section aria-label={gt("Search results")}>
            <ul>
              {results.map((item) => {
                const jumpLabel = jumpLabels?.get(item.key);
                return (
                  <li key={item.key}>
                    <div
                      className="mfs-row"
                      data-active={item.key === activeThreadKey ? "" : undefined}
                      onContextMenu={rowMenuHandler(model, item)}
                      onKeyDown={openContextMenuFromKeyboard}
                    >
                      <button
                        type="button"
                        className="mfs-hit"
                        aria-label={item.title}
                        aria-current={item.key === activeThreadKey ? "page" : undefined}
                        onClick={() => {
                          actions.openThread(item);
                          setQuery("");
                        }}
                      />
                      <span className="mfs-pm">
                        <MatterProviderMark driver={item.driver} />
                      </span>
                      <MatterRowTitle model={model} item={item} className="mfs-t" />
                      {jumpLabel !== undefined ? (
                        <JumpHintBadge label={jumpLabel} />
                      ) : (
                        <span className="mfs-a">{compactAge(item.activityAt, nowMs)}</span>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
            {results.length === 0 ? <p className="mfs-empty">{gt("No threads match")}</p> : null}
          </section>
        ) : (
          <>
            {groups.map((group) => {
              const key = group.key ?? NO_PROJECT_GROUP;
              const grouped = sort === "project";
              return (
                <ThreadGroup
                  key={key}
                  model={model}
                  group={group}
                  childrenByParent={childrenByParent}
                  collapsed={isGroupCollapsed(group)}
                  onToggleCollapsed={grouped ? () => toggleGroup(key) : null}
                  isExpanded={isExpanded}
                  onToggleExpanded={onToggleExpanded}
                  showsAll={showsAll}
                  onShowAll={(item) => setShowsAll((current) => new Set(current).add(item.key))}
                  jumpLabels={jumpLabels}
                />
              );
            })}
            {nothingListed ? (
              <p className="mfs-empty">
                {filter === "needs" ? gt("Nothing needs you right now.") : gt("No threads yet.")}
              </p>
            ) : null}
          </>
        )}
        <MatterCrew crew={crew} nowMs={nowMs} />
      </div>

      <MatterFooter nowMs={nowMs} />
    </div>
  );
}
