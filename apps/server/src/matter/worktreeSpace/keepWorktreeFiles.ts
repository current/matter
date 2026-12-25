import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import * as GitVcsDriver from "../../vcs/GitVcsDriver.ts";

/** Hashing a large checkout or a huge untracked file takes far longer than an ordinary command. */
const TIMEOUT_MS = 20 * 60_000;
/** What Git leaves in a worktree's own folder while one of these waits to be finished. */
const UNFINISHED = [
  "MERGE_HEAD",
  "CHERRY_PICK_HEAD",
  "REVERT_HEAD",
  "rebase-merge",
  "rebase-apply",
  "sequencer",
];

export class KeepFilesError extends Schema.TaggedError<KeepFilesError>()("KeepFilesError", {
  reason: Schema.Literals(["unfinished", "not_kept"]),
  detail: Schema.String,
}) {}

export const isKeepFilesError = Schema.is(KeepFilesError);

export interface KeptFiles {
  readonly branch: string;
  readonly commit: string;
  readonly parent: string;
}

/**
 * Saves a worktree's uncommitted files as a commit on a new local branch. Everything goes through
 * an index of its own, so the worktree's branch, index and files are never written.
 */
export const make = Effect.gen(function* () {
  const git = yield* GitVcsDriver.GitVcsDriver;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;

  const at = (cwd: string, env: NodeJS.ProcessEnv = {}) => {
    const execute = (args: ReadonlyArray<string>, allowNonZeroExit = false) =>
      git.execute({
        operation: "WorktreeSpace.keepFiles",
        cwd,
        args: ["-c", "core.fsmonitor=false", ...args],
        env,
        timeoutMs: TIMEOUT_MS,
        // A line of warnings per file is no reason to fail.
        appendTruncationMarker: true,
        allowNonZeroExit,
      });
    return {
      execute,
      read: (args: ReadonlyArray<string>) =>
        execute(args).pipe(Effect.map((result) => result.stdout.trim())),
    };
  };
  const notKept = (detail: string) => new KeepFilesError({ reason: "not_kept", detail });
  const withoutHooks = Effect.provideService(GitVcsDriver.RepositoryHooks, { _tag: "none" });

  const identity = Effect.fnUntraced(function* (cwd: string) {
    const known = yield* Effect.forEach(["GIT_AUTHOR_IDENT", "GIT_COMMITTER_IDENT"], (name) =>
      at(cwd).execute(["var", name], true),
    );
    if (known.every((result) => result.exitCode === 0)) return {};
    return {
      GIT_AUTHOR_NAME: "Matter",
      GIT_AUTHOR_EMAIL: "matter@localhost",
      GIT_COMMITTER_NAME: "Matter",
      GIT_COMMITTER_EMAIL: "matter@localhost",
    };
  });

  const save = Effect.fn("WorktreeSpace.saveFiles")(function* (input: {
    readonly worktreePath: string;
    readonly branch: string | null;
    /** A file is staged in one version and on disk in another: both are kept, staged first. */
    readonly stagedApart: boolean;
  }) {
    const { worktreePath: cwd } = input;
    const folder = path.basename(cwd);
    const gitDir = yield* at(cwd).read(["rev-parse", "--absolute-git-dir"]);
    const unfinished = yield* Effect.filter(UNFINISHED, (name) =>
      fs.exists(path.join(gitDir, name)),
    );
    // A conflict's three sides live only in the index, and no commit can hold them.
    if (unfinished.length > 0 || (yield* at(cwd).read(["ls-files", "--unmerged"])) !== "")
      return yield* new KeepFilesError({
        reason: "unfinished",
        detail: unfinished.join(", ") || "unmerged files",
      });

    const parent = yield* at(cwd).read(["rev-parse", "--verify", "HEAD^{commit}"]);
    // The copy keeps the staged files and a sparse checkout's flags.
    const index = path.join(yield* fs.makeTempDirectoryScoped({ prefix: "matter-keep-" }), "index");
    yield* fs.copyFile(
      path.resolve(cwd, yield* at(cwd).read(["rev-parse", "--git-path", "index"])),
      index,
    );
    // Older than every file, so Git compares contents instead of trusting a matching time.
    yield* fs.utimes(index, 1, 1);
    const own = at(cwd, { ...(yield* identity(cwd)), GIT_INDEX_FILE: index });
    const from = input.branch ?? folder;
    const commitTree = (tree: string, onto: string, subject: string) =>
      own.read([
        "commit-tree",
        "--no-gpg-sign",
        "-p",
        onto,
        "-m",
        subject,
        "-m",
        `Kept by Matter when it deleted the worktree ${folder}.`,
        tree,
      ]);
    const base = input.stagedApart
      ? yield* commitTree(yield* own.read(["write-tree"]), parent, `Staged files from ${from}`)
      : parent;
    yield* own.execute(["-c", "add.ignoreErrors=false", "add", "--all", "--sparse"]);
    const commit = yield* commitTree(
      yield* own.read(["write-tree"]),
      base,
      `Uncommitted files from ${from}`,
    );

    const name = `${from.replace(/[^\p{L}\p{N}._/-]+/gu, "-")}-kept`;
    for (let copy = 1; copy <= 100; copy++) {
      const branch = copy === 1 ? name : `${name}-${copy}`;
      const ref = `refs/heads/${branch}`;
      if ((yield* own.execute(["show-ref", "--verify", "--quiet", ref], true)).exitCode === 0)
        continue;
      // The empty old value makes Git refuse a name taken since.
      yield* own.execute(["update-ref", "-m", "matter: kept files", ref, commit, ""]);
      return { branch, commit, parent } satisfies KeptFiles;
    }
    return yield* notKept("no free branch name");
  }, Effect.scoped);

  /**
   * Reads every file on disk again against the saved commit, through an index that has never seen
   * them: anything it doesn't hold, hidden from `git status` or written since, fails.
   */
  const verify = Effect.fn("WorktreeSpace.verifyFiles")(function* (
    worktreePath: string,
    { branch, commit, parent }: KeptFiles,
  ) {
    const index = path.join(yield* fs.makeTempDirectoryScoped({ prefix: "matter-keep-" }), "index");
    const own = at(worktreePath, { GIT_INDEX_FILE: index });
    if ((yield* own.read(["rev-parse", "--verify", `refs/heads/${branch}`])) !== commit)
      return yield* notKept("the branch is not the saved commit");
    if ((yield* own.read(["rev-parse", "--verify", "HEAD^{commit}"])) !== parent)
      return yield* notKept("HEAD moved");
    yield* own.execute(["read-tree", commit]);
    // Fails on any difference. Missing files are the ones a sparse checkout leaves out.
    yield* own.execute(["update-index", "--ignore-missing", "--refresh"]);
    if ((yield* own.read(["ls-files", "--others", "--exclude-standard"])) !== "")
      return yield* notKept("files were added");
  }, Effect.scoped);

  /** Drops the saved branch of a worktree that stays, so a later try starts clean. */
  const forget = (worktreePath: string, { branch, commit }: KeptFiles) =>
    at(worktreePath)
      .execute(["update-ref", "-d", `refs/heads/${branch}`, commit])
      .pipe(withoutHooks, Effect.ignore);

  const orNotKept = Effect.mapError((error: unknown) =>
    isKeepFilesError(error) ? error : notKept(String(error)),
  );
  return {
    save: (input: Parameters<typeof save>[0]) => save(input).pipe(withoutHooks, orNotKept),
    verify: (worktreePath: string, kept: KeptFiles) =>
      verify(worktreePath, kept).pipe(withoutHooks, orNotKept),
    forget,
  };
});
