import { shortMachineNames } from "@t3tools/client-runtime/matter/host-label";
import { useAtomValue } from "@effect/atom-react";
import {
  emptyTimelineSettledSection,
  isTimelineSectionOpen,
} from "@t3tools/client-runtime/matter/timeline-feed";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { OlderSettledScope } from "@t3tools/client-runtime/state/threads";
import { repositoryGroupingDisplayNameOf, type EnvironmentId } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { useMessages } from "gt-react-native";
import { useMemo, useState } from "react";

import { scopedProjectKey, scopedThreadKey } from "../../../../lib/scopedEntities";
import { useProjects } from "../../../../state/entities";
import {
  useOlderSettledShelf,
  useOlderSettledShelfGrowth,
} from "../../../../state/olderSettledShelf";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../../../state/preferences";
import { threadListEnvironmentsAtom } from "../../../../state/presentation";
import { environmentServerConfigsAtom } from "../../../../state/server";
import { steadyNavigationThreadShellsAtom } from "../../../../state/threads";
import { useAtomCommand } from "../../../../state/use-atom-command";
import { useLaunchingThreads } from "../../../../state/use-pending-new-tasks";
import { useWorkspaceEnvironments } from "../../../../state/workspace";
import { homeListFilterEnvironments } from "../../../home/home-list-filter-menu";
import {
  buildHomeProjectScopes,
  findHomeProjectScope,
  sortHomeProjectScopes,
  type HomeProjectScope,
} from "../../../home/homeThreadList";
import { useThreadListNow } from "../../../threads/use-thread-list-now";
import {
  THREAD_LIST_SETTLED_INITIAL_COUNT,
  THREAD_LIST_SETTLED_PAGE_COUNT,
} from "@t3tools/client-runtime/state/thread-list";
import { listedThreadShellsAtom } from "./refusedChats";
import { useLatestReplies } from "../drawer/latestReplies";
import { useMatterTimelineFolds } from "../../timeline/matterTimelineFolds";
import { buildMatterTimelineItems } from "../../timeline/matterTimelineList";
import { machinesAwayAtom } from "../machines/machinesAwayAtom";
import { matterOrchestratorSummariesAtom } from "../orchestrate/orchestratorStore";
import { pickableProjectGroups } from "@t3tools/client-runtime/state/project-grouping";
import { buildHomeList, homeBotItems, type HomeBotRef } from "../homenav/homeList";
import {
  buildChatsList,
  inChatsScope,
  type ChatRowSources,
  type ChatsScope,
  quietChats,
} from "./chatsTimeline";

const ALL: ChatsScope = { environmentId: null, projectKeys: null, projectRefs: null };

/**
 * The machine and project filter, saved where the classic list saves its own, so switching
 * interfaces keeps it. A machine that is gone or off reads as every machine.
 */
export function useChatsFilter() {
  const m = useMessages();
  const preferences = useAtomValue(mobilePreferencesAtom);
  const save = useAtomCommand(saveMobilePreferences);
  const saved = AsyncResult.isSuccess(preferences)
    ? preferences.value.threadListFilters
    : undefined;
  const machines = useAtomValue(
    threadListEnvironmentsAtom,
    (state) => state.machineByEnvironmentId,
  );
  const environments = homeListFilterEnvironments(useWorkspaceEnvironments(), machines);
  const projects = useProjects();
  const threads = useAtomValue(steadyNavigationThreadShellsAtom);
  const environmentId =
    saved?.environmentId != null &&
    environments.some((environment) => environment.environmentId === saved.environmentId)
      ? saved.environmentId
      : null;
  const projectScopes = useMemo(
    () =>
      menuProjectScopes(
        pickableProjectGroups(
          sortHomeProjectScopes({
            scopes: buildHomeProjectScopes(
              { projects, environmentId, projectGroupingMode: "repository" },
              m,
            ),
            threads,
            pendingTasks: [],
            projectSortOrder: "updated_at",
          }),
        ),
      ),
    [projects, environmentId, threads, m],
  );
  const project: HomeProjectScope | null = findHomeProjectScope(
    projectScopes,
    saved?.projectKey ?? null,
  );
  // Keyed on the members, not the group object: the groups are rebuilt on every thread change,
  // and a new scope would restart Archived's paging.
  const projectRefs = project?.projectRefs ?? null;
  const memberKeys =
    projectRefs?.map((ref) => scopedProjectKey(ref.environmentId, ref.projectId)).join("\n") ??
    null;
  const scopeKey = `${environmentId ?? ""}\0${memberKeys ?? ""}`;
  const [kept, setKept] = useState<{ readonly key: string; readonly scope: ChatsScope }>({
    key: "\0",
    scope: ALL,
  });
  if (kept.key !== scopeKey) {
    setKept({
      key: scopeKey,
      scope:
        environmentId === null && projectRefs === null
          ? ALL
          : {
              environmentId,
              projectKeys: memberKeys === null ? null : new Set(memberKeys.split("\n")),
              projectRefs,
            },
    });
  }
  const scope = kept.key === scopeKey ? kept.scope : ALL;
  const setFilter = (next: {
    readonly environmentId: EnvironmentId | null;
    readonly projectKey: string | null;
  }) => void save({ threadListFilters: next });
  return {
    environments,
    projectScopes,
    environmentId,
    project,
    active: environmentId !== null || project !== null,
    scope,
    setEnvironment: (id: EnvironmentId | null) =>
      setFilter({ environmentId: id, projectKey: project?.key ?? null }),
    setProject: (key: string | null) => setFilter({ environmentId, projectKey: key }),
    clear: () => setFilter({ environmentId: null, projectKey: null }),
  };
}

