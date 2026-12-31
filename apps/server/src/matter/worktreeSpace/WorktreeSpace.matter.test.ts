import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2ThreadShell } from "@t3tools/contracts/orchestrationV2";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { DEFAULT_SERVER_SETTINGS } from "@t3tools/contracts/settings";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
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
  /** Why the walk of the whole folder keeps a worktree. */
  const walk: { reason: string | null; before: Effect.Effect<unknown> } = {
    reason: null,
    before: Effect.void,
  };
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
      measureWorktree: () =>
        Effect.suspend(() => walk.before).pipe(
          Effect.map(() => ({ bytes: 4096, reason: walk.reason })),
        ),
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
    repo,
    run,
    threads,
    walk,
    addWorktree,
    space: Context.get(context, WorktreeSpace.WorktreeSpace),
  };
});

it.live("lists quiet worktrees with the work they hold, and deletes only what was shown", () =>
  Effect.gen(function* () {
    const { fs, run, threads, addWorktree, space } = yield* fixture;
    expect(yield* space.list).toMatchObject({ measuredAt: null, worktrees: [] });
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
        uncommittedPaths: ["new.txt"],
        unpushedCommits: 1,
      }),
    ]);
    const shown = { path: quiet, uncommittedFiles: 1, unpushedCommits: 1 };

    yield* fs.writeFileString(`${quiet}/later.txt`, "written after the review\n");
    expect(yield* Effect.flip(space.remove(shown, { keepFiles: false }))).toMatchObject({
      reason: "changed",
    });
    expect((yield* space.list).worktrees[0]).toMatchObject({ uncommittedFiles: 2 });
    yield* fs.remove(`${quiet}/later.txt`);

    const thread = threads.get("quiet")!;
    threads.set("quiet", { ...thread, latestUserMessageAt: yield* DateTime.now });
    expect((yield* space.list).worktrees).toEqual([]);
    expect(yield* Effect.flip(space.remove(shown, { keepFiles: false }))).toMatchObject({
      reason: "in_use",
    });
    threads.set("quiet", thread);

    yield* run(quiet, "checkout", "--detach");
    yield* run(quiet, "commit", "--allow-empty", "-m", "on no branch");
    expect(yield* Effect.flip(space.remove(shown, { keepFiles: false }))).toMatchObject({
      reason: "holds_more",
    });
    yield* run(quiet, "checkout", "quiet");
    expect(yield* fs.exists(`${quiet}/new.txt`)).toBe(true);

    yield* space.remove(shown, { keepFiles: false });
    expect(yield* fs.exists(quiet)).toBe(false);
    expect((yield* space.list).worktrees).toEqual([]);
    // Another window that still lists it asks for what has been done.
    expect(yield* space.remove(shown, { keepFiles: false })).toEqual({
      removed: true,
      keptBranch: null,
    });
  }).pipe(Effect.scoped, Effect.provide(testLayer)),
);

/** A quiet worktree on `name`, and what a person would send to delete it as it stands. */
const holding = Effect.fnUntraced(function* <E>(
  { addWorktree, space }: Effect.Success<typeof fixture>,
  name: string,
  fill: (path: string) => Effect.Effect<void, E>,
) {
  const path = yield* addWorktree(name, 20);
  yield* fill(path);
  yield* space.measure;
  const shown = (yield* space.list).worktrees.find((worktree) => worktree.path === path)!;
  return {
    path,
    shown,
    remove: space.remove(shown, { keepFiles: true }),
    removeAll: space.remove(shown, { keepFiles: false }),
  };
});

