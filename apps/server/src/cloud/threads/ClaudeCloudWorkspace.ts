import { CommandId, ThreadId, type RunId } from "@t3tools/contracts/baseSchemas";
import { CLAUDE_CLOUD_THREAD_ID_PREFIX } from "@t3tools/contracts/matterClaudeCloud";
import { claudeCloudAccountInstanceId } from "@t3tools/contracts/matterClaudeCloudInstances";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { randomUuidV4 } from "@t3tools/provider-core/server/randomUuid";
import { writeFileStringAtomically } from "@t3tools/shared/atomicWrite";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import * as ServerConfig from "../../config.ts";
import * as GitWorkflowService from "../../git/GitWorkflowService.ts";
import * as EventSink from "../../orchestration-v2/EventSink.ts";
import * as IdAllocator from "@t3tools/provider-core/server/IdAllocator";
import * as ProjectionStore from "../../orchestration-v2/ProjectionStore.ts";
import * as ThreadManagement from "../../orchestration-v2/ThreadManagementService.ts";
import * as ProjectStore from "../../orchestration-v2/ProjectStore.ts";
import * as VcsStatusBroadcaster from "../../vcs/VcsStatusBroadcaster.ts";
import { withGitCheckoutLease } from "../../workspace/workspaceLease.ts";
import * as ClaudeCloudRunner from "../ClaudeCloudRunner.ts";
import * as ClaudeCloudService from "../ClaudeCloudService.ts";
import * as ClaudeCloudSessionsApi from "../ClaudeCloudSessionsApi.ts";
import {
  adoptClaudeCloudBranch,
  CLAUDE_CLOUD_GIT_ENV,
  isPristine,
  shareClaudeCloudMirror,
  syncClaudeCloudMirror,
} from "./claudeCloudMirror.ts";
import {
  claudeCloudUnsharedNote,
  removeClaudeCloudLaunchBranch,
} from "./claudeCloudLaunchBranch.ts";
import { claudeCloudThreadOf, type ClaudeCloudWorkspaceShare } from "./claudeCloudThreadBackend.ts";

const GIT_TIMEOUT_MS = 30_000;
const SYNC_TIMEOUT = "20 seconds";

const Workspace = Schema.Struct({
  version: Schema.Literal(1),
  threadId: ThreadId,
  /** The checkout the session is launched from. */
  source: Schema.String,
  /** The thread's own worktree, which follows the session's branch. */
  path: Schema.String,
  placeholder: Schema.NullOr(Schema.String),
  synced: Schema.String,
  /** Whether a session was started from it; the next one starts from the worktree itself. */
  launched: Schema.Boolean,
  /** The branch the session cloned, and whether Matter put it on GitHub for that. */
  launchBranch: Schema.optional(
    Schema.Struct({
      branch: Schema.String,
      commit: Schema.String,
      created: Schema.Boolean,
      /** The session has its checkout, so it needs the branch no more. */
      cloned: Schema.optional(Schema.Boolean),
    }),
  ),
});
type Workspace = typeof Workspace.Type;

const WorkspaceJson = Schema.fromJsonString(Workspace);
const decode = Schema.decodeUnknownOption(WorkspaceJson);
const encode = Schema.encodeSync(WorkspaceJson);

