import {
  MATTER_WORKTREE_UNUSED_DAYS,
  type MatterUnusedWorktree,
  type MatterWorktreeRemoveErrorCode,
  type MatterWorktreeSpaceResponse,
  type ProjectId,
} from "@t3tools/contracts";
import { formatBytes } from "@t3tools/shared/formatBytes";
import { type M, mSource, msg, part, plural } from "gt-i18n";

/** Unused worktrees are worth a notice from here on, and again after growing by as much. */
const NOTICE_BYTES = 5 * 1024 ** 3;

export const worktreeSpaceBytes = (worktrees: ReadonlyArray<MatterUnusedWorktree>) =>
  worktrees.reduce((total, worktree) => total + (worktree.bytes ?? 0), 0);

/** What deleting these frees: at most their size where checkouts share disk blocks. */
export function worktreeFreesText(
  worktrees: ReadonlyArray<MatterUnusedWorktree>,
  report: Pick<MatterWorktreeSpaceResponse, "sharesBlocks"> | undefined,
  m: M,
) {
  const size = formatBytes(worktreeSpaceBytes(worktrees));
  return report?.sharesBlocks === true ? m(msg`up to ${{ size }}`) : size;
}

/** Whether to say it, given the size the person last dismissed on this device. */
export const worktreeSpaceIsNotable = (bytes: number, dismissedBytes: number | undefined) =>
  bytes >= NOTICE_BYTES + (dismissedBytes ?? 0);

type Worktrees = ReadonlyArray<MatterUnusedWorktree>;

/** The machine refuses to delete work nothing else has, such as commits on no branch. */
export const worktreeCanBeDeleted = ({
  blockedBy,
  branch,
  unpushedCommits,
}: MatterUnusedWorktree) => blockedBy === undefined && (branch !== null || unpushedCommits === 0);

/**
 * The two groups a list shows, each in the list's order: `safe` loses nothing but ignored files.
 * The ones that can't be deleted end the other.
 */
export const worktreeGroups = (worktrees: Worktrees) => {
  const deletable = worktrees.filter(worktreeCanBeDeleted);
  return {
    safe: deletable.filter((worktree) => worktree.uncommittedFiles === 0),
    check: [
      ...deletable.filter((worktree) => worktree.uncommittedFiles > 0),
      ...worktrees.filter((worktree) => !worktreeCanBeDeleted(worktree)),
    ],
  };
};

/** What deleting these loses for good unless it is kept. Branches stay, so their commits do too. */
export const uncommittedFilesIn = (worktrees: Worktrees) =>
  worktrees.reduce((total, worktree) => total + worktree.uncommittedFiles, 0);

/** Up to two file names, each with its folder, which tells a tool's settings from real work. */
function uncommittedNames({ uncommittedFiles, uncommittedPaths = [] }: MatterUnusedWorktree) {
  if (uncommittedPaths.length === 0) return null;
  const names = uncommittedPaths.slice(0, 2).map((path) => /(?:[^/]+\/)?[^/]+\/?$/.exec(path)?.[0]);
  const more = uncommittedFiles - names.length;
  return `${names.join(", ")}${more > 0 ? ` +${more}` : ""}`;
}

const PROBLEMS: Record<MatterWorktreeRemoveErrorCode, string> = {
  not_found: msg("Not deleted: it is no longer where it was."),
  in_use: msg("Not deleted: a chat or terminal uses it again."),
  changed: msg("Not deleted: it holds newer work than was shown here."),
  holds_more: msg(
    "Can't be deleted: it holds a repository, files in a submodule or commits on no branch.",
  ),
  hidden_edits: msg("Can't be deleted: it has edits Git was told to ignore."),
  autostash: msg("Can't be deleted: a paused merge or rebase in it holds stashed edits."),
  unfinished: msg(
    "Not deleted: a merge or rebase in it is unfinished, so its files can't be kept.",
  ),
  not_kept: msg("Not deleted: its uncommitted files couldn't all be kept."),
  failed: msg("Couldn't delete it. Try again."),
};

/** Why a deletion was refused; anything else, a lost connection included, reads as a failure. */
export const worktreeRemoveProblem = (problem: string, m: M) =>
  m(new Map(Object.entries(PROBLEMS)).get(problem) ?? PROBLEMS.failed);