it.live("keeps every uncommitted file, with its mode, on a new branch before deleting", () =>
  Effect.gen(function* () {
    const setup = yield* fixture;
    const { fs, run, repo } = setup;
    const read = (...args: string[]) => run(repo, ...args).pipe(Effect.map(({ stdout }) => stdout));
    for (const name of ["edited.txt", "gone.txt", "staged.txt", "twice.txt", "tool.sh"])
      yield* fs.writeFileString(`${repo}/${name}`, `${name}\n`);
    yield* fs.writeFileString(`${repo}/.gitignore`, ".env\n");
    yield* run(repo, "add", ".");
    yield* run(repo, "commit", "-m", "files");
    // Neither an identity, a signing key nor a hook may get in the way.
    yield* run(repo, "config", "user.name", "");
    yield* run(repo, "config", "commit.gpgSign", "true");
    yield* fs.writeFileString(`${repo}/.git/hooks/reference-transaction`, "#!/bin/sh\nexit 1\n");

    const { path, remove } = yield* holding(setup, "work", (at) =>
      Effect.gen(function* () {
        yield* fs.writeFileString(`${at}/edited.txt`, "edited\n");
        yield* fs.remove(`${at}/gone.txt`);
        yield* fs.writeFileString(`${at}/staged.txt`, "staged\n");
        yield* fs.writeFileString(`${at}/twice.txt`, "first\n");
        yield* run(at, "add", "staged.txt", "twice.txt");
        yield* fs.writeFileString(`${at}/twice.txt`, "second\n");
        yield* fs.chmod(`${at}/tool.sh`, 0o755);
        yield* fs.makeDirectory(`${at}/new folder/deep`, { recursive: true });
        yield* fs.writeFileString(`${at}/new folder/deep/ünï "quoted".txt`, "untracked\n");
        yield* fs.writeFile(`${at}/binary.bin`, new Uint8Array([0, 255, 13, 10, 0]));
        yield* fs.symlink("edited.txt", `${at}/link`);
        yield* fs.writeFileString(`${at}/.env`, "SECRET=1\n");
      }),
    );
    yield* fs.chmod(`${repo}/.git/hooks/reference-transaction`, 0o755);
    const branchBefore = yield* read("rev-parse", "work");

    expect(yield* remove).toEqual({ removed: true, keptBranch: "work-kept" });
    expect(yield* fs.exists(path)).toBe(false);
    expect(yield* read("rev-parse", "work")).toBe(branchBefore);
    // The version of twice.txt that was only staged sits in a commit of its own underneath.
    expect(yield* read("rev-parse", "work-kept~2")).toBe(branchBefore);
    expect(yield* read("show", "work-kept~1:twice.txt")).toBe("first\n");

    const tree = (yield* read("ls-tree", "-r", "-z", "work-kept")).split("\0").filter(Boolean);
    expect(tree.map((entry) => `${entry.slice(0, 6)} ${entry.split("\t")[1]}`)).toEqual([
      "100644 .gitignore",
      "100644 binary.bin",
      "100644 edited.txt",
      "120000 link",
      '100644 new folder/deep/ünï "quoted".txt',
      "100644 staged.txt",
      "100755 tool.sh",
      "100644 tracked.txt",
      "100644 twice.txt",
    ]);
    const saved = `${repo}-saved`;
    yield* Effect.addFinalizer(() => fs.remove(saved, { recursive: true }).pipe(Effect.ignore));
    yield* fs.remove(`${repo}/.git/hooks/reference-transaction`);
    yield* run(repo, "worktree", "add", saved, "work-kept");
    const contents = yield* Effect.forEach(
      ["edited.txt", "staged.txt", "twice.txt", 'new folder/deep/ünï "quoted".txt', "link"],
      (name) => fs.readFileString(`${saved}/${name}`),
    );
    expect(contents).toEqual(["edited\n", "staged\n", "second\n", "untracked\n", "edited\n"]);
    expect([...(yield* fs.readFile(`${saved}/binary.bin`))]).toEqual([0, 255, 13, 10, 0]);
    expect(yield* fs.readLink(`${saved}/link`)).toBe("edited.txt");

    // A second worktree of that name finds the branch taken, and one commit is enough for it.
    yield* run(repo, "branch", "other-kept");
    const other = yield* holding(setup, "other", (at) =>
      fs.writeFileString(`${at}/tracked.txt`, "changed\n"),
    );
    expect(yield* other.remove).toEqual({ removed: true, keptBranch: "other-kept-2" });
    expect(yield* read("rev-parse", "other-kept-2~1")).toBe(yield* read("rev-parse", "other"));
  }).pipe(
    Effect.scoped,
    // The test setup's Git config ignores file modes and signing, which this is about.
    Effect.provideService(HostProcess.Environment, { ...process.env, GIT_CONFIG_COUNT: "0" }),
    Effect.provide(testLayer),
  ),
);

