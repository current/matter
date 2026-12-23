import * as Effect from "effect/Effect";

export interface GitResult {
  readonly exitCode: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

export interface ClaudeCloudLaunchBranch {
  /** Where the cloud session starts: the commit GitHub has the branch at. */
  readonly commit: string;
  /** Commits of this checkout the cloud session starts without. */
  readonly leftOut: number;
  /** Whether this put a branch on GitHub that holds only commits GitHub already had. */
  readonly created: boolean;
}

export type ClaudeCloudBranchProblem = {
  readonly code: "not_eligible" | "cli_failed";
  readonly message: string;
};

/**
 * Makes sure GitHub has the branch a cloud session clones. A branch GitHub has never seen is
 * created from commits that are already there, which publishes nothing. Commits of its own go up
 * only when the user allows it; otherwise the session starts without them and the count says so.
 */
export const prepareClaudeCloudBranch = Effect.fn("ClaudeCloud.prepareBranch")(function* <
  E,
  R,
>(input: {
  readonly branch: string;
  readonly mayPush: boolean;
  readonly git: (args: ReadonlyArray<string>) => Effect.Effect<GitResult, E, R>;
}): Effect.fn.Return<ClaudeCloudLaunchBranch, E | ClaudeCloudBranchProblem, R> {
  const { branch, git, mayPush } = input;
  const ref = `refs/heads/${branch}`;
  const out = (args: ReadonlyArray<string>) =>
    git(args).pipe(
      Effect.map((result) => (result.exitCode === 0 ? result.stdout.trim() : null)),
      Effect.map((text) => (text === "" ? null : text)),
    );
  const count = (range: ReadonlyArray<string>) =>
    out(["rev-list", "--count", ...range]).pipe(Effect.map((text) => Number(text ?? 0) || 0));

  const listed = yield* git(["ls-remote", "--heads", "origin", ref]);
  if (listed.exitCode !== 0) {
    return yield* Effect.fail<ClaudeCloudBranchProblem>({
      code: "cli_failed",
      message: `Couldn't read the branches on GitHub: ${listed.stderr.trim().slice(-300)}`,
    });
  }
  const remote = listed.stdout.trim().split(/\s/u)[0] || null;
  // A commit this checkout has never fetched can't be compared; GitHub's copy is newer then.
  const known =
    remote === null ? null : yield* out(["rev-parse", "--verify", "-q", `${remote}^{commit}`]);
  if (remote !== null && known === null) {
    yield* git(["fetch", "--quiet", "origin", ref]);
    return { commit: remote, leftOut: 0, created: false };
  }
  const published = ["--not", "--remotes=origin", ...(known === null ? [] : [known])];

  const head = (yield* out(["rev-parse", "HEAD"])) ?? "HEAD";
  const push = (commit: string) =>
    git(["push", "origin", `${commit}:${ref}`]).pipe(
      Effect.flatMap((result) =>
        result.exitCode === 0
          ? Effect.void
          : Effect.fail<ClaudeCloudBranchProblem>({
              code: "cli_failed",
              message: `git push failed: ${(result.stderr || result.stdout).trim().slice(-300)}`,
            }),
      ),
    );

  if (known !== null) {
    const ahead = yield* count([`${known}..HEAD`]);
    if (ahead === 0) return { commit: known, leftOut: 0, created: false };
    if (!mayPush) return { commit: known, leftOut: ahead, created: false };
    yield* push(head);
    return { commit: head, leftOut: 0, created: false };
  }

  const own = yield* out(["rev-list", "--first-parent", "HEAD", ...published]);
  if (own === null || mayPush) {
    yield* push(head);
    return { commit: head, leftOut: 0, created: own === null };
  }
  const base = yield* out(["rev-parse", "--verify", "-q", `${own.split("\n").at(-1)}^`]);
  if (base === null) {
    return yield* Effect.fail<ClaudeCloudBranchProblem>({
      code: "not_eligible",
      message: `Nothing on branch ${branch} is on GitHub yet. Push it first.`,
    });
  }
  yield* push(base);
  return { commit: base, leftOut: yield* count(["HEAD", ...published]), created: true };
});

/**
 * Takes a branch Matter created for a launch off GitHub again, or puts it back. It goes only while
 * it still holds the commit it was created at, and while the session has no branch of its own
 * there, since a pull request from that one may name this one as its base.
 */
export const setClaudeCloudLaunchBranch = Effect.fn("ClaudeCloud.setLaunchBranch")(function* <
  E,
  R,
>(input: {
  readonly branch: string;
  readonly commit: string;
  readonly sessionBranches: ReadonlyArray<string>;
  readonly wanted: boolean;
  readonly git: (args: ReadonlyArray<string>) => Effect.Effect<GitResult, E, R>;
}): Effect.fn.Return<void, E, R> {
  const { branch, commit, git, sessionBranches, wanted } = input;
  const ref = `refs/heads/${branch}`;
  if (wanted) {
    // An empty lease means "only if it is missing".
    yield* git(["push", `--force-with-lease=${ref}:`, "origin", `${commit}:${ref}`]);
    return;
  }
  if (sessionBranches.length > 0) {
    const listed = yield* git([
      "ls-remote",
      "--heads",
      "origin",
      ...sessionBranches.map((name) => `refs/heads/${name}`),
    ]);
    if (listed.exitCode !== 0 || listed.stdout.trim() !== "") return;
  }
  yield* git(["push", `--force-with-lease=${ref}:${commit}`, "origin", `:${ref}`]);
});

/** What the cloud session starts without, in one line, or null when it has everything. */
export const claudeCloudLeftOutNote = (input: {
  readonly branch: string;
  readonly leftOut: number;
  readonly dirty: boolean;
}): string | null => {
  const missing = missingWork(input);
  return missing === null
    ? null
    : `Started without ${missing}. Claude Cloud cloned ${input.branch} from GitHub.`;
};

const missingWork = (input: { readonly leftOut: number; readonly dirty: boolean }) =>
  [
    ...(input.leftOut === 0
      ? []
      : [`${input.leftOut} local commit${input.leftOut === 1 ? "" : "s"}`]),
    ...(input.dirty ? ["uncommitted changes"] : []),
  ].join(" and ") || null;

/** The same for a later message, when the thread's worktree holds work GitHub doesn't have. */
export const claudeCloudUnsharedNote = (input: {
  readonly leftOut: number;
  readonly dirty: boolean;
}): string | null => {
  const missing = missingWork(input);
  return missing === null
    ? null
    : `Claude Cloud can't see this worktree's ${missing}. Commit and push, and it gets them with your next message.`;
};
