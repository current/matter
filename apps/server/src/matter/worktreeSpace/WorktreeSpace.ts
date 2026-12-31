import { ProviderSessionId, ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  MATTER_WORKTREE_UNUSED_DAYS,
  MatterUnusedWorktree,
  MatterWorktreeRemoveErrorCode,
  type MatterWorktreeRemoval,
  type MatterWorktreeRemoveRequest,
  type MatterWorktreeRemoveResponse,
  type MatterWorktreeSpaceResponse,
} from "@t3tools/contracts/matterWorktreeSpace";
import type { OrchestrationV2ThreadShell } from "@t3tools/contracts/orchestrationV2";
import { resolveWorktreeT3Home } from "@t3tools/shared/devHome";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import { isWslSharePath } from "@t3tools/shared/path";
import { unquoteGitPatchPath } from "@t3tools/shared/gitPatchPath";
import { fromJsonStringPretty } from "@t3tools/shared/schemaJson";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as SqlClient from "effect/sql/SqlClient";

import * as ServerConfig from "../../config.ts";
import * as GitManager from "../../git/GitManager.ts";
import * as ProjectionStore from "../../orchestration-v2/ProjectionStore.ts";
import * as ProjectStore from "../../orchestration-v2/ProjectStore.ts";
import * as ProviderSessionManager from "../../orchestration-v2/ProviderSessionManager.ts";
import * as HostResources from "../../resourceTelemetry/HostResources.ts";
import { forkParked } from "../../serverActivation.ts";
import * as Settings from "../../serverSettings.ts";
import * as StorageCleanup from "../../storageCleanup.ts";
import * as TerminalManager from "../../terminal/Manager.ts";
import * as GitVcsDriver from "../../vcs/GitVcsDriver.ts";
import * as TaskFolders from "../../workspace/TaskFolders.ts";
import { withWorkspaceLease } from "../../workspace/workspaceLease.ts";
import { isFilesystemRoot, managedWorktreesDirectories } from "../../worktreesDirectory.ts";
import * as StateFile from "../stateFile.ts";
import * as KeepWorktreeFiles from "./keepWorktreeFiles.ts";

const DAY_MS = 86_400_000;
const UNUSED_MS = MATTER_WORKTREE_UNUSED_DAYS * DAY_MS;
/** A worktree nobody used since keeps its measured size this long; the walk is the costly part. */
const KEEP_SIZE_MS = 7 * DAY_MS;
/** The list waits for this, so a locked worktree that takes longer to check stays locked. */
const RECHECK_TIMEOUT = "10 seconds";
/** How many finished deletions the list still names for a client that missed the answer. */
const REMEMBERED_REMOVALS = 200;

const StoredWorktree = Schema.Struct({
  ...MatterUnusedWorktree.fields,
  /** Every chat bound to it, so a review can tell when one of them started again. */
  threadIds: Schema.Array(ThreadId),
  /** The project's own checkout, which Git removes the worktree from. */
  repositoryPath: Schema.String,
  sizedAt: Schema.String,
  /** The lock is a repository inside it, which only a walk of the whole folder can find. */
  nestedRepository: Schema.optional(Schema.Boolean),
});
type StoredWorktree = typeof StoredWorktree.Type;
const UNLOCKED = { blockedBy: undefined, nestedRepository: undefined };
const StoredFile = Schema.Struct({
  version: Schema.Literal(1),
  measuredAt: Schema.NullOr(Schema.String),
  worktrees: Schema.Array(StoredWorktree),
});
type StoredFile = typeof StoredFile.Type;
const decodeStored = Schema.decodeUnknownSync(StoredFile);
const encodeStored = Schema.encodeEffect(fromJsonStringPretty(StoredFile));

export class WorktreeRemoveError extends Schema.TaggedError<WorktreeRemoveError>()(
  "WorktreeRemoveError",
  {
    reason: MatterWorktreeRemoveErrorCode,
    /** Set when the files were saved here and the folder then could not be deleted. */
    keptBranch: Schema.NullOr(Schema.String),
  },
) {}
const isRemoveError = Schema.is(WorktreeRemoveError);
const refuse = (reason: MatterWorktreeRemoveErrorCode, keptBranch: string | null = null) =>
  new WorktreeRemoveError({ reason, keptBranch });