it.live("finishes a deletion nobody waits for, and the list says where its files are", () =>
  Effect.gen(function* () {
    const setup = yield* fixture;
    const { fs, space, walk } = setup;
    const { path, remove } = yield* holding(setup, "left", (at) =>
      fs.writeFileString(`${at}/new.txt`, "not committed\n"),
    );
    const removals = space.list.pipe(Effect.map((list) => list.removals));
    const started = yield* Deferred.make<void>();
    const answerLost = yield* Deferred.make<void>();
    walk.before = Deferred.succeed(started, undefined).pipe(
      Effect.andThen(Deferred.await(answerLost)),
    );
    const asked = yield* Effect.forkChild(remove);
    yield* Deferred.await(started);
    expect(yield* removals).toEqual([{ path, state: "removing", keptBranch: null }]);
    // The phone lost its connection.
    yield* Fiber.interrupt(asked);
    yield* Deferred.succeed(answerLost, undefined);
    // Asked again, it waits for the first deletion and says what that one did.
    expect(yield* remove).toEqual({ removed: true, keptBranch: "left-kept" });
    expect(yield* fs.exists(path)).toBe(false);
    expect(yield* removals).toEqual([{ path, state: "removed", keptBranch: "left-kept" }]);
  }).pipe(Effect.scoped, Effect.provide(testLayer)),
);

it.live("keeps the files a sparse checkout leaves out", () =>
  Effect.gen(function* () {
    const setup = yield* fixture;
    const { fs, run, repo } = setup;
    yield* fs.makeDirectory(`${repo}/in`);
    yield* fs.makeDirectory(`${repo}/out`);
    yield* fs.writeFileString(`${repo}/in/a.txt`, "a\n");
    yield* fs.writeFileString(`${repo}/out/b.txt`, "b\n");
    yield* run(repo, "add", ".");
    yield* run(repo, "commit", "-m", "folders");
    const { path, remove } = yield* holding(setup, "sparse", (at) =>
      Effect.gen(function* () {
        yield* run(at, "sparse-checkout", "set", "in");
        yield* fs.writeFileString(`${at}/in/a.txt`, "changed\n");
        yield* fs.makeDirectory(`${at}/out`, { recursive: true });
        yield* fs.writeFileString(`${at}/out/new.txt`, "outside the cone\n");
      }),
    );
    expect(yield* fs.exists(`${path}/out/b.txt`)).toBe(false);
    yield* remove;
    expect((yield* run(repo, "ls-tree", "-r", "--name-only", "sparse-kept")).stdout).toBe(
      "in/a.txt\nout/b.txt\nout/new.txt\ntracked.txt\n",
    );
  }).pipe(Effect.scoped, Effect.provide(testLayer)),
);

it.live("deletes and changes nothing when the files can't all be kept", () =>
  Effect.gen(function* () {
    const setup = yield* fixture;
    const { fs, run, repo } = setup;
    const refuses = Effect.fnUntraced(function* <E>(
      name: string,
      reason: string,
      fill: (path: string) => Effect.Effect<void, E>,
    ) {
      const { path, remove } = yield* holding(setup, name, fill);
      const index = (yield* run(path, "rev-parse", "--git-path", "index")).stdout.trim();
      const state = Effect.all([
        fs.readFile(index),
        run(path, "status", "--porcelain", "--untracked-files=no").pipe(
          Effect.map(({ stdout }) => stdout),
        ),
        fs.readFileString(`${path}/tracked.txt`),
        run(repo, "for-each-ref").pipe(Effect.map(({ stdout }) => stdout)),
      ]);
      const before = yield* state;
      expect(yield* Effect.flip(remove)).toMatchObject({ reason, keptBranch: null });
      expect(yield* state).toEqual(before);
      return path;
    });
    const edit = (path: string) => fs.writeFileString(`${path}/tracked.txt`, "changed\n");

    // A filter that fails, as Git LFS does when it is not installed.
    yield* run(repo, "config", "filter.broken.clean", "false");
    yield* run(repo, "config", "filter.broken.required", "true");
    yield* refuses("filter", "not_kept", (path) =>
      Effect.gen(function* () {
        yield* edit(path);
        yield* fs.writeFileString(`${path}/.gitattributes`, "big.bin filter=broken\n");
        yield* fs.writeFileString(`${path}/big.bin`, "data\n");
      }),
    );

    // A filter that writes a file stands in for work that arrives while the files are saved.
    yield* run(repo, "config", "filter.late.clean", "echo late > late.txt; cat");
    const late = yield* refuses("late", "not_kept", (path) =>
      Effect.gen(function* () {
        yield* edit(path);
        yield* fs.writeFileString(`${path}/.gitattributes`, "in.bin filter=late\n");
        yield* fs.writeFileString(`${path}/in.bin`, "data\n");
      }),
    );
    expect(yield* fs.readFileString(`${late}/late.txt`)).toBe("late\n");

    // An edit Git was told not to look at.
    yield* refuses("hidden", "hidden_edits", (path) =>
      Effect.gen(function* () {
        yield* run(path, "update-index", "--assume-unchanged", "tracked.txt");
        yield* edit(path);
        yield* fs.writeFileString(`${path}/new.txt`, "new\n");
      }),
    );

    yield* run(repo, "checkout", "-b", "theirs");
    yield* fs.writeFileString(`${repo}/tracked.txt`, "theirs\n");
    yield* run(repo, "commit", "-am", "theirs");
    yield* run(repo, "checkout", "main");
    yield* refuses("merge", "unfinished", (path) =>
      Effect.gen(function* () {
        yield* edit(path);
        yield* run(path, "commit", "-am", "ours");
        yield* run(path, "merge", "theirs").pipe(Effect.ignore);
      }),
    );
  }).pipe(Effect.scoped, Effect.provide(testLayer)),
);

