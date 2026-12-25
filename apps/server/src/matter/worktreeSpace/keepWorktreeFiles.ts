import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import * as GitVcsDriver from "../../vcs/GitVcsDriver.ts";

/** Hashing a large checkout or a huge untracked file takes far longer than an ordinary command. */
const TIMEOUT_MS = 20 * 60_000;
/** Git's list of every tracked file: a larger one fails, which deletes nothing. */
const INDEX_LIST_MAX_BYTES = 64 * 1024 * 1024;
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
  /** False when an earlier try had saved the same files there already. */
  readonly created: boolean;
}

/**
 * Finds what `git status` leaves out, and saves a worktree's uncommitted files as a commit on a
 * new local branch. Everything goes through an index of its own, so the worktree's branch, index
 * and files are never written.
 */
export const make = Effect.gen(function* () {
  const git = yield* GitVcsDriver.GitVcsDriver;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;

  const at = (cwd: string, env: NodeJS.ProcessEnv = {}) => {
    const execute = (args: ReadonlyArray<string>, allowNonZeroExit = false, stdin?: string) =>
      git.execute({
        operation: "WorktreeSpace.keepFiles",
        cwd,
        args: ["-c", "core.fsmonitor=false", "-c", "core.ignoreStat=false", ...args],
        env,
        ...(stdin === undefined ? {} : { stdin }),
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

  /** A copy of the worktree's index, which keeps its staged files and a sparse checkout's flags. */
  const copyIndex = Effect.fnUntraced(function* (cwd: string) {
    const index = path.join(yield* fs.makeTempDirectoryScoped({ prefix: "matter-keep-" }), "index");
    yield* fs.copyFile(
      path.resolve(cwd, yield* at(cwd).read(["rev-parse", "--git-path", "index"])),
      index,
    );
    // Older than every file, so Git compares contents instead of trusting a matching time.
    yield* fs.utimes(index, 1, 1);
    return index;
  });

  /** Work a deletion would lose that `git status` never lists; null when there is none. */
  const blocker = Effect.fn("WorktreeSpace.blocker")(function* (cwd: string) {
    const gitDir = yield* at(cwd).read(["rev-parse", "--absolute-git-dir"]);
    const inGitDir = (name: string) => fs.exists(path.join(gitDir, name));
    if (
      (yield* inGitDir("rebase-merge/autostash")) ||
      (yield* inGitDir("rebase-apply/autostash")) ||
      (yield* at(cwd).execute(["rev-parse", "--verify", "--quiet", "MERGE_AUTOSTASH"], true))
        .exitCode === 0
    )
      return "autostash" as const;
    if (yield* inGitDir("modules")) return "holds_more" as const;

    const { stdout } = yield* git.execute({
      operation: "WorktreeSpace.trackedFiles",
      cwd,
      args: ["ls-files", "--stage", "-v", "-z"],
      maxOutputBytes: INDEX_LIST_MAX_BYTES,
    });
    const flagged: Array<string> = [];
    for (const entry of stdout.split("\0")) {
      const file = entry.slice(entry.indexOf("\t") + 1);
      // Git looks into a submodule's folder only once it is initialised.
      if (entry.startsWith("160000 ", 2)) {
        const folder = path.join(cwd, file);
        if (!(yield* fs.exists(folder))) continue;
        const names = yield* fs.readDirectory(folder).pipe(Effect.orElseSucceed(() => [file]));
        // Finder leaves one in every folder it shows.
        if (names.some((name) => name !== ".DS_Store")) return "holds_more" as const;
      } else if (/^[a-zS] /.test(entry)) flagged.push(file);
    }
    if (flagged.length === 0) return null;
    // Without the flags, Git compares these files again.
    const own = at(cwd, { GIT_INDEX_FILE: yield* copyIndex(cwd) });
    const files = flagged.map((file) => `${file}\0`).join("");
    for (const flag of ["--no-assume-unchanged", "--no-skip-worktree"])
      yield* own.execute(["update-index", flag, "-z", "--stdin"], false, files);
    yield* own.execute(["update-index", "-q", "--refresh"], true);
    const edited = yield* own.execute(["diff-files", "--name-only", "--diff-filter=d", "-z"]);
    if (edited.stdoutTruncated) return "hidden_edits" as const;
    const hidden = new Set(flagged);
    return edited.stdout.split("\0").some((file) => hidden.has(file))
      ? ("hidden_edits" as const)
      : null;
  }, Effect.scoped);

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
    const own = at(cwd, { ...(yield* identity(cwd)), GIT_INDEX_FILE: yield* copyIndex(cwd) });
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
    const staged = input.stagedApart ? yield* own.read(["write-tree"]) : null;
    yield* own.execute(["-c", "add.ignoreErrors=false", "add", "--all", "--sparse"]);
    const tree = yield* own.read(["write-tree"]);
    /** Whether a branch already holds exactly this, as after a try whose folder would not go. */
    const holdsThis = (ref: string) =>
      own
        .execute(
          staged === null
            ? ["rev-parse", ref, `${ref}^{tree}`, `${ref}~1`]
            : ["rev-parse", ref, `${ref}^{tree}`, `${ref}~1^{tree}`, `${ref}~2`],
          true,
        )
        .pipe(
          Effect.map(({ stdout }) => {
            const [commit, ...rest] = stdout.trim().split("\n");
            const expected = staged === null ? [tree, parent] : [tree, staged, parent];
            return rest.join() === expected.join() ? commit : undefined;
          }),
        );

    const name = `${from.replace(/[^\p{L}\p{N}._/-]+/gu, "-")}-kept`;
    for (let copy = 1; copy <= 100; copy++) {
      const branch = copy === 1 ? name : `${name}-${copy}`;
      const ref = `refs/heads/${branch}`;
      if ((yield* own.execute(["show-ref", "--verify", "--quiet", ref], true)).exitCode === 0) {
        const commit = yield* holdsThis(ref);
        if (commit === undefined) continue;
        return { branch, commit, parent, created: false } satisfies KeptFiles;
      }
      const base =
        staged === null ? parent : yield* commitTree(staged, parent, `Staged files from ${from}`);
      const commit = yield* commitTree(tree, base, `Uncommitted files from ${from}`);
      // The empty old value makes Git refuse a name taken since.
      yield* own.execute(["update-ref", "-m", "matter: kept files", ref, commit, ""]);
      return { branch, commit, parent, created: true } satisfies KeptFiles;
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

  /** Drops the branch just made for a worktree that stays, so a later try starts clean. */
  const forget = (worktreePath: string, { branch, commit, created }: KeptFiles) =>
    created
      ? at(worktreePath)
          .execute(["update-ref", "-d", `refs/heads/${branch}`, commit])
          .pipe(withoutHooks, Effect.ignore)
      : Effect.void;

  const orNotKept = Effect.mapError((error: unknown) =>
    isKeepFilesError(error) ? error : notKept(String(error)),
  );
  return {
    blocker: (cwd: string) => blocker(cwd).pipe(withoutHooks),
    save: (input: Parameters<typeof save>[0]) => save(input).pipe(withoutHooks, orNotKept),
    verify: (worktreePath: string, kept: KeptFiles) =>
      verify(worktreePath, kept).pipe(withoutHooks, orNotKept),
    forget,
  };
});