/**
 * The scopes as the filter names them: one row per project however many machines show it (every
 * scratch folder is one "No project"; the same folder under the same name is one project), and a
 * project by its own name where the group would take its repository's owner/name.
 */
function menuProjectScopes(scopes: ReadonlyArray<HomeProjectScope>): HomeProjectScope[] {
  const merged = new Map<string, HomeProjectScope>();
  for (const scope of scopes) {
    const identity = scope.representative.repositoryIdentity;
    const slug = identity ? repositoryGroupingDisplayNameOf(identity) : undefined;
    const title = scope.title === slug ? scope.representative.title : scope.title;
    const key = scope.representative.isScratch
      ? "scratch"
      : `${title}\0${scope.representative.workspaceRoot}`;
    const kept = merged.get(key);
    merged.set(
      key,
      kept
        ? {
            ...kept,
            projects: [...kept.projects, ...scope.projects],
            projectRefs: [...kept.projectRefs, ...scope.projectRefs],
          }
        : { ...scope, title },
    );
  }
  return [...merged.values()];
}

/**
 * Every machine's chats as the Timeline lists them, refreshed each minute for ages. Archived
 * lists the newest ten and pages older ones in from the server while it is open.
 */
export function useChatsTimeline(
  scope: ChatsScope = ALL,
  {
    pageArchived = true,
    archivedOpen: openArchived = false,
    bots,
  }: {
    /** Search reads only the chats already here, never older archived pages. */
    readonly pageArchived?: boolean;
    /** The Archived page lists Archived open, whatever the list's own fold says. */
    readonly archivedOpen?: boolean;
    /**
     * The Home navigation's list: each bot once, as itself, among the chats, flat with no section
     * headers, so Archived is always open and pages in from the server.
     */
    readonly bots?: ReadonlyArray<HomeBotRef>;
  } = {},
) {
  const threads = useLaunchingThreads(useAtomValue(listedThreadShellsAtom));
  const projects = useProjects();
  const { settlementEnvironmentIds } = useAtomValue(threadListEnvironmentsAtom);
  const now = useThreadListNow(threads);
  const { folds, loaded } = useMatterTimelineFolds();
  const projectNameByKey = useMemo(
    () =>
      new Map(
        projects.map((project) => [
          scopedProjectKey(project.environmentId, project.id),
          project.title,
        ]),
      ),
    [projects],
  );
  const projectByKey = useMemo(
    () =>
      new Map(
        projects.map((project) => [scopedProjectKey(project.environmentId, project.id), project]),
      ),
    [projects],
  );
  const shellByKey = useMemo(
    () =>
      new Map<string, EnvironmentThreadShell>(
        threads.map((thread) => [scopedThreadKey(thread.environmentId, thread.id), thread]),
      ),
    [threads],
  );

  // Older archived chats come from the server in pages, only while Archived is open.
  const settledSection = emptyTimelineSettledSection();
  const archivedOpen =
    openArchived || bots !== undefined || isTimelineSectionOpen(settledSection, folds);
  const listFolds = useMemo(
    () => (openArchived ? { ...folds, [settledSection.id]: true } : folds),
    [openArchived, folds, settledSection.id],
  );
  const [archivedLimit, setArchivedLimit] = useState(THREAD_LIST_SETTLED_INITIAL_COUNT);
  // A new filter starts Archived over at its first page.
  const [limitScope, setLimitScope] = useState(scope);
  if (limitScope !== scope) {
    setLimitScope(scope);
    setArchivedLimit(THREAD_LIST_SETTLED_INITIAL_COUNT);
  }
  const scopes = useMemo(
    () => olderArchivedScopes(scope, settlementEnvironmentIds),
    [scope, settlementEnvironmentIds],
  );
  const shelf = useOlderSettledShelf({
    scopes,
    expanded: pageArchived && archivedOpen,
    visibleCount: archivedLimit,
  });

  const orchestrator = useAtomValue(matterOrchestratorSummariesAtom);
  const away = useAtomValue(machinesAwayAtom);
  const allItems = useMemo(
    () => [
      ...buildMatterTimelineItems({
        threads,
        projectNameByKey,
        nowIso: now,
        orchestrator,
        away,
      }).values(),
    ],
    [threads, projectNameByKey, now, orchestrator, away],
  );
  const replies = useLatestReplies();
  const configs = useAtomValue(environmentServerConfigsAtom);
  const environments = useWorkspaceEnvironments();
  const machineNames = useMemo(
    () =>
      shortMachineNames(
        environments.map((entry) => ({
          environmentId: entry.environmentId as string,
          label: entry.environmentLabel,
        })),
      ),
    [environments],
  );
  const sources = useMemo((): ChatRowSources => {
    const quietSince = quietChats(shellByKey, configs);
    for (const bot of bots ?? []) {
      if (bot.quietSince) quietSince.set(bot.key, bot.quietSince);
    }
    return { shells: shellByKey, replies, quietSince, machineNames };
  }, [shellByKey, replies, configs, machineNames, bots]);
  const { isListed, unloadedCount } = shelf;
  const { items, listedArchived, archivedTotal } = useMemo(() => {
    // A bot's conversations are listed by the bot, never as chats, archived ones included.
    const inScope = allItems.filter((item) => item.botId == null && inChatsScope(item, scope));
    // An archived chat older than the shelf's loaded range waits for its page, so the merged
    // list never shows a gap above a page still loading.
    const listed = inScope.filter((item) => {
      if (!item.settled) return true;
      const shell = shellByKey.get(item.key);
      return shell === undefined || isListed(shell);
    });
    const archivedShells = listed.flatMap((item) => {
      const shell = item.settled && item.parentKey === null ? shellByKey.get(item.key) : undefined;
      return shell ? [shell] : [];
    });
    const scopedShells = inScope.flatMap((item) => {
      const shell = shellByKey.get(item.key);
      return shell ? [shell] : [];
    });
    return {
      items: bots ? [...listed, ...homeBotItems(allItems, bots)] : listed,
      listedArchived: archivedShells,
      archivedTotal: archivedShells.length + unloadedCount(scopedShells),
    };
  }, [allItems, scope, shellByKey, isListed, unloadedCount, bots]);
  useOlderSettledShelfGrowth(shelf, listedArchived);

  const home = bots !== undefined;
  const entries = useMemo(() => {
    const input = {
      items,
      nowMs: Date.parse(now),
      archived: { limit: archivedLimit, total: archivedTotal },
      sources,
    };
    return home ? buildHomeList(input) : buildChatsList({ ...input, folds: listFolds });
  }, [home, items, now, listFolds, archivedLimit, archivedTotal, sources]);
  const needsYouCount = entries.reduce(
    (count, entry) =>
      entry.type === "section" && entry.section.kind === "needs" ? count + entry.count : count,
    0,
  );
  return {
    entries,
    /** Every chat, unfiltered, for search. */
    items: allItems,
    /** What its rows read, for a list that arranges `items` itself. */
    sources,
    shellByKey,
    nowMs: Date.parse(now),
    projectByKey,
    loaded,
    empty: allItems.length === 0,
    needsYouCount,
    archived: {
      loading: shelf.loading,
      failed: shelf.failed,
      failedEnvironments: shelf.failedEnvironments,
      showMore: () => {
        shelf.retry();
        setArchivedLimit((limit) => limit + THREAD_LIST_SETTLED_PAGE_COUNT);
      },
    },
  };
}

function olderArchivedScopes(
  scope: ChatsScope,
  settlementEnvironmentIds: ReadonlySet<EnvironmentId>,
): ReadonlyArray<OlderSettledScope> {
  const environmentIds =
    scope.environmentId === null
      ? [...settlementEnvironmentIds]
      : [...settlementEnvironmentIds].filter((id) => id === scope.environmentId);
  return environmentIds.flatMap((environmentId): ReadonlyArray<OlderSettledScope> => {
    if (scope.projectRefs === null) return [{ environmentId, projectIds: null }];
    const projectIds = scope.projectRefs.flatMap((ref) =>
      ref.environmentId === environmentId ? [ref.projectId] : [],
    );
    return projectIds.length === 0 ? [] : [{ environmentId, projectIds }];
  });
}
