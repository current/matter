import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { useDecisionIndex } from "../../decisions/decisionHosts";
import {
  matterBotChat,
  withInboxDecisions,
  withMachinesAway,
} from "@t3tools/client-runtime/matter/timeline-feed";
import { cloudChatThreadId } from "@t3tools/client-runtime/matter/cloud-chats";
import { pickableProjectGroups } from "@t3tools/client-runtime/state/project-grouping";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  type AtomCommandResult,
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { planPinnedReorder } from "@t3tools/client-runtime/state/thread-sort";
import { asLaunchingThread } from "@t3tools/client-runtime/state/thread-inbox";
import { isShownUnderParent } from "@t3tools/client-runtime/state/threads";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ResolvedKeybindingsConfig } from "@t3tools/contracts/keybindings";
import { matterBotMainThreadId } from "@t3tools/contracts/matterNativeBots";
import type { ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import { useAtomValue } from "@effect/atom-react";
import { useLocation, useMatch, useRouter } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { useState } from "react";

import { openCommandPalette } from "../../../commandPaletteBus";
import { useHandleNewThread } from "../../../hooks/useHandleNewThread";
import { useNowMinute } from "../../../hooks/useNowMinute";
import { useStableCallback } from "../../../hooks/useStableCallback";
import { useShownThreadRouteTarget } from "../../../hooks/useShownThreadRouteTarget";
import { useScratchProject } from "../../../hooks/useScratchProject";
import { useSidebarProjectGroups } from "../../../hooks/useSidebarProjectGroups";
import { useThreadActions } from "../../../hooks/useThreadActions";
import { mSource as m } from "gt-react";
import type { SidebarProjectSnapshot } from "../../../sidebarProjectGrouping";
import {
  useDelegatedUnderParent,
  useHiddenThreadKeys,
  useQuietThreadShells,
} from "../../../state/entities";
import { usePromotingDraftThreadKeys } from "../../../composerDraftStore";
import {
  mergeMatterLaunchingThreads,
  useMatterLaunchingThreads,
} from "../../../lib/matterLaunchingThreads.matter";
import { useEnvironmentProviders, usePrimaryEnvironmentId } from "../../../state/environments";
import { machinesAwayAtom } from "../../../state/presentation";
import { primaryServerKeybindingsAtom } from "../../../state/server";
import { readEnvironmentScope } from "../../../state/session";
import { threadEnvironment } from "../../../state/threads";
import { useOrchestrationCommand } from "../../../state/use-orchestration-command";
import { useUiStateStore } from "../../../uiStateStore";
import { buildThreadRouteParams } from "../../../threadRoutes";
import { useMatterApiConfig } from "../../../addons/matterApi";
import { readNewThreadProjectRef } from "../../../lib/newThreadProject";
import { openClaudeCloudSession, settle } from "../../../addons/claudeCloudApi";
import { useMatterCloudChatItems } from "../../cloud/useMatterCloudChats.matter";
import { useMatterOrchestratorSummaries } from "../../chat/matterOrchestrator.matter";
import { filterVisibleThreadListThreads } from "@t3tools/client-runtime/state/thread-list";
import { stackedThreadToast, toastManager } from "../../ui/toast";
import { useSidebarMobile } from "../../ui/sidebar";
import { useMatterQuietSidebar } from "./matterQuietSidebar";
import { attachListedAncestors, type MatterChildItem } from "./matterFinalSidebar.logic";
import { createMatterItemSharing } from "./matterItemSharing";
import {
  toMatterThreadItem,
  withDescendantWork,
  withNativeSubagentWork,
  withOrchestratorAsks,
  workingDescendantSince,
  workingNativeSubagentKeys,
  type MatterProjectRef,
  type MatterThreadItem,
} from "./matterSidebar.logic";

export interface MatterSidebarProject extends MatterProjectRef {
  readonly group: SidebarProjectSnapshot;
}

/** A menu opens at a pointer position or under the button that opened it. */
export type MatterMenuAnchor = { readonly x: number; readonly y: number } | Element;

export type MatterSidebarMenu =
  | { readonly kind: "thread"; readonly item: MatterThreadItem; readonly anchor: MatterMenuAnchor }
  | {
      readonly kind: "project";
      readonly project: MatterSidebarProject;
      readonly anchor: MatterMenuAnchor;
    };

export interface MatterSidebarActions {
  readonly openThread: (item: MatterThreadItem) => void;
  readonly newThread: (projectKey: string | null) => void;
  /** A thread outside every project. */
  readonly newScratchThread: () => void;
  readonly openThreadMenu: (item: MatterThreadItem, anchor: MatterMenuAnchor) => void;
  readonly openProjectMenu: (projectKey: string, anchor: MatterMenuAnchor) => void;
  readonly closeMenu: () => void;
  readonly startRename: (item: MatterThreadItem) => void;
  readonly cancelRename: () => void;
  readonly commitRename: (item: MatterThreadItem, title: string) => void;
  /** Writes the pinned order after a drag: `orderedKeys` is the Pinned section as dropped. */
  readonly reorderPinned: (orderedKeys: ReadonlyArray<string>, movedKey: string) => void;
}

/** What a row needs to open its menu and edit its title. */
export type MatterSidebarRowModel = Pick<MatterSidebarModel, "renamingKey" | "actions">;

export interface MatterSidebarModel {
  readonly items: ReadonlyArray<MatterThreadItem>;
  /** Subagents and delegated tasks, which the rail nests under their listed ancestor. */
  readonly children: ReadonlyArray<MatterChildItem>;
  readonly projects: ReadonlyArray<MatterSidebarProject>;
  readonly activeThreadKey: string | null;
  readonly nowMs: number;
  readonly keybindings: ResolvedKeybindingsConfig;
  /** The open thread or project menu; every layout shares one. */
  readonly menu: MatterSidebarMenu | null;
  /** The row whose title is being edited in place. */
  readonly renamingKey: string | null;
  readonly actions: MatterSidebarActions;
}

const NO_EXCLUDED: ReadonlyArray<EnvironmentId> = [];

// Hooks of their own, so what they return keeps its identity until a thread or a project changes.
function useSidebarThreads(excludedEnvironmentIds: ReadonlySet<EnvironmentId>) {
  const quietThreads = useQuietThreadShells();
  const allLaunches = useMatterLaunchingThreads();
  const launchingThreads =
    excludedEnvironmentIds.size === 0
      ? allLaunches
      : allLaunches.filter((entry) => !excludedEnvironmentIds.has(entry.ref.environmentId));
  const hiddenThreadKeys = useHiddenThreadKeys();
  const promotingDraftThreadKeys = usePromotingDraftThreadKeys();
  const { threads: mergedThreads, syntheticKeys } = mergeMatterLaunchingThreads(
    excludedEnvironmentIds.size === 0
      ? quietThreads
      : quietThreads.filter((thread) => !excludedEnvironmentIds.has(thread.environmentId)),
    launchingThreads,
    hiddenThreadKeys,
  );
  const threads =
    promotingDraftThreadKeys.length === 0
      ? mergedThreads
      : mergedThreads.map((thread) =>
          promotingDraftThreadKeys.includes(
            scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id)),
          )
            ? asLaunchingThread(thread)
            : thread,
        );
  return { threads, syntheticKeys, launchingThreads };
}