it.live("counts every file of a new folder, so one added later stops the deletion", () =>
  Effect.gen(function* () {
    const setup = yield* fixture;
    const { fs } = setup;
    const write = Effect.fnUntraced(function* (at: string, from: number, to: number) {
      yield* fs.makeDirectory(`${at}/src/feature`, { recursive: true });
      for (let file = from; file < to; file++)
        yield* fs.writeFileString(`${at}/src/feature/${`${file}`.padStart(200, "long-")}.ts`, "x");
    });
    // Longer than what is kept of Git's answer.
    const { path, shown, removeAll } = yield* holding(setup, "feature", (at) => write(at, 0, 400));
    expect(shown.uncommittedFiles).toBe(400);
    yield* write(path, 400, 401);
    expect(yield* Effect.flip(removeAll)).toMatchObject({ reason: "changed" });
    expect(yield* fs.readDirectory(`${path}/src/feature`)).toHaveLength(401);
  }).pipe(Effect.scoped, Effect.provide(testLayer)),
);

it.live("never deletes work that git status leaves out, kept or not", () =>
  Effect.gen(function* () {
    const setup = yield* fixture;
    const { fs, run, repo, space } = setup;
    const head = (yield* run(repo, "rev-parse", "HEAD")).stdout.trim();
    yield* run(repo, "update-index", "--add", "--cacheinfo", `160000,${head},vendor/lib`);
    yield* run(repo, "commit", "-m", "submodule");
    yield* run(repo, "checkout", "-b", "theirs");
    yield* fs.writeFileString(`${repo}/tracked.txt`, "theirs\n");
    yield* fs.writeFileString(`${repo}/other.txt`, "other\n");
    yield* run(repo, "add", "tracked.txt", "other.txt");
    yield* run(repo, "commit", "-m", "theirs");
    yield* run(repo, "checkout", "main");

    const blocks = Effect.fnUntraced(function* <E>(
      name: string,
      blockedBy: string,
      fill: (path: string) => Effect.Effect<void, E>,
    ) {
      const { path, shown, remove, removeAll } = yield* holding(setup, name, fill);
      expect(shown).toMatchObject({ blockedBy });
      for (const attempt of [removeAll, remove])
        expect(yield* Effect.flip(attempt)).toMatchObject({ reason: blockedBy, keptBranch: null });
      expect(yield* fs.exists(path)).toBe(true);
      expect((yield* run(repo, "branch", "--list", "*-kept")).stdout).toBe("");
    });

    yield* blocks("submodule", "holds_more", (path) =>
      fs.writeFileString(`${path}/vendor/lib/mine.txt`, "mine\n"),
    );
    for (const flag of ["--assume-unchanged", "--skip-worktree"])
      yield* blocks(`flag${flag}`, "hidden_edits", (path) =>
        Effect.gen(function* () {
          yield* run(path, "update-index", flag, "tracked.txt");
          yield* fs.writeFileString(`${path}/tracked.txt`, "hidden\n");
        }),
      );
    for (const command of ["rebase", "merge"])
      yield* blocks(command, "autostash", (path) =>
        Effect.gen(function* () {
          yield* fs.writeFileString(`${path}/tracked.txt`, "ours\n");
          yield* fs.writeFileString(`${path}/mine.txt`, "first\n");
          yield* run(path, "add", "tracked.txt", "mine.txt");
          yield* run(path, "commit", "-m", "ours");
          yield* fs.writeFileString(`${path}/mine.txt`, "only in the stash\n");
          yield* run(path, command, "--autostash", "theirs").pipe(Effect.ignore);
          expect(yield* fs.readFileString(`${path}/mine.txt`)).toBe("first\n");
        }),
      );

    // The flag alone, or a submodule folder with only Finder's own file, keeps nothing.
    const clean = yield* holding(setup, "clean", (path) =>
      Effect.gen(function* () {
        yield* run(path, "update-index", "--assume-unchanged", "tracked.txt");
        yield* fs.writeFileString(`${path}/vendor/lib/.DS_Store`, "Finder\n");
      }),
    );
    expect(clean.shown.blockedBy).toBeUndefined();
    expect(yield* clean.removeAll).toEqual({ removed: true, keptBranch: null });
    expect((yield* space.list).worktrees).toHaveLength(5);
  }).pipe(Effect.scoped, Effect.provide(testLayer)),
);

