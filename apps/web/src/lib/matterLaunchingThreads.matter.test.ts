import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import {
  buildMatterThreadItem,
  buildTimelineSections,
} from "@t3tools/client-runtime/matter/timeline-feed";
import { presentThreadShell } from "@t3tools/client-runtime/state/models";
import { resolveThreadListRowStatus } from "@t3tools/client-runtime/state/thread-status";
import {
  EnvironmentId,
  MessageId,
  ProjectId,
  RunId,
  ThreadId,
} from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2ThreadShell } from "@t3tools/contracts/orchestrationV2";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as DateTime from "effect/DateTime";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { afterEach, describe, expect, it } from "vite-plus/test";

import { workspaceKind } from "../components/sidebar/matter/matterTimelineSidebar.logic";
import {
  beginMatterLaunchingThread,
  clearMatterLaunchingThread,
  markMatterLaunchingThreadFinalized,
  matterLaunchingThreadShell,
  mergeMatterLaunchingThreads,
  readMatterLaunchingThreads,
  resetMatterLaunchingThreadsForTests,
  subscribeMatterLaunchingThreadsReconciliation,
} from "./matterLaunchingThreads.matter";

const ENV = EnvironmentId.make("env-local");
const PROJECT = ProjectId.make("proj-matter");
const INSTANCE = ProviderInstanceId.make("claudeAgent");
const MODEL_SELECTION = {
  instanceId: INSTANCE,
  model: "claude-sonnet-4-6",
} as const;
const CREATED_AT = "2026-12-19T10:00:00.000Z";

function makeServerShell(threadId: ThreadId, overrides: Partial<OrchestrationV2ThreadShell> = {}) {
  const at = DateTime.makeUnsafe(CREATED_AT);
  return presentThreadShell(ENV, {
    id: threadId,
    projectId: PROJECT,
    title: "Server title",
    providerInstanceId: INSTANCE,
    modelSelection: MODEL_SELECTION,
    runtimeMode: "full-access",
    interactionMode: "default",
    branch: null,
    pullRequests: [],
    worktreePath: null,
    linkedPullRequest: null,
    branchPullRequest: null,
    lineage: { rootThreadId: threadId, parentThreadId: null, relationshipToParent: null },
    forkedFrom: null,
    createdBy: "user",
    creationSource: "web",
    activeProviderThreadId: null,
    latestRunId: null,
    activeRunId: null,
    status: "idle",
    pendingRuntimeRequest: null,
    latestVisibleMessage: null,
    latestUserMessageAt: at,
    hasActionableProposedPlan: false,
    itemCount: 0,
    visibleItemCount: 0,
    createdAt: at,
    updatedAt: at,
    archivedAt: null,
    settledOverride: null,
    settledAt: null,
    unsettledAt: null,
    snoozedUntil: null,
    snoozedAt: null,
    pinnedAt: null,
    pinOrderKey: null,
    activeOrderKey: null,
    deletedAt: null,
    ...overrides,
  });
}

function beginLaunch(threadId: ThreadId, workspaceMode: "local" | "worktree" = "worktree") {
  return beginMatterLaunchingThread({
    ref: scopeThreadRef(ENV, threadId),
    draftId: `draft-${threadId}`,
    projectId: PROJECT,
    title: "Fix worktree sidebar vanishing",
    createdAt: CREATED_AT,
    modelSelection: MODEL_SELECTION,
    runtimeMode: "full-access",
    interactionMode: "default",
    workspaceMode,
    branch: "main",
    worktreePath: null,
    message: {
      id: MessageId.make(`msg-${threadId}`),
      role: "user",
      text: "Fix worktree sidebar vanishing",
      runId: null,
      createdAt: CREATED_AT,
      updatedAt: CREATED_AT,
      streaming: false,
    },
  });
}

afterEach(() => {
  resetMatterLaunchingThreadsForTests();
});