/** The worktree each Claude Cloud thread keeps on this machine. */
export const make = Effect.gen(function* () {
  const cloud = yield* ClaudeCloudService.ClaudeCloudService;
  const sessions = yield* ClaudeCloudSessionsApi.ClaudeCloudSessionsApi;
  const runner = yield* ClaudeCloudRunner.ClaudeCloudRunner;
  const gitWorkflow = yield* GitWorkflowService.GitWorkflowService;
  const threads = yield* ThreadManagement.ThreadManagementService;
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const projects = yield* ProjectStore.ProjectStoreV2;
  const events = yield* EventSink.EventSinkV2;
  const ids = yield* IdAllocator.IdAllocatorV2;
  const vcsStatus = yield* VcsStatusBroadcaster.VcsStatusBroadcaster;
  const { stateDir } = yield* ServerConfig.ServerConfig;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const scope = yield* Effect.scope;

  const directory = path.join(stateDir, "claude-cloud-threads", "workspaces");
  const fileFor = (threadId: ThreadId) =>
    path.join(directory, `${threadId.replace(/[^\w-]/g, "_")}.json`);
  const exists = (folder: string) =>
    fileSystem.exists(folder).pipe(Effect.orElseSucceed(() => false));

  const read = (threadId: ThreadId) =>
    fileSystem.readFileString(fileFor(threadId)).pipe(
      Effect.map((raw) => Option.getOrNull(decode(raw))),
      Effect.orElseSucceed(() => null),
    );
  const save = (threadId: ThreadId, workspace: Workspace) =>
    writeFileStringAtomically({ filePath: fileFor(threadId), contents: encode(workspace) }).pipe(
      Effect.provideService(FileSystem.FileSystem, fileSystem),
      Effect.provideService(Path.Path, path),
    );

  const gitIn = (cwd: string) => (args: ReadonlyArray<string>) =>
    runner.exec({
      command: "git",
      args,
      cwd,
      env: { ...process.env, ...CLAUDE_CLOUD_GIT_ENV },
      timeoutMs: GIT_TIMEOUT_MS,
    });
  const mirrorOf = ({ path: cwd, placeholder, synced }: Workspace) => ({
    git: gitIn(cwd),
    placeholder,
    synced,
  });

  const sessionBranch = (input: {
    readonly sessionId: string;
    readonly instanceId: ProviderInstanceId;
  }) => sessions.getSession(input).pipe(Effect.map(({ branch }) => branch));

  /** Points the thread and the run's checkpoints, both set when the message was sent, at `cwd`. */
  const moveThread = Effect.fnUntraced(function* (
    records: Effect.Success<ReturnType<typeof readRun>>,
    cwd: string,
  ) {
    const { thread, runs, nodes, checkpointScopes } = records;
    const run = runs[0];
    if (thread.worktreePath !== cwd) {
      yield* threads.dispatch({
        type: "thread.metadata.update",
        commandId: CommandId.make(yield* randomUuidV4),
        threadId: thread.id,
        worktreePath: cwd,
        branch: yield* gitWorkflow.currentBranch(cwd),
        expectedWorktreePath: thread.worktreePath,
      });
    }
    if (run === undefined) return;
    const scopeId = nodes.find((node) => node.id === run.rootNodeId)?.checkpointScopeId;
    const scope = checkpointScopes.find((candidate) => candidate.id === scopeId);
    if (scope === undefined || scope.cwd === cwd) return;
    yield* events.write({
      events: [
        {
          id: yield* ids.allocate.event({ threadId: thread.id }),
          type: "checkpoint-scope.created",
          threadId: thread.id,
          runId: run.id,
          nodeId: scope.nodeId,
          providerInstanceId: run.providerInstanceId,
          occurredAt: yield* DateTime.now,
          payload: { ...scope, cwd },
        },
      ],
    });
  });

  const readRun = (threadId: ThreadId, runId: RunId | null) =>
    projections.getThreadRecords(threadId, ["runs", "nodes", "checkpointScopes"], {
      runIds: runId === null ? [] : [runId],
    });

  /**
   * Where a session started elsewhere stands: what it pushed, or the branch it was cloned from. Null
   * when neither can be fetched, since the project's own checkout may hold unrelated work.
   */
  const sessionStart = Effect.fnUntraced(function* (cwd: string, sessionId: string) {
    const git = gitIn(cwd);
    const { branch, baseBranch } = yield* sessions.getSession({ sessionId });
    const fetch = Effect.fnUntraced(function* (name: string) {
      const ref = `refs/remotes/origin/${name}`;
      yield* git(["fetch", "--quiet", "--no-tags", "origin", `+refs/heads/${name}:${ref}`]);
      const found = yield* git(["rev-parse", "--verify", "-q", `${ref}^{commit}`]);
      return found.exitCode === 0 ? { ref, commit: found.stdout.trim() } : null;
    });
    const listed =
      baseBranch == null ? yield* git(["ls-remote", "--symref", "origin", "HEAD"]) : null;
    const from = baseBranch ?? /^ref: refs\/heads\/(\S+)/.exec(listed?.stdout ?? "")?.[1];
    const base = from === undefined ? null : yield* fetch(from);
    const pushed = branch === null ? null : yield* fetch(branch);
    const start = pushed ?? base;
    return start === null ? null : { commit: start.commit, base: base?.ref };
  });

  /** Making a launch's branch and taking one off again never overlap. */
  const branches = yield* Semaphore.make(1);

  const prepareNow = Effect.fn("ClaudeCloudWorkspace.prepare")(function* (
    threadId: ThreadId,
    runId: RunId | null,
  ) {
    const records = yield* readRun(threadId, runId);
    const { thread } = records;
    const known = yield* read(threadId);
    if (known !== null && (known.launched || thread.worktreePath === known.path)) {
      if (yield* exists(known.path)) return yield* moveThread(records, known.path);
    }

    const project = Option.getOrUndefined(yield* projects.get(thread.projectId));
    const source =
      thread.worktreePath !== null && (yield* exists(thread.worktreePath))
        ? thread.worktreePath
        : project?.workspaceRoot;
    if (source === undefined) return;
    // A session started elsewhere already has its branch, which the worktree joins.
    const joined = known === null ? sessionOf(threadId) : null;
    const start = joined === null ? null : yield* sessionStart(source, joined);
    if (joined !== null && start === null) return;
    const launchBranch = start === null ? yield* cloud.prepareThreadBranch(source) : null;
    const commit = start?.commit ?? launchBranch!.commit;
    // A branch Matter only put on GitHub for the launch is gone from there soon after it.
    const base =
      launchBranch === null
        ? start?.base
        : launchBranch.created
          ? launchBranch.branch
          : `refs/remotes/origin/${launchBranch.branch}`;
    const sharing = yield* projections.getThreadWorktreePaths({ includeArchived: true });
    const own =
      joined === null &&
      source === thread.worktreePath &&
      sharing.every((other) => other.threadId === threadId || other.worktreePath !== source) &&
      (yield* isPristine(gitIn(source), commit));
    const placeholder = own ? null : `claude-cloud/${(yield* randomUuidV4).slice(0, 8)}`;
    const cwd =
      placeholder === null
        ? source
        : (yield* gitWorkflow.createWorktree({
            cwd: project?.workspaceRoot ?? source,
            refName: commit,
            newRefName: placeholder,
            baseRefName: base,
            path: null,
          })).worktree.path;
    yield* save(threadId, {
      version: 1,
      threadId,
      source,
      path: cwd,
      placeholder,
      synced: commit,
      launched: joined !== null,
      ...(launchBranch === null
        ? {}
        : { launchBranch: { branch: launchBranch.branch, commit, created: launchBranch.created } }),
    });
    yield* moveThread(records, cwd);
  });

  const sessionOf = (threadId: ThreadId): string | null => {
    if (!threadId.startsWith(CLAUDE_CLOUD_THREAD_ID_PREFIX)) return null;
    const sessionId = threadId.slice(CLAUDE_CLOUD_THREAD_ID_PREFIX.length);
    return claudeCloudThreadOf(sessionId) === threadId ? sessionId : null;
  };

  const notPrepared = (threadId: ThreadId, cause: unknown) =>
    Effect.logWarning("claude-cloud.workspace-not-prepared", { threadId, cause });

  /** The launch reports what is wrong with the checkout itself, so a failure here only logs. */
  const prepare = (threadId: ThreadId, runId: RunId) =>
    projections.getThreadRecords(threadId, ["runs"], { runIds: [runId] }).pipe(
      Effect.flatMap(({ runs }) =>
        runs[0] !== undefined &&
        claudeCloudAccountInstanceId(runs[0].providerInstanceId) !== undefined
          ? branches.withPermit(prepareNow(threadId, runId))
          : Effect.void,
      ),
      Effect.catchCause((cause) => notPrepared(threadId, cause)),
    );

  const follow = Effect.fn("ClaudeCloudWorkspace.follow")(function* (
    input: {
      readonly threadId: ThreadId;
      readonly sessionId: string;
      readonly instanceId: ProviderInstanceId;
    },
    how: "adopt" | "sync",
  ) {
    const workspace = yield* read(input.threadId);
    if (workspace === null || !(yield* exists(workspace.path))) return;
    const branch = yield* sessionBranch(input);
    if (branch === null) return;
    const mirror = mirrorOf(workspace);
    const synced = yield* withGitCheckoutLease(
      workspace.path,
      how === "adopt"
        ? adoptClaudeCloudBranch(mirror, branch).pipe(Effect.as(null))
        : syncClaudeCloudMirror(mirror, branch),
    );
    if (synced !== null) yield* save(input.threadId, { ...workspace, synced });
    yield* vcsStatus.refreshLocalStatus(workspace.path);
  });

  /** What each thread was last told it holds back, so a message repeats nothing. */
  const told = new Map<ThreadId, string>();

  const shareNow = Effect.fn("ClaudeCloudWorkspace.share")(function* (
    input: Parameters<typeof follow>[0],
  ) {
    const nothing: ClaudeCloudWorkspaceShare = { forSession: null, forUser: null };
    const workspace = yield* read(input.threadId);
    if (workspace === null || !(yield* exists(workspace.path))) return nothing;
    const branch = yield* sessionBranch(input);
    if (branch === null) return nothing;
    const { settings } = yield* cloud.currentSettings;
    const { pull, kept, dirty } = yield* withGitCheckoutLease(
      workspace.path,
      shareClaudeCloudMirror(mirrorOf(workspace), branch, settings.autoPushBeforeLaunch),
    );
    if (pull !== null) yield* save(input.threadId, { ...workspace, synced: pull });
    const note = claudeCloudUnsharedNote({ leftOut: kept, dirty });
    const repeated = note === null || told.get(input.threadId) === note;
    if (note === null) told.delete(input.threadId);
    else told.set(input.threadId, note);
    return {
      forSession:
        pull === null
          ? null
          : `<matter_note>The user added commits to your branch ${branch} on GitHub, so your checkout is out of date. First run \`git pull --ff-only origin ${branch}\`, then do what the message below asks.</matter_note>`,
      forUser: repeated ? null : note,
    };
  });

  const share = (input: Parameters<typeof follow>[0]) =>
    shareNow(input).pipe(
      Effect.timeout(SYNC_TIMEOUT),
      Effect.catchCause((cause) =>
        Effect.logWarning("claude-cloud.workspace-not-shared", {
          threadId: input.threadId,
          cause,
        }).pipe(Effect.as<ClaudeCloudWorkspaceShare>({ forSession: null, forUser: null })),
      ),
    );

  const quietly = <E>(threadId: ThreadId, effect: Effect.Effect<void, E>) =>
    effect.pipe(
      Effect.timeout(SYNC_TIMEOUT),
      Effect.catchCause((cause) =>
        Effect.logWarning("claude-cloud.workspace-not-synced", { threadId, cause }),
      ),
    );

  const sync = Effect.fn("ClaudeCloudWorkspace.sync")(function* (
    input: Parameters<typeof follow>[0],
  ) {
    // A session started elsewhere gets its worktree when it opens, or once it has a branch.
    if (sessionOf(input.threadId) === input.sessionId && (yield* read(input.threadId)) === null) {
      yield* branches
        .withPermit(prepareNow(input.threadId, null))
        .pipe(Effect.catchCause((cause) => notPrepared(input.threadId, cause)));
    }
    yield* quietly(input.threadId, follow(input, "sync"));
  });

  const launch = Effect.fn("ClaudeCloudWorkspace.launch")(function* (
    input: ClaudeCloudService.ClaudeCloudThreadLaunchInput & { readonly threadId: ThreadId },
  ) {
    const { threadId, instanceId } = input;
    const workspace = yield* read(threadId);
    const cwd =
      workspace === null || input.cwd !== workspace.path
        ? input.cwd
        : workspace.launched
          ? workspace.path
          : workspace.source;
    const launched = yield* cloud.launchForThread({ ...input, cwd });
    if (workspace !== null) {
      yield* save(threadId, { ...workspace, launched: true }).pipe(Effect.ignore);
      yield* quietly(
        threadId,
        follow({ threadId, instanceId, sessionId: launched.sessionId }, "adopt"),
      );
    }
    return launched;
  });

  /**
   * Takes the branch Matter put on GitHub for a launch off again, once every session that started
   * from it has its checkout. A session's own branch stays: it can hold work nobody has merged.
   * Answers false while GitHub can't be reached.
   */
  const dropLaunchBranch = Effect.fn("ClaudeCloudWorkspace.dropLaunchBranch")(function* (
    threadId: ThreadId,
  ) {
    const workspace = yield* read(threadId);
    const mine = workspace?.launchBranch;
    if (workspace === null || mine === undefined) return true;
    if (mine.cloned !== true) {
      yield* save(threadId, { ...workspace, launchBranch: { ...mine, cloned: true } });
    }
    const names = yield* fileSystem.readDirectory(directory);
    const saved = yield* Effect.forEach(names, (name) =>
      fileSystem
        .readFileString(path.join(directory, name))
        .pipe(Effect.map((raw) => Option.getOrNull(decode(raw)))),
    );
    const sharing = saved.flatMap((other) =>
      other?.launchBranch !== undefined &&
      other.source === workspace.source &&
      other.launchBranch.branch === mine.branch
        ? [{ ...other, launchBranch: other.launchBranch }]
        : [],
    );
    const made = sharing.find((other) => other.launchBranch.created);
    if (made === undefined || sharing.some((other) => other.launchBranch.cloned !== true)) {
      return true;
    }
    const cwd = (yield* exists(workspace.path)) ? workspace.path : workspace.source;
    if (!(yield* removeClaudeCloudLaunchBranch({ ...made.launchBranch, git: gitIn(cwd) }))) {
      return false;
    }
    yield* save(made.threadId, {
      ...made,
      launchBranch: { ...made.launchBranch, created: false },
    });
    return true;
  });

  /** A try GitHub never answered is made again now, and by the session's next turn after that. */
  const dropUntilGone = (threadId: ThreadId) =>
    branches.withPermit(dropLaunchBranch(threadId)).pipe(
      Effect.timeoutOrElse({ duration: SYNC_TIMEOUT, orElse: () => Effect.succeed(false) }),
      Effect.repeat({ schedule: Schedule.spaced("30 seconds"), times: 10, until: (gone) => gone }),
      Effect.catchCause((cause) =>
        Effect.logWarning("claude-cloud.launch-branch-kept", { threadId, cause }),
      ),
      Effect.asVoid,
    );

  return {
    prepare,
    launch,
    dropLaunchBranch: dropUntilGone,
    forget: (threadId: ThreadId) =>
      dropUntilGone(threadId).pipe(
        Effect.andThen(fileSystem.remove(fileFor(threadId), { force: true }).pipe(Effect.ignore)),
        Effect.forkIn(scope),
        Effect.asVoid,
      ),
    share,
    sync,
  };
});