/** What unused worktrees hold, measured in the background about once a day. */
export class WorktreeSpace extends Context.Service<
  WorktreeSpace,
  {
    readonly list: Effect.Effect<MatterWorktreeSpaceResponse>;
    readonly remove: (
      request: MatterWorktreeRemoveRequest,
      /** Saves uncommitted files on a new branch first, and deletes nothing when that fails. */
      options: { readonly keepFiles: boolean },
    ) => Effect.Effect<MatterWorktreeRemoveResponse, WorktreeRemoveError>;
    /** Measures now. The schedule calls this; nothing a client can reach does. */
    readonly measure: Effect.Effect<void>;
  }
>()("t3/matter/worktreeSpace/WorktreeSpace") {}

const activityAt = (threads: ReadonlyArray<OrchestrationV2ThreadShell>) =>
  Math.max(...threads.map(StorageCleanup.storageCleanupActivityAt));

const make = Effect.gen(function* () {
  const config = yield* ServerConfig.ServerConfig;
  const settingsService = yield* Settings.ServerSettingsService;
  const projectStore = yield* ProjectStore.ProjectStoreV2;
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const providerSessions = yield* ProviderSessionManager.ProviderSessionManagerV2;
  const cleanup = yield* StorageCleanup.StorageCleanup;
  const terminals = yield* TerminalManager.TerminalManager;
  const taskFolders = yield* TaskFolders.TaskFolders;
  const git = yield* GitVcsDriver.GitVcsDriver;
  const gitManager = yield* GitManager.GitManager;
  const hostResources = yield* Effect.serviceOption(HostResources.HostResources);
  const sql = yield* SqlClient.SqlClient;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const isWindows = yield* HostProcess.isWindows;
  const sharesBlocks = (yield* HostProcess.Platform) === "darwin";

  const file = yield* StateFile.make<StoredFile>({
    filePath: path.join(config.stateDir, "matter-worktree-space.json"),
    empty: { version: 1, measuredAt: null, worktrees: [] },
    decode: decodeStored,
  });
  const lock = yield* Semaphore.make(1);
  const scope = yield* Effect.scope;
  const removals = new Map<string, MatterWorktreeRemoval>();
  const keep = yield* KeepWorktreeFiles.make;

  const pathKey = (target: string) => (isWindows ? target.toLowerCase() : target);
  const within = (root: string, target: string) => {
    const relative = path.relative(pathKey(root), pathKey(target));
    return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
  };
  const realPath = (target: string) =>
    isWslSharePath(target)
      ? Effect.succeed(target)
      : fs.realPath(path.resolve(target)).pipe(Effect.orElseSucceed(() => path.resolve(target)));

  // A worktree's dev home holds a copy of real data, whose settings can name real worktrees.
  const isWorktreeDevHome =
    (yield* resolveWorktreeT3Home(config.baseDir)) === path.resolve(config.baseDir);
  const managedRoots = Effect.gen(function* () {
    const settings = yield* settingsService.getSettings;
    const directories = isWorktreeDevHome
      ? [config.worktreesDir]
      : managedWorktreesDirectories(
          settings,
          config.worktreesDir,
          path,
          yield* HostProcess.HomeDirectory,
        );
    const roots = yield* Effect.forEach(directories, realPath);
    return roots.filter((root) => !isFilesystemRoot(root, path));
  });

  /** The linked worktrees of one repository, as Git records them. */
  const linkedWorktrees = Effect.fnUntraced(function* (repositoryPath: string) {
    const { stdout } = yield* git.execute({
      operation: "WorktreeSpace.list",
      cwd: repositoryPath,
      args: ["worktree", "list", "--porcelain"],
    });
    return stdout
      .split(/\r?\n\r?\n/)
      .slice(1)
      .flatMap((record) => {
        const lines = record.trim().split(/\r?\n/);
        const value = (key: string) =>
          lines.find((line) => line.startsWith(`${key} `))?.slice(key.length + 1);
        const worktree = value("worktree");
        const held = lines.some((line) => /^(locked|prunable|bare)( |$)/.test(line));
        if (worktree === undefined || held) return [];
        return [{ path: worktree, branch: value("branch")?.replace(/^refs\/heads\//, "") ?? null }];
      });
  });

  const headOf = (repositoryPath: string) =>
    git.resolveCommit({ cwd: repositoryPath, revision: "HEAD" }).pipe(Effect.option);

  const localWork = Effect.fnUntraced(function* (
    worktreePath: string,
    branch: string | null,
    readProjectHead: ReturnType<typeof headOf>,
  ) {
    const uncommittedPaths: Array<string> = [];
    let uncommittedFiles = 0;
    let stagedApart = false;
    // Counted line by line, so however long the list is, no file in it goes uncounted.
    yield* git.execute({
      operation: "WorktreeSpace.status",
      cwd: worktreePath,
      args: [
        "--no-optional-locks",
        "-c",
        "core.quotePath=false",
        "-c",
        "core.fsmonitor=false",
        "-c",
        "core.untrackedCache=false",
        "status",
        "--porcelain=v1",
        "--no-renames",
        "--ignore-submodules=none",
        // Each file of a new folder counts, or files added to it later would go unnoticed.
        "--untracked-files=all",
      ],
      timeoutMs: 2 * 60_000,
      maxOutputBytes: 64 * 1024,
      appendTruncationMarker: true,
      keepLineCallbacksAfterTruncation: true,
      progress: {
        onStdoutLine: (line) =>
          Effect.sync(() => {
            if (line === "") return;
            uncommittedFiles += 1;
            stagedApart ||= /^[^ ?][^ ?] /.test(line);
            const name = line.slice(3);
            if (uncommittedFiles <= 2)
              uncommittedPaths.push(name.startsWith('"') ? unquoteGitPatchPath(name) : name);
          }),
      },
      raisesOomScore: true,
    });
    const projectHead = yield* readProjectHead;
    const unpushed = yield* git.execute({
      operation: "WorktreeSpace.unpushed",
      cwd: worktreePath,
      args: [
        "rev-list",
        "--count",
        "HEAD",
        "--not",
        "--remotes",
        // On no branch, only commits no other branch has would go with the folder.
        ...(branch === null ? ["--branches"] : []),
        ...Option.match(projectHead, { onNone: () => [], onSome: (head) => [head.commitSha] }),
      ],
      raisesOomScore: true,
    });
    return {
      uncommittedFiles,
      uncommittedPaths,
      unpushedCommits: Number.parseInt(unpushed.stdout.trim(), 10),
      stagedApart,
    };
  });

  const quietThreads = Effect.fnUntraced(function* (threadIds: ReadonlyArray<ThreadId>) {
    const now = yield* Clock.currentTimeMillis;
    const settings = yield* settingsService.getSettings;
    const threads = (yield* Effect.forEach(
      threadIds,
      (threadId) => projections.getThreadShell(threadId),
      { concurrency: 8 },
    )).filter((thread) => thread !== null);
    const quiet =
      threads.every((thread) => StorageCleanup.storageCleanupThreadIdle(thread, now, settings)) &&
      (threads.length === 0 || activityAt(threads) <= now - UNUSED_MS);
    return quiet ? threads : null;
  });
  const isQuiet = (threadIds: ReadonlyArray<ThreadId>) =>
    quietThreads(threadIds).pipe(
      Effect.map((threads) => threads !== null),
      Effect.orElseSucceed(() => false),
    );
  /** Ends when a chat in the worktree starts again, which drops the walk it races. */
  const untilUsed = (threadIds: ReadonlyArray<ThreadId>) =>
    isQuiet(threadIds).pipe(
      Effect.repeat({ schedule: Schedule.spaced("5 seconds"), while: (quiet) => quiet }),
      Effect.as(null),
    );

  const save = Effect.fnUntraced(function* (stored: StoredFile) {
    yield* file.write(yield* encodeStored(stored).pipe(Effect.orDie));
  });

  /** When a worktree no chat claims was last touched: a commit or checkout, or a new entry in it. */
  const touchedAt = Effect.fnUntraced(function* (worktreePath: string) {
    const log = yield* git
      .execute({
        operation: "WorktreeSpace.headLog",
        cwd: worktreePath,
        args: ["rev-parse", "--git-path", "logs/HEAD"],
      })
      .pipe(Effect.map((result) => path.resolve(worktreePath, result.stdout.trim())));
    const times = yield* Effect.forEach([worktreePath, log], (target) =>
      fs.stat(target).pipe(
        Effect.map((stat) => Option.match(stat.mtime, { onNone: () => 0, onSome: Number })),
        Effect.orElseSucceed(() => 0),
      ),
    );
    return Math.max(...times);
  });

  const measureAll = Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis;
    const previous = new Map(
      (yield* file.read).worktrees.map((worktree) => [worktree.path, worktree]),
    );
    const roots = yield* managedRoots;
    const snapshot = yield* projections.getShellSnapshot().pipe(NodeSqliteClient.readOnly);
    const threads = [...snapshot.threads, ...snapshot.archivedThreads].filter(
      (thread) => thread.worktreePath !== null,
    );
    const threadPaths = yield* Effect.forEach(threads, (thread) => realPath(thread.worktreePath!));
    const projects = (yield* projectStore.listShells()).filter(
      (project) => !isWslSharePath(project.workspaceRoot),
    );
    const projectRoots = yield* Effect.forEach(projects, (project) =>
      realPath(project.workspaceRoot),
    );
    const found = new Map<string, StoredWorktree>();
    for (const [index, project] of projects.entries()) {
      const repositoryPath = projectRoots[index]!;
      const linked = yield* linkedWorktrees(repositoryPath).pipe(Effect.orElseSucceed(() => []));
      let projectHead: Effect.Success<ReturnType<typeof headOf>> | undefined;
      for (const candidate of linked) {
        const worktreePath = yield* realPath(candidate.path);
        if (found.has(worktreePath) || !(yield* fs.exists(worktreePath))) continue;
        if (!roots.some((root) => root !== worktreePath && within(root, worktreePath))) continue;
        if (projectRoots.some((root) => within(worktreePath, root))) continue;
        // A task folder holds several checkouts that go together; its own cleanup rules cover it.
        if ((yield* taskFolders.find(worktreePath)) !== null) continue;
        const bound = threads.filter((_thread, position) =>
          within(worktreePath, threadPaths[position]!),
        );
        const threadIds = bound.map((thread) => thread.id);
        const usedAt = bound.length === 0 ? yield* touchedAt(worktreePath) : activityAt(bound);
        if (usedAt > now - UNUSED_MS || !(yield* isQuiet(threadIds))) continue;
        const owner = bound.toSorted(
          (left, right) =>
            StorageCleanup.storageCleanupActivityAt(right) -
            StorageCleanup.storageCleanupActivityAt(left),
        )[0];
        const lastUsedAt = DateTime.formatIso(DateTime.makeUnsafe(usedAt));
        const known = previous.get(worktreePath);
        const keepsSize =
          known !== undefined &&
          known.bytes !== null &&
          known.lastUsedAt === lastUsedAt &&
          now - Date.parse(known.sizedAt) < KEEP_SIZE_MS;
        const head = (projectHead ??= yield* headOf(repositoryPath));
        const result = yield* Effect.gen(function* () {
          const { stagedApart: _stagedApart, ...work } = yield* localWork(
            worktreePath,
            candidate.branch,
            Effect.succeed(head),
          );
          const bytes = keepsSize
            ? known.bytes
            : (yield* cleanup.measureWorktree(worktreePath)).bytes;
          const blockedBy = yield* keep.blocker(worktreePath);
          return { ...work, bytes, ...(blockedBy === null ? {} : { blockedBy }) };
        }).pipe(
          Effect.raceFirst(untilUsed(threadIds)),
          Effect.catch((error) =>
            Effect.logWarning("Could not measure a worktree", { error }).pipe(Effect.as(null)),
          ),
        );
        if (result === null) continue;
        found.set(worktreePath, {
          path: worktreePath,
          projectTitle: project.title,
          branch: candidate.branch,
          threadId: owner?.id ?? null,
          threadTitle: owner?.title ?? null,
          lastUsedAt,
          ...result,
          threadIds,
          repositoryPath,
          sizedAt: keepsSize ? known.sizedAt : DateTime.formatIso(DateTime.makeUnsafe(now)),
        });
      }
    }
    yield* lock.withPermit(
      save({
        version: 1,
        measuredAt: DateTime.formatIso(DateTime.makeUnsafe(now)),
        worktrees: [...found.values()].toSorted(
          (left, right) => (right.bytes ?? 0) - (left.bytes ?? 0),
        ),
      }),
    );
  });
  const measure = measureAll.pipe(
    Effect.catchCause((cause) => Effect.logWarning("Could not measure worktrees", { cause })),
    Effect.withSpan("WorktreeSpace.measure"),
  );

  const read = file.read.pipe(
    Effect.catch((error) =>
      Effect.logWarning(error.message).pipe(
        Effect.as<StoredFile>({ version: 1, measuredAt: null, worktrees: [] }),
      ),
    ),
  );

  const updateStored = (update: (worktrees: StoredFile["worktrees"]) => StoredFile["worktrees"]) =>
    lock.withPermit(
      file.read.pipe(
        Effect.flatMap((current) => save({ ...current, worktrees: update(current.worktrees) })),
        Effect.ignore,
      ),
    );

  /** The list then says what a worktree holds now, so the person can choose again. */
  const updateListed = (worktreePath: string, now: Partial<StoredWorktree>) =>
    updateStored((worktrees) =>
      worktrees.map((worktree) =>
        worktree.path === worktreePath ? { ...worktree, ...UNLOCKED, ...now } : worktree,
      ),
    );

  /** Unlocks a worktree whose reason has gone, with what it holds now. */
  const recheckLocked = Effect.fnUntraced(
    function* (stored: StoredWorktree) {
      if (stored.blockedBy === undefined) return stored;
      const { path: worktreePath, repositoryPath } = stored;
      if (
        stored.nestedRepository === true &&
        (yield* cleanup.measureWorktree(worktreePath, true)).reason !== null
      )
        return stored;
      const blockedBy = yield* keep.blocker(worktreePath);
      if (blockedBy !== null) return { ...stored, blockedBy };
      const linked = (yield* linkedWorktrees(repositoryPath)).find(
        (entry) => path.resolve(entry.path) === worktreePath,
      );
      if (linked === undefined) return stored;
      // Its hidden edits can be listed now, and a finished rebase is back on its branch.
      const { stagedApart: _stagedApart, ...work } = yield* localWork(
        worktreePath,
        linked.branch,
        headOf(repositoryPath),
      );
      const now = { ...work, branch: linked.branch };
      yield* updateListed(worktreePath, now);
      return { ...stored, ...UNLOCKED, ...now };
    },
    (effect, stored) =>
      effect.pipe(
        Effect.timeout(RECHECK_TIMEOUT),
        Effect.orElseSucceed(() => stored),
      ),
  );

  const list = Effect.gen(function* () {
    const stored = yield* read;
    const current = yield* Effect.filter(
      stored.worktrees,
      (worktree) =>
        fs.exists(worktree.path).pipe(
          Effect.orElseSucceed(() => false),
          Effect.flatMap((exists) =>
            exists ? isQuiet(worktree.threadIds) : Effect.succeed(false),
          ),
        ),
      { concurrency: 4 },
    ).pipe(Effect.flatMap(Effect.forEach(recheckLocked, { concurrency: 4 })));
    const projects = new Map(
      yield* projectStore.listShells().pipe(
        Effect.flatMap(
          Effect.forEach((project) =>
            realPath(project.workspaceRoot).pipe(Effect.map((root) => [root, project.id] as const)),
          ),
        ),
        Effect.orElseSucceed(() => []),
      ),
    );
    return {
      measuredAt: stored.measuredAt,
      keepsFiles: true,
      sharesBlocks,
      removals: [...removals.values()],
      worktrees: current.map(
        ({
          threadIds: _threadIds,
          repositoryPath,
          sizedAt: _sizedAt,
          nestedRepository: _nestedRepository,
          ...worktree
        }) => {
          const projectId = projects.get(repositoryPath);
          return { ...worktree, ...(projectId === undefined ? {} : { projectId }) };
        },
      ),
    };
  });

  /** Whether a chat, terminal, agent process or project uses the folder now. */
  const inUse = Effect.fnUntraced(function* (worktreePath: string) {
    const holds = (target: string) =>
      realPath(target).pipe(Effect.map((resolved) => within(worktreePath, resolved)));
    const bindings = yield* Effect.filter(
      yield* projections.getThreadWorktreePaths({ includeArchived: true }),
      (binding) => holds(binding.worktreePath),
    );
    if (!(yield* isQuiet(bindings.map((binding) => binding.threadId)))) return true;
    for (const project of yield* projectStore.listShells())
      if (yield* holds(project.workspaceRoot)) return true;
    for (const terminal of yield* terminals.listMetadata)
      if (
        (terminal.status === "starting" || terminal.status === "running") &&
        (yield* holds(terminal.cwd))
      )
        return true;
    const sessions = yield* sql<{ id: string; cwd: string | null }>`
      SELECT json_extract(payload_json,'$.id') AS id, json_extract(payload_json,'$.cwd') AS cwd
      FROM orchestration_v2_projection_provider_sessions WHERE status<>'stopped'`.pipe(
      NodeSqliteClient.readOnly,
    );
    for (const session of sessions)
      if (
        session.cwd !== null &&
        (yield* holds(session.cwd)) &&
        (yield* providerSessions.isLive(ProviderSessionId.make(session.id)))
      )
        return true;
    return false;
  });

  const remember = (removal: MatterWorktreeRemoval) => {
    removals.delete(removal.path);
    removals.set(removal.path, removal);
    for (const { path: oldest, state } of removals.values()) {
      if (removals.size <= REMEMBERED_REMOVALS) break;
      if (state !== "removing") removals.delete(oldest);
    }
  };
  const removeListed = Effect.fn("WorktreeSpace.remove")(
    function* (request: MatterWorktreeRemoveRequest, options: { readonly keepFiles: boolean }) {
      const stored = (yield* file.read).worktrees.find(
        (worktree) => worktree.path === request.path,
      );
      if (stored === undefined) return yield* refuse("not_found");
      const { path: worktreePath, repositoryPath } = stored;
      const keptBranch = yield* withWorkspaceLease(
        worktreePath,
        Effect.gen(function* () {
          // Checked again from Git and the disk: a day can have passed since it was listed.
          const linked = (yield* linkedWorktrees(repositoryPath)).find(
            (entry) => path.resolve(entry.path) === worktreePath,
          );
          const roots = yield* managedRoots;
          if (
            linked === undefined ||
            (yield* realPath(worktreePath)) !== worktreePath ||
            !roots.some((root) => root !== worktreePath && within(root, worktreePath))
          )
            return yield* refuse("not_found");
          if (yield* inUse(worktreePath)) return yield* refuse("in_use");
          const inspected = yield* cleanup.measureWorktree(worktreePath, true);
          const nestedRepository = inspected.reason === StorageCleanup.NESTED_REPOSITORY;
          if (inspected.reason !== null && !nestedRepository) return yield* refuse("failed");
          const blockedBy = nestedRepository ? "holds_more" : yield* keep.blocker(worktreePath);
          if (blockedBy !== null) {
            yield* updateListed(worktreePath, { blockedBy, nestedRepository });
            return yield* refuse(blockedBy);
          }
          // Last, since the walk above takes time and this is what the person agreed to lose.
          const work = yield* localWork(worktreePath, linked.branch, headOf(repositoryPath));
          if (
            work.uncommittedFiles > request.uncommittedFiles ||
            work.unpushedCommits > request.unpushedCommits
          ) {
            const { stagedApart: _stagedApart, ...holds } = work;
            yield* updateListed(worktreePath, { ...holds, branch: linked.branch });
            return yield* refuse("changed");
          }
          // A branch keeps its commits without the folder. Commits on no branch would go with it.
          if (linked.branch === null && work.unpushedCommits > 0)
            return yield* refuse("holds_more");
          const deleteFolder = git.removeWorktree({
            cwd: repositoryPath,
            path: worktreePath,
            force: work.uncommittedFiles > 0,
          });
          if (!options.keepFiles || work.uncommittedFiles === 0) {
            if (yield* inUse(worktreePath)) return yield* refuse("in_use");
            yield* deleteFolder;
            return null;
          }
          const kept = yield* keep.save({
            worktreePath,
            branch: linked.branch,
            stagedApart: work.stagedApart,
          });
          yield* Effect.gen(function* () {
            if (yield* inUse(worktreePath)) return yield* refuse("in_use");
            // Last, so nothing written while the files were being saved is lost.
            yield* keep.verify(worktreePath, kept);
          }).pipe(Effect.onError(() => keep.forget(worktreePath, kept)));
          // From here the branch stays whatever happens: it may be all that is left.
          yield* deleteFolder.pipe(
            Effect.tapError((error) => Effect.logWarning("Could not delete a worktree", { error })),
            Effect.mapError(() => refuse("failed", kept.branch)),
          );
          return kept.branch;
        }).pipe(
          // Within the lease, so a second request for the folder ends after this is known.
          Effect.tap((branch) =>
            Effect.sync(() =>
              remember({ path: worktreePath, state: "removed", keptBranch: branch }),
            ),
          ),
        ),
      );
      yield* gitManager.invalidateStatus(repositoryPath);
      yield* updateStored((worktrees) =>
        worktrees.filter((worktree) => worktree.path !== worktreePath),
      );
      return { removed: true as const, keptBranch };
    },
    Effect.tapError((error) =>
      isRemoveError(error)
        ? Effect.void
        : Effect.logWarning("Could not delete a worktree", { error }),
    ),
    Effect.mapError((error) =>
      isRemoveError(error)
        ? error
        : refuse(KeepWorktreeFiles.isKeepFilesError(error) ? error.reason : "failed"),
    ),
  );

  /** Runs to its end when the client goes away, and the list then says what came of it. */
  const remove = Effect.fnUntraced(function* (
    request: MatterWorktreeRemoveRequest,
    options: { readonly keepFiles: boolean },
  ) {
    const { path: worktreePath } = request;
    // Two devices can ask for the same folder; the second only waits for what the first one does.
    const known = removals.get(worktreePath)?.state;
    const first = known === undefined || known === "refused";
    if (first) remember({ path: worktreePath, state: "removing", keptBranch: null });
    const running = yield* removeListed(request, options).pipe(
      Effect.catchIf(
        (refusal) =>
          refusal.reason === "not_found" && removals.get(worktreePath)?.state === "removed",
        () =>
          Effect.succeed({
            removed: true as const,
            keptBranch: removals.get(worktreePath)?.keptBranch ?? null,
          }),
      ),
      Effect.onExit((exit) =>
        Effect.sync(() => {
          if (Exit.isSuccess(exit)) return;
          const refusal = Option.getOrNull(Exit.findErrorOption(exit));
          if (!first && refusal?.reason === "not_found") return;
          remember({
            path: worktreePath,
            state: "refused",
            error: refusal?.reason ?? "failed",
            keptBranch: refusal?.keptBranch ?? null,
          });
        }),
      ),
      Effect.forkIn(scope),
    );
    return yield* Fiber.join(running);
  });

  /** Daily, and only while the machine has memory to spare. */
  const measureWhenDue = Effect.gen(function* () {
    const { measuredAt } = yield* read;
    if (measuredAt !== null && (yield* Clock.currentTimeMillis) - Date.parse(measuredAt) < DAY_MS)
      return;
    if (Option.isSome(hostResources) && (yield* hostResources.value.readPressure).memory !== "none")
      return;
    yield* measure;
  });
  yield* forkParked(
    measureWhenDue.pipe(Effect.repeat(Schedule.spaced("1 hour")), Effect.delay("10 minutes")),
  );

  return WorktreeSpace.of({ list, remove, measure });
});

export const layer = Layer.effect(WorktreeSpace, make);