function useSidebarProjects(
  excludedEnvironmentIds: ReadonlySet<EnvironmentId>,
): ReadonlyArray<MatterSidebarProject> {
  const groups = useSidebarProjectGroups(excludedEnvironmentIds);
  return pickableProjectGroups(groups).map((group) => ({
    key: group.projectKey,
    name: group.displayName,
    group,
  }));
}

/**
 * The rows themselves. Apart from the open page, the menu and the rename, which change far more
 * often: every hook runs before the work, so the work runs again only when what it reads changes.
 */
function useSidebarItems(excludedEnvironmentIds: ReadonlySet<EnvironmentId>) {
  const { threads, syntheticKeys, launchingThreads } = useSidebarThreads(excludedEnvironmentIds);
  const launchingByKey = new Map(launchingThreads.map((entry) => [entry.key, entry] as const));
  const delegatedUnderParent = useDelegatedUnderParent();
  const projects = useSidebarProjects(excludedEnvironmentIds);
  const providersByEnvironment = useEnvironmentProviders();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const orchestratorSummaries = useMatterOrchestratorSummaries(
    [...new Set(threads.map((thread) => thread.environmentId))].toSorted(),
  );
  const nowMinute = useNowMinute();
  const index = useDecisionIndex();
  const [shareItems] = useState(createMatterItemSharing<MatterThreadItem>);
  const [shareChildren] = useState(createMatterItemSharing<MatterChildItem>);
  const cloudChatItems = useMatterCloudChatItems(
    projects.map((project) => ({ ...project, memberProjectRefs: project.group.memberProjectRefs })),
  );

  // The minute tick is a UTC "YYYY-MM-DDTHH:MM" stamp.
  const nowMs = Date.parse(`${nowMinute}:00Z`);
  const nowIso = new Date(nowMs).toISOString();

  const projectByMemberKey = new Map<string, MatterSidebarProject>();
  for (const project of projects) {
    for (const ref of project.group.memberProjectRefs) {
      projectByMemberKey.set(`${ref.environmentId}:${ref.projectId}`, project);
    }
  }
  const driverByInstance = new Map<string, ProviderDriverKind>();
  for (const [environmentId, providers] of providersByEnvironment) {
    for (const provider of providers) {
      driverByInstance.set(`${environmentId}:${provider.instanceId}`, provider.driver);
    }
  }
  const away = useAtomValue(machinesAwayAtom);
  const toItem = (thread: (typeof threads)[number]) => {
    const key = scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));
    const launch = launchingByKey.get(key);
    return toMatterThreadItem(
      thread,
      projectByMemberKey.get(`${thread.environmentId}:${thread.projectId}`) ?? null,
      nowIso,
      driverByInstance.get(
        `${thread.environmentId}:${thread.runtime?.providerInstanceId ?? thread.modelSelection.instanceId}`,
      ) ?? null,
      {
        ...(launch !== undefined ? { preparingWorktree: launch.workspaceMode === "worktree" } : {}),
        ...(syntheticKeys.has(key) ? { launching: true } : {}),
      },
    );
  };
  const listedItems = filterVisibleThreadListThreads(threads, { delegatedUnderParent }).map(toItem);
  const listedChildren = attachListedAncestors(
    threads
      .filter(
        (thread) =>
          thread.archivedAt === null &&
          thread.lineage.sideChat !== true &&
          thread.lineage.workflowStep !== true &&
          isShownUnderParent(
            { environmentId: thread.environmentId, threadId: thread.id },
            thread.lineage,
            delegatedUnderParent,
          ),
      )
      .map(toItem)
      .filter((item) => item.parentKey !== null),
    threads,
  );
  const childItems = withNativeSubagentWork(listedChildren, workingNativeSubagentKeys(threads));
  const workingSince = workingDescendantSince([...listedItems, ...childItems]);
  // An Orchestrate lead's pending decision needs you too, even while it keeps working.
  const items = shareItems(
    withMachinesAway(
      withInboxDecisions(
        [
          ...withOrchestratorAsks(
            withDescendantWork(listedItems, workingSince),
            orchestratorSummaries,
          ),
          // Cloud sessions with no thread yet; opening one makes it a thread like the rest.
          ...cloudChatItems.filter((item) => !excludedEnvironmentIds.has(item.ref.environmentId)),
        ],
        index,
      ),
      away,
    ),
  );
  const children = shareChildren(
    withMachinesAway(
      withInboxDecisions(
        withOrchestratorAsks(withDescendantWork(childItems, workingSince), orchestratorSummaries),
        index,
      ),
      away,
    ),
  );

  return {
    threads,
    launchingThreads,
    projects,
    primaryEnvironmentId,
    items,
    children,
    nowMs,
  };
}