/** What a worktree holds: `lost` goes with the folder, `names` says what that is, `stays` is only worth knowing. */
export function worktreeHolds(worktree: MatterUnusedWorktree, m: M) {
  const { blockedBy, uncommittedFiles, unpushedCommits } = worktree;
  return {
    lost:
      uncommittedFiles === 0
        ? null
        : m(
            msg`${plural(
              { count: uncommittedFiles },
              {
                one: part`${{ count: uncommittedFiles }} uncommitted file`,
                other: part`${{ count: uncommittedFiles }} uncommitted files`,
              },
            )}`,
          ),
    names: uncommittedNames(worktree),
    stays:
      blockedBy !== undefined
        ? worktreeRemoveProblem(blockedBy, m)
        : unpushedCommits === 0
          ? null
          : worktreeCanBeDeleted(worktree)
            ? m(
                msg`${plural(
                  { count: unpushedCommits },
                  {
                    one: part`${{ count: unpushedCommits }} commit stays on the branch`,
                    other: part`${{ count: unpushedCommits }} commits stay on the branch`,
                  },
                )}`,
              )
            : m(
                msg`${plural(
                  { count: unpushedCommits },
                  {
                    one: part`Can't be deleted: ${{ count: unpushedCommits }} commit is on no branch`,
                    other: part`Can't be deleted: ${{ count: unpushedCommits }} commits are on no branch`,
                  },
                )}`,
              ),
  };
}

/** What a deletion takes with it, said before it happens. */
export function worktreeLossText(uncommittedFiles: number, m: M) {
  return uncommittedFiles === 0
    ? m(msg("Files Git ignores, such as .env, are deleted for good. Branches and commits stay."))
    : m(
        msg`${plural(
          { count: uncommittedFiles },
          {
            one: part`${{ count: uncommittedFiles }} uncommitted file is deleted for good, and so are files Git ignores, such as .env. Branches and commits stay.`,
            other: part`${{ count: uncommittedFiles }} uncommitted files are deleted for good, and so are files Git ignores, such as .env. Branches and commits stay.`,
          },
        )}`,
      );
}

/**
 * Where to ask for a deletion. Keeping files has a route of its own, so a machine too old to save
 * them refuses instead of deleting them.
 */
export const worktreeRemovePath = (worktree: MatterUnusedWorktree, keepFiles: boolean) =>
  keepFiles && worktree.uncommittedFiles > 0
    ? "/api/mattr/worktree-space/remove-keeping-files"
    : "/api/mattr/worktree-space/remove";

export interface WorktreeRemoveAnswer {
  /** Why the machine kept it, for `worktreeRemoveProblem`; null once it is deleted. */
  readonly problem: string | null;
  /** The new branch its uncommitted files are on now. */
  readonly keptBranch: string | null;
}

/** Reads the machine's answer; a request that got none has no body. */
export function worktreeRemoveAnswer(ok: boolean, body: unknown): WorktreeRemoveAnswer {
  const { error, keptBranch } = (body ?? {}) as Readonly<Record<string, unknown>>;
  return {
    problem: ok ? null : typeof error === "string" ? error : "failed",
    keptBranch: typeof keptBranch === "string" ? keptBranch : null,
  };
}

/**
 * A new chat that looks through these worktrees and changes nothing. It opens in the project most
 * of them belong to; the message names the folders of every project, which it can read from there.
 * Null when the machine is too old to say which projects they belong to.
 */
export function worktreeReviewChat(
  worktrees: Worktrees,
): { readonly projectId: ProjectId; readonly prompt: string } | null {
  const projects = new Map<string, Array<MatterUnusedWorktree>>();
  for (const worktree of worktrees) {
    const key = worktree.projectId ?? worktree.projectTitle;
    projects.set(key, [...(projects.get(key) ?? []), worktree]);
  }
  const groups = [...projects.values()].sort((left, right) => right.length - left.length);
  const projectId = groups.find(([first]) => first?.projectId !== undefined)?.[0]?.projectId;
  if (projectId === undefined) return null;
  const line = (worktree: MatterUnusedWorktree) => {
    const { path, branch, threadTitle, uncommittedFiles } = worktree;
    const facts = [
      branch === null ? "no branch" : `branch ${branch}`,
      `uncommitted: ${uncommittedFiles}`,
      ...(worktreeCanBeDeleted(worktree) ? [] : [worktreeHolds(worktree, mSource).stays]),
      ...(threadTitle === null ? [] : [`chat: ${threadTitle.replace(/\s+/g, " ")}`]),
    ];
    return `- ${path} (${facts.join(", ")})`;
  };
  const prompt = [
    `No chat has used these worktrees for ${MATTER_WORKTREE_UNUSED_DAYS} days, and each holds uncommitted files or something else that deleting could lose. I want to delete them without losing work.`,
    "Only look. Don't edit, commit, stash, check out, clean up or delete anything, in them or anywhere else.",
    "For each one, find out what the uncommitted files are (git status, git diff, and the new files themselves), what the ones that can't be deleted still hold, and whether that work already landed on the project's main branch or another one. Then tell me which hold something worth keeping and why, and which I can delete.",
    ...groups.map((group) => [`${group[0]!.projectTitle}:`, ...group.map(line)].join("\n")),
  ].join("\n\n");
  return { projectId, prompt };
}
