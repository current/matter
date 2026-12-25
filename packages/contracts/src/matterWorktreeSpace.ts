import * as Schema from "effect/Schema";

import { ProjectId, ThreadId } from "./baseSchemas.ts";

/**
 * How much space unused worktrees take on one machine, for the person to review. Nothing here is
 * removed by itself, and no list Matter shows comes with a worktree already picked.
 */

/** A worktree counts as unused once every chat in it has been quiet for this long. */
export const MATTER_WORKTREE_UNUSED_DAYS = 7;

export const MatterWorktreeRemoveErrorCode = Schema.Literals([
  /** Not one of the unused worktrees this machine listed, or already gone. */
  "not_found",
  /** A chat, terminal or agent uses it again. */
  "in_use",
  /** It holds more work than the person was shown. */
  "changed",
  /** It has commits on no branch, a repository inside it or files in a submodule's folder. */
  "holds_more",
  /** Git was told not to look at a file (assume-unchanged, skip-worktree), and it was edited. */
  "hidden_edits",
  /** A paused merge or rebase put uncommitted edits aside, and only this worktree has them. */
  "autostash",
  /** Its files were to be kept, and a merge, rebase or the like in it is unfinished. */
  "unfinished",
  /** Its files were to be kept and could not all be saved. */
  "not_kept",
  "failed",
]);
export type MatterWorktreeRemoveErrorCode = typeof MatterWorktreeRemoveErrorCode.Type;

export const MatterUnusedWorktree = Schema.Struct({
  path: Schema.String,
  projectTitle: Schema.String,
  /** The project whose checkout it belongs to; absent from machines too old to say. */
  projectId: Schema.optional(ProjectId),
  /** Null while its HEAD is on no branch. */
  branch: Schema.NullOr(Schema.String),
  /** The chat that worked in it last; null when that chat was deleted. */
  threadId: Schema.NullOr(ThreadId),
  threadTitle: Schema.NullOr(Schema.String),
  lastUsedAt: Schema.String,
  /** What deleting it frees; null when it could not be measured. */
  bytes: Schema.NullOr(Schema.Number),
  uncommittedFiles: Schema.Number,
  /** The first few of them, relative to the folder; absent until this version has measured. */
  uncommittedPaths: Schema.optional(Schema.Array(Schema.String)),
  /**
   * Commits on no remote and not in the project's checkout. They stay on their branch. Without a
   * branch these are the commits no branch has, and a worktree with any can't be deleted.
   */
  unpushedCommits: Schema.Number,
  /** Work in it that Git doesn't list, which keeps it from being deleted. */
  blockedBy: Schema.optional(MatterWorktreeRemoveErrorCode),
});
export type MatterUnusedWorktree = typeof MatterUnusedWorktree.Type;

/** What came of a request to delete a worktree, for a client that never got the answer. */
export const MatterWorktreeRemoval = Schema.Struct({
  path: Schema.String,
  state: Schema.Literals(["removing", "removed", "refused"]),
  error: Schema.optional(MatterWorktreeRemoveErrorCode),
  /** The new local branch its uncommitted files were saved on. */
  keptBranch: Schema.NullOr(Schema.String),
});
export type MatterWorktreeRemoval = typeof MatterWorktreeRemoval.Type;

export const MatterWorktreeSpaceResponse = Schema.Struct({
  /** Null until this machine measured for the first time. */
  measuredAt: Schema.NullOr(Schema.String),
  worktrees: Schema.Array(MatterUnusedWorktree),
  /** Whether it can save uncommitted files on a branch before deleting; absent when too old to. */
  keepsFiles: Schema.optional(Schema.Boolean),
  /** Checkouts here can share disk blocks (APFS clones), so deleting may free less than `bytes`. */
  sharesBlocks: Schema.optional(Schema.Boolean),
  /** The latest requests to delete one since this server started; absent when too old to say. */
  removals: Schema.optional(Schema.Array(MatterWorktreeRemoval)),
});
export type MatterWorktreeSpaceResponse = typeof MatterWorktreeSpaceResponse.Type;

/** What the person saw when they chose it: more work found in it now stops the deletion. */
export const MatterWorktreeRemoveRequest = Schema.Struct({
  path: Schema.String,
  uncommittedFiles: Schema.Number,
  unpushedCommits: Schema.Number,
});
export type MatterWorktreeRemoveRequest = typeof MatterWorktreeRemoveRequest.Type;

export const MatterWorktreeRemoveResponse = Schema.Struct({
  removed: Schema.Literal(true),
  /** The new local branch its uncommitted files were saved on. */
  keptBranch: Schema.NullOr(Schema.String),
});
export type MatterWorktreeRemoveResponse = typeof MatterWorktreeRemoveResponse.Type;