/** Everything the custom sidebars read, derived from the same stores upstream's sidebar uses. */
export function useMatterSidebarModel({
  everyComputer = false,
}: {
  /** Reads past the sidebar's environment filter. */
  readonly everyComputer?: boolean;
} = {}): MatterSidebarModel {
  const gt = useGT();
  const router = useRouter();
  const { isMobile, setOpenMobile } = useSidebarMobile();
  const excludedIds = useUiStateStore((state) =>
    everyComputer ? NO_EXCLUDED : state.sidebarExcludedEnvironmentIds,
  );
  const excludedEnvironmentIds = new Set(excludedIds);
  const { threads, launchingThreads, projects, primaryEnvironmentId, items, children, nowMs } =
    useSidebarItems(excludedEnvironmentIds);
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const routeTarget = useShownThreadRouteTarget().shownTarget;
  // Crew's own pages select their Crew row, not the thread they opened over.
  const crewPage = useLocation({
    select: ({ pathname }) => /^\/(bots|aside|needs-you)\/?$/.test(pathname),
  });
  // Bot pages have their own thread. The previous thread is only the backdrop to return to on close.
  const botPage = useMatch({
    from: "/_chat/bots/matter/$botId",
    shouldThrow: false,
    select: ({ params, search }) => ({
      main: matterBotMainThreadId(params.botId),
      topic: search.topic,
      environmentId: search.invalidHost ? null : (search.environmentId ?? primaryEnvironmentId),
    }),
  });
  const selectedBotChat =
    botPage &&
    threads.find(
      (thread) =>
        thread.environmentId === botPage.environmentId &&
        thread.id === (botPage.topic ?? botPage.main) &&
        thread.lineage.rootThreadId === botPage.main &&
        thread.lineage.parentThreadId === null,
    );
  const cloudPage = useMatch({
    from: "/_chat/cloud/$sessionId",
    shouldThrow: false,
    select: ({ params }) => params.sessionId,
  });
  const { handleNewThread } = useHandleNewThread();
  const quiet = useMatterQuietSidebar();
  const scratch = useScratchProject();
  const { reorderPinnedThread } = useThreadActions();
  const updateThreadMetadata = useOrchestrationCommand(threadEnvironment.updateMetadata, {
    reportFailure: false,
  });
  const [menu, setMenu] = useState<MatterSidebarMenu | null>(null);
  const [renamingKey, setRenamingKey] = useState<string | null>(null);

  const closeMobile = () => {
    if (isMobile) setOpenMobile(false);
  };

  /** Toasts a failed command; true when it failed. */
  const reportFailure = (title: string, result: AtomCommandResult<unknown, unknown>) => {
    if (result._tag !== "Failure") return false;
    if (!isAtomCommandInterrupted(result)) {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title,
          description:
            thrownErrorMessage(squashAtomCommandFailure(result), m) ?? gt`An error occurred.`,
        }),
      );
    }
    return true;
  };

  // Rows hold these, so a new one would draw every row again.
  const openThread = useStableCallback((item: MatterThreadItem) => {
    closeMobile();
    if (item.cloud != null) {
      void router.navigate({
        to: "/cloud/$sessionId",
        params: { sessionId: item.cloud.sessionId },
        search: { instanceId: item.cloud.instanceId },
      });
      return;
    }
    const botChat = matterBotChat(item);
    if (botChat !== null) {
      void router.navigate({
        to: "/bots/matter/$botId",
        params: { botId: botChat.botId },
        search: {
          environmentId: item.ref.environmentId,
          ...(botChat.topic === null ? {} : { topic: botChat.topic }),
        },
      });
      return;
    }
    void router.navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(item.ref),
    });
  });

  const newScratchThread = useStableCallback(() => {
    closeMobile();
    const scratchId = scratch.scratchEnvironmentId(null);
    if (scratchId !== null) void scratch.startScratchThread(scratchId);
    else openCommandPalette({ open: "new-thread-in" });
  });

  const newThread = useStableCallback((projectKey: string | null) => {
    closeMobile();
    const project = projects.find((candidate) => candidate.key === projectKey);
    const projectRef = project?.group.memberProjectRefs[0];
    if (projectRef === undefined) {
      // With no project to pick, the picker would offer only "No project".
      if (quiet) newScratchThread();
      else openCommandPalette({ open: "new-thread-in" });
      return;
    }
    void handleNewThread(readNewThreadProjectRef(projectRef));
  });

  const cloudConfig = useMatterApiConfig();
  const openThreadMenu = useStableCallback((item: MatterThreadItem, anchor: MatterMenuAnchor) => {
    if (item.launching === true) return;
    setMenu({ kind: "thread", item, anchor });
  });
  const openProjectMenu = useStableCallback((projectKey: string, anchor: MatterMenuAnchor) => {
    const project = projects.find((candidate) => candidate.key === projectKey);
    if (project !== undefined) setMenu({ kind: "project", project, anchor });
  });

  const startRename = useStableCallback((item: MatterThreadItem) => {
    if (
      item.launching === true ||
      (item.cloud != null
        ? cloudConfig === null
        : !readEnvironmentScope(item.ref.environmentId, AuthOrchestrationOperateScope))
    )
      return;
    setMenu(null);
    setRenamingKey(item.key);
  });
  const commitRename = useStableCallback((item: MatterThreadItem, title: string) => {
    const rename = async (threadId: ThreadId, title: string) => {
      const result = await updateThreadMetadata({
        environmentId: item.ref.environmentId,
        input: { threadId, title },
      });
      reportFailure(gt`Failed to rename thread`, result);
    };
    setRenamingKey(null);
    const trimmed = title.trim();
    if (trimmed.length === 0) {
      toastManager.add({ type: "warning", title: gt`Thread title cannot be empty` });
      return;
    }
    if (trimmed === item.title) return;
    const { cloud } = item;
    if (cloud != null) {
      if (cloudConfig === null) return;
      void (async () => {
        // A name belongs to the thread, which sends it on to claude.ai.
        const opened = await settle(
          openClaudeCloudSession(cloudConfig, cloud.sessionId, { instanceId: cloud.instanceId }),
        );
        if (opened.ok) return rename(opened.value.threadId, trimmed);
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: gt`Failed to rename thread`,
            description: opened.error,
          }),
        );
      })();
      return;
    }
    if (!readEnvironmentScope(item.ref.environmentId, AuthOrchestrationOperateScope)) return;
    void rename(item.ref.threadId, trimmed);
  });

  const reorderPinned = useStableCallback(
    (orderedKeys: ReadonlyArray<string>, movedKey: string) => {
      // A cloud session with no thread has no pin order to write.
      const pinned = new Map(
        items
          .filter((item) => item.pinned && item.cloud == null)
          .map((item) => [item.key, item] as const),
      );
      const moved = pinned.get(movedKey);
      if (moved === undefined) return;
      if (!readEnvironmentScope(moved.ref.environmentId, AuthOrchestrationOperateScope)) return;
      // Pins hidden by a project scope keep their keys reserved, so the drop never collides.
      const writes = planPinnedReorder({
        orderedIds: orderedKeys.filter((key) => pinned.has(key)),
        keysById: new Map([...pinned].map(([key, item]) => [key, item.pinOrderKey ?? null])),
        movedId: movedKey,
      });
      void (async () => {
        for (const write of writes) {
          const target = pinned.get(write.id);
          if (target === undefined) continue;
          const result = await reorderPinnedThread(target.ref, write.orderKey);
          if (reportFailure(gt`Failed to reorder pinned threads`, result)) return;
        }
      })();
    },
  );

  const activeDraftLaunch =
    routeTarget?.kind === "draft"
      ? (launchingThreads.find((entry) => entry.draftId === routeTarget.draftId) ?? null)
      : null;

  return {
    items,
    children,
    projects,
    activeThreadKey: cloudPage
      ? primaryEnvironmentId === null
        ? null
        : scopedThreadKey(scopeThreadRef(primaryEnvironmentId, cloudChatThreadId(cloudPage)))
      : botPage
        ? selectedBotChat
          ? scopedThreadKey(scopeThreadRef(selectedBotChat.environmentId, selectedBotChat.id))
          : null
        : routeTarget?.kind === "server" && !crewPage
          ? scopedThreadKey(routeTarget.threadRef)
          : activeDraftLaunch !== null && !crewPage
            ? activeDraftLaunch.key
            : null,
    nowMs,
    keybindings,
    menu,
    renamingKey,
    actions: {
      openThread,
      newThread,
      newScratchThread,
      openThreadMenu,
      openProjectMenu,
      closeMenu: () => setMenu(null),
      startRename,
      cancelRename: () => setRenamingKey(null),
      commitRename,
      reorderPinned,
    },
  };
}
