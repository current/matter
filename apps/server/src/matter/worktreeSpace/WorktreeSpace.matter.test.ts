import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import {
  DEFAULT_SERVER_SETTINGS,
  ProjectId,
  ProviderInstanceId,
  ThreadId,
  type OrchestrationV2ThreadShell,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";

import * as ServerConfig from "../../config.ts";
import * as GitManager from "../../git/GitManager.ts";
import * as ProjectionStore from "../../orchestration-v2/ProjectionStore.ts";
import * as ProjectStore from "../../orchestration-v2/ProjectStore.ts";
import * as ProviderSessionManager from "../../orchestration-v2/ProviderSessionManager.ts";
import * as Sqlite from "../../persistence/Sqlite.ts";
import { ServerActivation } from "../../serverActivation.ts";
import * as Settings from "../../serverSettings.ts";
import * as StorageCleanup from "../../storageCleanup.ts";
import * as TerminalManager from "../../terminal/Manager.ts";
import * as GitVcsDriver from "../../vcs/GitVcsDriver.ts";
import * as TaskFolders from "../../workspace/TaskFolders.ts";
import * as WorktreeSpace from "./WorktreeSpace.ts";

const testLayer = GitVcsDriver.layer.pipe(
  Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "worktree-space-" })),
  Layer.provideMerge(Sqlite.layerMemory),
  Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
);

const fixture = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const config = yield* ServerConfig.ServerConfig;
  const git = yield* GitVcsDriver.GitVcsDriver;
  const repo = yield* fs.realPath(yield* fs.makeTempDirectoryScoped({ prefix: "space-repo-" }));
  const run = (cwd: string, ...args: string[]) =>
    git.execute({ operation: "worktree-space-test", cwd, args });
  yield* run(repo, "init", "-b", "main");
  yield* run(repo, "config", "user.email", "space@example.test");
  yield* run(repo, "config", "user.name", "Space test");
  yield* fs.writeFileString(`${repo}/tracked.txt`, "original\n");
  yield* run(repo, "add", ".");
  yield* run(repo, "commit", "-m", "initial");
  yield* fs.makeDirectory(config.worktreesDir, { recursive: true });
  const root = yield* fs.realPath(config.worktreesDir);
  const threads = new Map<string, OrchestrationV2ThreadShell>();
  const addWorktree = Effect.fnUntraced(function* (name: string, quietDays: number) {
    const path = `${root}/${name}`;
    yield* run(repo, "worktree", "add", "-b", name, path);
    const now = yield* DateTime.now;
    const used = DateTime.subtract(now, { days: quietDays });
    const id = ThreadId.make(name);
    threads.set(name, {
      id,
      projectId: ProjectId.make("project"),
      title: `Chat ${name}`,
      providerInstanceId: ProviderInstanceId.make("codex"),
      worktreePath: path,
      branch: name,
      status: "idle",
      activeRunId: null,
      pendingRuntimeRequest: null,
      pendingBackgroundTasks: [],
      latestRunId: null,
      latestRunRequestedAt: null,
      latestRunStartedAt: null,
      latestRunCompletedAt: null,
      latestUserMessageAt: null,
      createdAt: used,
      updatedAt: now,
      archivedAt: null,
      lineage: { rootThreadId: id, parentThreadId: null, relationshipToParent: null },
    } as unknown as OrchestrationV2ThreadShell);
    return path;
  });
  const context = yield* Layer.build(Layer.fresh(WorktreeSpace.layer)).pipe(
    Effect.provideService(StorageCleanup.StorageCleanup, {
      measureWorktree: () => Effect.succeed({ bytes: 4096, reason: null }),
    } as unknown as StorageCleanup.StorageCleanup["Service"]),
    Effect.provideService(Settings.ServerSettingsService, {
      getSettings: Effect.succeed(DEFAULT_SERVER_SETTINGS),
    } as unknown as Settings.ServerSettingsService["Service"]),
    Effect.provideService(ProjectStore.ProjectStoreV2, {
      listShells: () => Effect.succeed([{ id: "project", title: "App", workspaceRoot: repo }]),
    } as unknown as ProjectStore.ProjectStoreV2["Service"]),
    Effect.provideService(ProjectionStore.ProjectionStoreV2, {
      getShellSnapshot: () =>
        Effect.sync(() => ({ threads: [...threads.values()], archivedThreads: [] })),
      getThreadShell: (id: ThreadId) => Effect.sync(() => threads.get(id) ?? null),
      getThreadWorktreePaths: () =>
        Effect.sync(() =>
          [...threads.values()].map((thread) => ({
            threadId: thread.id,
            worktreePath: thread.worktreePath,
          })),
        ),
    } as unknown as ProjectionStore.ProjectionStoreV2["Service"]),
    Effect.provideService(ProviderSessionManager.ProviderSessionManagerV2, {
      isLive: () => Effect.succeed(false),
    } as unknown as ProviderSessionManager.ProviderSessionManagerV2["Service"]),
    Effect.provideService(GitManager.GitManager, {
      invalidateStatus: () => Effect.void,
    } as unknown as GitManager.GitManager["Service"]),
    Effect.provideService(TerminalManager.TerminalManager, {
      listMetadata: Effect.succeed([]),
    } as unknown as TerminalManager.TerminalManager["Service"]),
    Effect.provideService(TaskFolders.TaskFolders, {
      find: () => Effect.succeed(null),
    } as unknown as TaskFolders.TaskFolders["Service"]),
    Effect.provideService(ServerActivation, Deferred.await(yield* Deferred.make<void>())),
  );
  return {
    fs,
    run,
    threads,
    addWorktree,
    space: Context.get(context, WorktreeSpace.WorktreeSpace),
  };
});

