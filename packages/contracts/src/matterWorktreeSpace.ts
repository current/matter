import * as Schema from "effect/Schema";

import { ThreadId } from "./baseSchemas.ts";

/**
 * How much space unused worktrees take on one machine, for the person to review. Nothing here is
 * removed by itself, and no list Matter shows comes with a worktree already picked.
 */

/** A worktree counts as unused once every chat in it has been quiet for this long. */
export const MATTER_WORKTREE_UNUSED_DAYS = 7;

export const MatterUnusedWorktree = Schema.Struct({
  path: Schema.String,
  projectTitle: Schema.String,
  /** Null while its HEAD is on no branch. */
  branch: Schema.NullOr(Schema.String),
  /** The chat that worked in it last; null when that chat was deleted. */
  threadId: Schema.NullOr(ThreadId),
  threadTitle: Schema.NullOr(Schema.String),
  lastUsedAt: Schema.String,
  /** What deleting it frees; null when it could not be measured. */
  bytes: Schema.NullOr(Schema.Number),
  uncommittedFiles: Schema.Number,
  /** Commits on no remote and not in the project's checkout. */
  unpushedCommits: Schema.Number,
});
export type MatterUnusedWorktree = typeof MatterUnusedWorktree.Type;

export const MatterWorktreeSpaceResponse = Schema.Struct({
  /** Null until this machine measured for the first time. */
  measuredAt: Schema.NullOr(Schema.String),
  worktrees: Schema.Array(MatterUnusedWorktree),
});
export type MatterWorktreeSpaceResponse = typeof MatterWorktreeSpaceResponse.Type;

/** What the person saw when they chose it: more work found in it now stops the deletion. */
export const MatterWorktreeRemoveRequest = Schema.Struct({
  path: Schema.String,
  uncommittedFiles: Schema.Number,
  unpushedCommits: Schema.Number,
});
export type MatterWorktreeRemoveRequest = typeof MatterWorktreeRemoveRequest.Type;

export const MatterWorktreeRemoveErrorCode = Schema.Literals([
  /** Not one of the unused worktrees this machine listed, or already gone. */
  "not_found",
  /** A chat, terminal or agent uses it again. */
  "in_use",
  /** It holds more work than the person was shown. */
  "changed",
  /** It has commits on no branch, a repository inside it or submodules, which would be lost. */
  "holds_more",
  "failed",
]);
export type MatterWorktreeRemoveErrorCode = typeof MatterWorktreeRemoveErrorCode.Type;