it.live("unlocks a worktree once what kept it is gone, without another measurement", () =>
  Effect.gen(function* () {
    const setup = yield* fixture;
    const { fs, run, space, walk } = setup;
    const listed = space.list.pipe(Effect.map(({ worktrees }) => worktrees[0]!));
    const { path, shown, removeAll } = yield* holding(setup, "locked", (at) =>
      Effect.gen(function* () {
        yield* run(at, "update-index", "--assume-unchanged", "tracked.txt");
        yield* fs.writeFileString(`${at}/tracked.txt`, "hidden\n");
      }),
    );
    expect(shown).toMatchObject({ blockedBy: "hidden_edits", uncommittedFiles: 0 });
    yield* run(path, "update-index", "--no-assume-unchanged", "tracked.txt");
    const unlocked = yield* listed;
    expect(unlocked.blockedBy).toBeUndefined();
    // The edit is no secret any more, so the row has to own up to it.
    expect(unlocked).toMatchObject({ uncommittedFiles: 1, uncommittedPaths: ["tracked.txt"] });
    yield* run(path, "checkout", "tracked.txt");

    // A walk that broke off has found nothing, so it locks nothing.
    walk.reason = "worktree could not be fully inspected";
    expect(yield* Effect.flip(removeAll)).toMatchObject({ reason: "failed" });
    expect((yield* listed).blockedBy).toBeUndefined();

    walk.reason = StorageCleanup.NESTED_REPOSITORY;
    expect(yield* Effect.flip(removeAll)).toMatchObject({ reason: "holds_more" });
    expect((yield* listed).blockedBy).toBe("holds_more");
    walk.reason = null;
    expect((yield* listed).blockedBy).toBeUndefined();
    expect(yield* removeAll).toEqual({ removed: true, keptBranch: null });
  }).pipe(Effect.scoped, Effect.provide(testLayer)),
);

it.live("says where the files are when the folder won't go, and saves them once", () =>
  Effect.gen(function* () {
    const setup = yield* fixture;
    const { fs, run, repo } = setup;
    const { path, remove } = yield* holding(setup, "stuck", (at) =>
      Effect.gen(function* () {
        yield* fs.makeDirectory(`${at}/output`);
        yield* fs.writeFileString(`${at}/output/built.txt`, "built\n");
        yield* fs.writeFileString(`${at}/tracked.txt`, "staged\n");
        yield* run(at, "add", "tracked.txt");
        yield* fs.writeFileString(`${at}/tracked.txt`, "later\n");
      }),
    );
    // As Docker leaves a folder it wrote as root.
    yield* fs.chmod(`${path}/output`, 0o555);
    yield* Effect.addFinalizer(() => fs.chmod(`${path}/output`, 0o755).pipe(Effect.ignore));
    const branches = run(repo, "branch", "--list", "stuck-kept*").pipe(
      Effect.map(({ stdout }) => stdout.trim()),
    );
    for (const _try of [1, 2]) {
      expect(yield* Effect.flip(remove)).toMatchObject({
        reason: "failed",
        keptBranch: "stuck-kept",
      });
      expect(yield* branches).toBe("stuck-kept");
    }
    expect(yield* fs.readFileString(`${path}/output/built.txt`)).toBe("built\n");
    yield* fs.writeFileString(`${path}/tracked.txt`, "changed since\n");
    expect(yield* Effect.flip(remove)).toMatchObject({ keptBranch: "stuck-kept-2" });
  }).pipe(Effect.scoped, Effect.provide(testLayer)),
);