it.live("lists quiet worktrees with the work they hold, and deletes only what was shown", () =>
  Effect.gen(function* () {
    const { fs, run, threads, addWorktree, space } = yield* fixture;
    expect(yield* space.list).toEqual({ measuredAt: null, worktrees: [] });
    const quiet = yield* addWorktree("quiet", 20);
    yield* addWorktree("recent", 2);
    const commit = Effect.gen(function* () {
      yield* fs.writeFileString(`${quiet}/tracked.txt`, "changed\n");
      yield* run(quiet, "commit", "-am", "work");
    });
    yield* commit;
    yield* fs.writeFileString(`${quiet}/new.txt`, "not committed\n");

    yield* space.measure;
    const { worktrees } = yield* space.list;
    expect(worktrees).toEqual([
      expect.objectContaining({
        path: quiet,
        projectTitle: "App",
        branch: "quiet",
        threadTitle: "Chat quiet",
        bytes: 4096,
        uncommittedFiles: 1,
        unpushedCommits: 1,
      }),
    ]);
    const shown = { path: quiet, uncommittedFiles: 1, unpushedCommits: 1 };

    yield* fs.writeFileString(`${quiet}/later.txt`, "written after the review\n");
    expect(yield* Effect.flip(space.remove(shown))).toMatchObject({ reason: "changed" });
    yield* fs.remove(`${quiet}/later.txt`);

    const thread = threads.get("quiet")!;
    threads.set("quiet", { ...thread, latestUserMessageAt: yield* DateTime.now });
    expect((yield* space.list).worktrees).toEqual([]);
    expect(yield* Effect.flip(space.remove(shown))).toMatchObject({ reason: "in_use" });
    threads.set("quiet", thread);

    yield* run(quiet, "checkout", "--detach");
    expect(yield* Effect.flip(space.remove(shown))).toMatchObject({ reason: "holds_more" });
    yield* run(quiet, "checkout", "quiet");
    expect(yield* fs.exists(`${quiet}/new.txt`)).toBe(true);

    yield* space.remove(shown);
    expect(yield* fs.exists(quiet)).toBe(false);
    expect((yield* space.list).worktrees).toEqual([]);
    expect(yield* Effect.flip(space.remove(shown))).toMatchObject({ reason: "not_found" });
  }).pipe(Effect.scoped, Effect.provide(testLayer)),
);