describe("matterLaunchingThreads", () => {
  it("shows a newly sent worktree thread immediately in Active before the server shell lands and deduplicates without duplicates", () => {
    const existingId = ThreadId.make("thread-existing");
    const newId = ThreadId.make("thread-worktree-new");
    const existingShell = makeServerShell(existingId, {
      title: "Other chat",
      status: "completed",
      latestRunId: RunId.make("run-existing"),
    });

    const launch = beginLaunch(newId, "worktree");
    const beforeServer = mergeMatterLaunchingThreads([existingShell], [launch], new Set());
    expect(beforeServer.threads).toHaveLength(2);
    expect(beforeServer.syntheticKeys.has(launch.key)).toBe(true);

    const syntheticShell = beforeServer.threads.find((thread) => thread.id === newId)!;
    expect(resolveThreadListRowStatus(syntheticShell)).toBe("preparing");

    const item = buildMatterThreadItem(
      syntheticShell,
      { key: "proj:matter", name: "matter" },
      CREATED_AT,
      {
        status: resolveThreadListRowStatus(syntheticShell),
        unread: false,
        preparingWorktree: true,
        launching: true,
      },
    );
    expect(item.attention).toBe("running");
    expect(item.preparing).toBe(true);
    expect(item.preparingWorktree).toBe(true);
    expect(item.launching).toBe(true);
    expect(workspaceKind(item)).toBe("worktree");

    const sections = buildTimelineSections([item], {
      nowMs: Date.parse(CREATED_AT),
      sort: "updated",
      projectFilter: null,
      filter: "all",
    });
    expect(
      sections.map((section) => [section.kind, section.items.map((row) => row.ref.threadId)]),
    ).toEqual([["working", [newId]]]);

    // Server shell arrives with status="preparing" while git worktree add + setup script run:
    // no duplicate row, and syntheticKeys clears.
    const preparingRunId = RunId.make("run-preparing");
    const serverPreparingShell = makeServerShell(newId, {
      title: "Fix worktree sidebar vanishing",
      latestRunId: preparingRunId,
      activeRunId: preparingRunId,
      activityRunStatus: "preparing",
      status: "preparing",
      worktreePath: null,
    });
    const whilePreparing = mergeMatterLaunchingThreads(
      [existingShell, serverPreparingShell],
      [launch],
      new Set(),
    );
    expect(whilePreparing.threads.filter((thread) => thread.id === newId)).toHaveLength(1);
    expect(whilePreparing.syntheticKeys.size).toBe(0);
    expect(
      resolveThreadListRowStatus(whilePreparing.threads.find((thread) => thread.id === newId)!),
    ).toBe("preparing");

    // Worktree setup completes and run moves to running: still 1 row, no longer preparing.
    const serverRunningShell = makeServerShell(newId, {
      title: "Fix worktree sidebar vanishing",
      latestRunId: preparingRunId,
      activeRunId: preparingRunId,
      activityRunStatus: "running",
      status: "running",
      branch: "t3/fix-worktree-sidebar",
      worktreePath: "/worktrees/matter/fix-worktree-sidebar",
    });
    const onceRunning = mergeMatterLaunchingThreads(
      [existingShell, serverRunningShell],
      [launch],
      new Set(),
    );
    expect(onceRunning.threads.filter((thread) => thread.id === newId)).toHaveLength(1);
    const runningRow = onceRunning.threads.find((thread) => thread.id === newId)!;
    expect(resolveThreadListRowStatus(runningRow)).toBe("working");
    expect(runningRow.worktreePath).toBe("/worktrees/matter/fix-worktree-sidebar");
  });

  it("holds a finalized launch entry across the shell batch gap and prunes it as soon as the shell arrives", () => {
    const registry = AtomRegistry.make();
    const threadId = ThreadId.make("thread-gap");
    const ref = scopeThreadRef(ENV, threadId);
    const refsAtom = Atom.make<ReadonlyArray<typeof ref>>([]);
    const shellByKey = new Map<string, ReturnType<typeof makeServerShell>>();
    const shellAtom = (target: typeof ref) =>
      Atom.make(() => shellByKey.get(scopedThreadKey(target)) ?? null);

    const stop = subscribeMatterLaunchingThreadsReconciliation({
      registry,
      threadRefsAtom: refsAtom,
      threadShellAtom: shellAtom,
    });
    try {
      beginLaunch(threadId, "worktree");
      // Launch RPC returned, draft finalized, but the shell stream hasn't delivered the row yet.
      markMatterLaunchingThreadFinalized(ref);
      expect(readMatterLaunchingThreads()).toHaveLength(1);

      // Shell arrives on the stream: reconciliation prunes the finalized placeholder immediately.
      shellByKey.set(scopedThreadKey(ref), makeServerShell(threadId, { status: "preparing" }));
      registry.set(refsAtom, [ref]);
      expect(readMatterLaunchingThreads()).toHaveLength(0);
    } finally {
      stop();
    }
  });

  it("distinguishes local launches from worktree launches and clears cleanly on failure", () => {
    const threadId = ThreadId.make("thread-local-launch");
    const launch = beginLaunch(threadId, "local");
    const shell = matterLaunchingThreadShell(launch);
    const item = buildMatterThreadItem(shell, { key: "proj:matter", name: "matter" }, CREATED_AT, {
      status: resolveThreadListRowStatus(shell),
      unread: false,
      preparingWorktree: false,
      launching: true,
    });
    expect(item.preparing).toBe(true);
    expect(item.preparingWorktree).toBeUndefined();
    expect(workspaceKind(item)).toBe("local");

    clearMatterLaunchingThread(launch.ref);
    expect(readMatterLaunchingThreads()).toHaveLength(0);
  });
});
