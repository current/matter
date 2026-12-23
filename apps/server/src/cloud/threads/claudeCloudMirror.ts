import * as Effect from "effect/Effect";

import type { GitResult } from "./claudeCloudLaunchBranch.ts";

/**
 * Checkpoints leave out commits a pull brought in, unless a reflog shows them being made. What a
 * session pushes is its thread's own work, so its commits reach the worktree under this name.
 */
export const CLAUDE_CLOUD_GIT_ENV = { GIT_REFLOG_ACTION: "claude cloud commit" };
/** Newest commits of one sync that get their own reflog entry. */
const MAX_OWN_COMMITS = 100;

/**
 * A Claude Cloud thread's own worktree on this machine. It follows the branch the session pushes,
 * so diffs, files, pull requests and commits work as in any other thread. Commits made here and
 * edits the session's own changes would overwrite are never touched.
 */
export interface ClaudeCloudMirror<E, R> {
  /** Runs git in the worktree, with `CLAUDE_CLOUD_GIT_ENV`. */
  readonly git: (args: ReadonlyArray<string>) => Effect.Effect<GitResult, E, R>;
  /** The commit Matter last put the worktree on. */
  readonly synced: string;
  /** The placeholder branch Matter made the worktree with, before the session had one. */
  readonly placeholder: string | null;
}

const reader =
  <E, R>(git: ClaudeCloudMirror<E, R>["git"]) =>
  (args: ReadonlyArray<string>) =>
    git(args).pipe(
      Effect.map((result) => (result.exitCode === 0 ? result.stdout.trim() : null)),
      Effect.map((text) => (text === "" ? null : text)),
    );

/** Whether the worktree still holds exactly `commit`, with nothing of the user's on top. */
export const isPristine = Effect.fn("ClaudeCloud.isPristine")(function* <E, R>(
  git: ClaudeCloudMirror<E, R>["git"],
  commit: string,
): Effect.fn.Return<boolean, E, R> {
  if ((yield* reader(git)(["rev-parse", "HEAD"])) !== commit) return false;
  const status = yield* git(["status", "--porcelain"]);
  return status.exitCode === 0 && status.stdout.trim() === "";
});

/** Names the worktree's branch after the session's as soon as the session has one. */
export const adoptClaudeCloudBranch = Effect.fn("ClaudeCloud.adoptBranch")(function* <E, R>(
  mirror: ClaudeCloudMirror<E, R>,
  branch: string,
): Effect.fn.Return<void, E, R> {
  const { git, placeholder, synced } = mirror;
  const current = yield* reader(git)(["symbolic-ref", "--short", "-q", "HEAD"]);
  if (current === branch) return;
  if (placeholder !== null && current === placeholder) {
    yield* git(["branch", "-m", placeholder, branch]);
  } else if (yield* isPristine(git, synced)) {
    yield* git(["switch", "--quiet", "--no-track", "-c", branch]);
  }
});

/**
 * Brings the worktree to what the session pushed and answers with the commit it is on now, or
 * null when it stayed where it was.
 */
export const syncClaudeCloudMirror = Effect.fn("ClaudeCloud.syncMirror")(function* <E, R>(
  mirror: ClaudeCloudMirror<E, R>,
  branch: string,
): Effect.fn.Return<string | null, E, R> {
  const { git, synced } = mirror;
  const out = reader(git);
  const upstream = `refs/remotes/origin/${branch}`;
  const fetched = yield* git([
    "fetch",
    "--quiet",
    "--no-tags",
    "origin",
    `+refs/heads/${branch}:${upstream}`,
  ]);
  // Nothing pushed yet, or GitHub can't be reached.
  if (fetched.exitCode !== 0) return null;
  const pushed = yield* out(["rev-parse", "--verify", "-q", `${upstream}^{commit}`]);
  if (pushed === null) return null;

  yield* adoptClaudeCloudBranch(mirror, branch);
  if ((yield* out(["symbolic-ref", "--short", "-q", "HEAD"])) !== branch) return null;
  yield* git(["branch", "--quiet", `--set-upstream-to=origin/${branch}`, branch]);

  const head = yield* out(["rev-parse", "HEAD"]);
  if (head === pushed) return pushed;
  const behind =
    head === synced || (yield* git(["merge-base", "--is-ancestor", "HEAD", pushed])).exitCode === 0;
  if (!behind) return null;
  const own = yield* out([
    "rev-list",
    "--reverse",
    "--topo-order",
    `--max-count=${MAX_OWN_COMMITS}`,
    pushed,
    "--not",
    "HEAD",
    `--exclude=origin/${branch}`,
    "--remotes",
  ]);
  // `--keep` gives up rather than overwrite a file edited since the check.
  for (const commit of own?.split("\n") ?? []) {
    if (commit !== pushed) yield* git(["reset", "--quiet", "--keep", commit]);
  }
  const moved = yield* git(["reset", "--quiet", "--keep", pushed]);
  return moved.exitCode === 0 ? pushed : null;
});

export interface ClaudeCloudShared {
  /** The commit GitHub and the worktree now share and the session hasn't pulled, or null. */
  readonly pull: string | null;
  /** Commits of the worktree that GitHub doesn't have. */
  readonly kept: number;
  readonly dirty: boolean;
}

/**
 * Before a message goes out: commits made in the worktree since the session last pushed go up to
 * its branch when the user allows pushing, so the session can pull them.
 */
export const shareClaudeCloudMirror = Effect.fn("ClaudeCloud.shareMirror")(function* <E, R>(
  mirror: ClaudeCloudMirror<E, R>,
  branch: string,
  mayPush: boolean,
): Effect.fn.Return<ClaudeCloudShared, E, R> {
  const { git, synced } = mirror;
  const out = reader(git);
  const dirty = (yield* out(["status", "--porcelain"])) !== null;
  const nothing = { pull: null, kept: 0, dirty };
  const head = yield* out(["rev-parse", "HEAD"]);
  if (head === null || head === synced) return nothing;
  if ((yield* out(["symbolic-ref", "--short", "-q", "HEAD"])) !== branch) return nothing;
  const upstream = `refs/remotes/origin/${branch}`;
  yield* git(["fetch", "--quiet", "--no-tags", "origin", `+refs/heads/${branch}:${upstream}`]);
  const kept =
    Number(yield* out(["rev-list", "--count", "HEAD", "--not", "--remotes=origin"])) || 0;
  if ((yield* out(["rev-parse", "--verify", "-q", `${upstream}^{commit}`])) === head) {
    return { pull: head, kept: 0, dirty };
  }
  if (kept === 0) return nothing;
  // A plain push: GitHub refuses it when the session has pushed something else meanwhile.
  if (mayPush && (yield* git(["push", "origin", `${head}:refs/heads/${branch}`])).exitCode === 0) {
    return { pull: head, kept: 0, dirty };
  }
  return { pull: null, kept, dirty };
});
