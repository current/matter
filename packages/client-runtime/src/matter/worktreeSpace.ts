import type { MatterUnusedWorktree, MatterWorktreeRemoveErrorCode } from "@t3tools/contracts";

/** Unused worktrees are worth a notice from here on, and again after growing by as much. */
const NOTICE_BYTES = 5 * 1024 ** 3;

export const worktreeSpaceBytes = (worktrees: ReadonlyArray<MatterUnusedWorktree>) =>
  worktrees.reduce((total, worktree) => total + (worktree.bytes ?? 0), 0);

/** Whether to say it, given the size the person last dismissed on this device. */
export const worktreeSpaceIsNotable = (bytes: number, dismissedBytes: number | undefined) =>
  bytes >= NOTICE_BYTES + (dismissedBytes ?? 0);

/** What deleting these loses for good. Branches stay, so their commits do too. */
export const uncommittedFilesIn = (worktrees: ReadonlyArray<MatterUnusedWorktree>) =>
  worktrees.reduce((total, worktree) => total + worktree.uncommittedFiles, 0);

/** Why a deletion was refused; anything else, a lost connection included, reads as a failure. */
export function worktreeRemoveProblem(
  code: string | null | undefined,
): MatterWorktreeRemoveErrorCode {
  switch (code) {
    case "not_found":
    case "in_use":
    case "changed":
    case "holds_more":
      return code;
    default:
      return "failed";
  }
}
