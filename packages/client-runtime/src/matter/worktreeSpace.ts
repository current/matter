import type { ProjectId } from "@t3tools/contracts/baseSchemas";
import {
  MATTER_WORKTREE_UNUSED_DAYS,
  type MatterUnusedWorktree,
  type MatterWorktreeRemoveErrorCode,
  type MatterWorktreeSpaceResponse,
} from "@t3tools/contracts/matterWorktreeSpace";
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

/** What only the client can tell: a request without an answer, or one it never sent. */
const CLIENT_PROBLEMS = {
  failed_kept: msg(
    "Its uncommitted files are saved, but its folder couldn't be deleted. Try again.",
  ),
  no_answer: msg("No answer came. Matter checks what happened once the machine is back."),
  still_here: msg("No answer came, and it is still there. You can try again."),
  not_sent: msg("Not deleted: this was interrupted before its turn."),
};
type ClientProblem = keyof typeof CLIENT_PROBLEMS;

/** Why a worktree is still there; a reason this version doesn't know reads as a failure. */
export const worktreeRemoveProblem = (problem: string, m: M) =>
  m(new Map(Object.entries({ ...PROBLEMS, ...CLIENT_PROBLEMS })).get(problem) ?? PROBLEMS.failed);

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
        ? // One fact among others in a row and in the agent's list, so it ends without a full stop.
          worktreeRemoveProblem(blockedBy, m).replace(/[.。]$/, "")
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

/**
 * Reads the machine's answer. Null when it isn't one: a tunnel answers for a machine that is away
 * with pages of its own, and the deletion may have gone ahead all the same.
 */
export function worktreeRemoveAnswer(ok: boolean, body: unknown): WorktreeRemoveAnswer | null {
  const { error, keptBranch, removed } = (body ?? {}) as Readonly<Record<string, unknown>>;
  if (ok ? removed !== true : typeof error !== "string") return null;
  return {
    problem: ok ? null : String(error),
    keptBranch: typeof keptBranch === "string" ? keptBranch : null,
  };
}

export interface KeptWorktreeBranch {
  readonly branch: string;
  readonly projectTitle: string;
}

/** One machine's deletions as this app knows them. Plain data, so a window can save it. */
export interface WorktreeRemovals {
  /** What is still to go in the running deletion; the first is being deleted now. */
  readonly queue: Worktrees;
  /** How many the running deletion started with. */
  readonly total: number;
  /** What the latest deletion removed. */
  readonly deleted: Worktrees;
  /** Why the others are still there. */
  readonly problems: ReadonlyArray<{
    readonly worktree: MatterUnusedWorktree;
    readonly problem: string;
  }>;
  /** Asked for without an answer, since `lostAt`; `here` once a later list still had it. */
  readonly unanswered: ReadonlyArray<{
    readonly worktree: MatterUnusedWorktree;
    readonly lostAt: number;
    readonly here: boolean;
  }>;
  /** Every branch files were kept on, until the person dismisses them. */
  readonly kept: ReadonlyArray<KeptWorktreeBranch>;
  /** Changes when the machine's list has to be read again. */
  readonly changes: number;
}

const NO_REMOVALS: WorktreeRemovals = {
  queue: [],
  total: 0,
  deleted: [],
  problems: [],
  unanswered: [],
  kept: [],
  changes: 0,
};

const withKept = (
  kept: WorktreeRemovals["kept"],
  branch: string | null | undefined,
  { projectTitle }: MatterUnusedWorktree,
) =>
  !branch || kept.some((entry) => entry.branch === branch && entry.projectTitle === projectTitle)
    ? kept
    : [...kept, { branch, projectTitle }];

const problemOf = (error: string, keptBranch: string | null): string =>
  error === "failed" && keptBranch !== null ? ("failed_kept" satisfies ClientProblem) : error;

const notSent = (worktrees: Worktrees) =>
  worktrees.map((worktree) => ({ worktree, problem: "not_sent" satisfies ClientProblem }));

/** A window that reloaded mid-deletion lost the answer it waited for and sent nothing after it. */
const resumed = (state: WorktreeRemovals, now: number): WorktreeRemovals => {
  const [asked, ...rest] = state.queue;
  if (asked === undefined) return state;
  return {
    ...state,
    queue: [],
    problems: [...state.problems, ...notSent(rest)],
    unanswered: [...state.unanswered, { worktree: asked, lostAt: now, here: false }],
  };
};

/**
 * Deletions per machine, kept outside the screen that starts them: they go on while it is closed,
 * and what came of them is there when it opens again. `now` is the clock the list's reads use.
 */
export function createWorktreeRemovals(options: {
  readonly now: () => number;
  /** What an earlier page of this window saved. */
  readonly saved?: Readonly<Record<string, WorktreeRemovals>>;
  readonly save?: (machines: Readonly<Record<string, WorktreeRemovals>>) => void;
}) {
  let machines: Readonly<Record<string, WorktreeRemovals>> = Object.fromEntries(
    Object.entries(options.saved ?? {}).map(([machine, state]) => [
      machine,
      resumed(state, options.now()),
    ]),
  );
  const listeners = new Set<() => void>();
  const read = (machine: string) => machines[machine] ?? NO_REMOVALS;
  const update = (machine: string, change: Partial<WorktreeRemovals>) => {
    machines = { ...machines, [machine]: { ...read(machine), ...change } };
    options.save?.(machines);
    for (const listener of listeners) listener();
  };

  return {
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    read,
    /** Changes whenever some machine's list has to be read again. */
    changes: () => Object.values(machines).reduce((sum, { changes }) => sum + changes, 0),

    /**
     * Deletes these one after the other; nothing while a deletion runs. `send` answers null when no
     * answer came, which ends the run: the machine may be gone, and the rest was never asked for.
     */
    async start(
      machine: string,
      worktrees: Worktrees,
      send: (worktree: MatterUnusedWorktree) => Promise<WorktreeRemoveAnswer | null>,
    ): Promise<void> {
      const before = read(machine);
      if (before.queue.length > 0 || worktrees.length === 0) return;
      const again = new Set(worktrees.map(({ path }) => path));
      update(machine, {
        queue: worktrees,
        total: worktrees.length,
        deleted: [],
        problems: [],
        unanswered: before.unanswered.filter(({ worktree }) => !again.has(worktree.path)),
      });
      for (const worktree of worktrees) {
        const answer = await send(worktree).catch(() => null);
        const { changes, deleted, kept, problems, queue, unanswered } = read(machine);
        const rest = queue.slice(1);
        if (answer === null) {
          update(machine, {
            queue: [],
            problems: [...problems, ...notSent(rest)],
            unanswered: [...unanswered, { worktree, lostAt: options.now(), here: false }],
            changes: changes + 1,
          });
          return;
        }
        const { keptBranch, problem } = answer;
        update(machine, {
          queue: rest,
          kept: withKept(kept, keptBranch, worktree),
          ...(problem === null
            ? { deleted: [...deleted, worktree] }
            : {
                problems: [...problems, { worktree, problem: problemOf(problem, keptBranch) }],
              }),
          changes: rest.length === 0 ? changes + 1 : changes,
        });
      }
    },

    /**
     * Learns from a list asked for at `readAt` what became of the deletions without an answer, and
     * which of the refused ones another window or device has deleted.
     */
    settle(
      machine: string,
      report: Pick<MatterWorktreeSpaceResponse, "removals" | "worktrees">,
      readAt: number,
    ): void {
      const state = read(machine);
      if (state.unanswered.length === 0 && state.problems.length === 0) return;
      const listed = new Set(report.worktrees.map(({ path }) => path));
      let { changes, deleted, kept } = state;
      const problems = state.problems.filter(({ worktree, problem }) => {
        const said = report.removals?.find(({ path }) => path === worktree.path);
        if (listed.has(worktree.path)) return true;
        // Without a word on it, one no longer found is gone; a chat may use the others again.
        if (said?.state !== "removed" && problem !== "not_found") return true;
        kept = withKept(kept, said?.keptBranch, worktree);
        deleted = [...deleted, worktree];
        return false;
      });
      const unanswered = state.unanswered.flatMap((entry) => {
        const { worktree, lostAt } = entry;
        const said = report.removals?.find(({ path }) => path === worktree.path);
        if (readAt <= lostAt || said?.state === "removing") return [entry];
        if (said === undefined && listed.has(worktree.path))
          return entry.here ? [entry] : [{ ...entry, here: true }];
        kept = withKept(kept, said?.keptBranch, worktree);
        changes += 1;
        if (said?.state === "refused")
          problems.push({
            worktree,
            problem: problemOf(said.error ?? "failed", said.keptBranch),
          });
        else deleted = [...deleted, worktree];
        return [];
      });
      const same = unanswered.every((entry, index) => entry === state.unanswered[index]);
      if (
        same &&
        unanswered.length === state.unanswered.length &&
        problems.length === state.problems.length
      )
        return;
      update(machine, { changes, deleted, kept, problems, unanswered });
    },

    /** Takes away what the last deletions left to read. */
    dismiss: (machine: string) =>
      update(machine, {
        deleted: [],
        kept: [],
        problems: [],
        unanswered: read(machine).unanswered.filter(({ here }) => !here),
      }),
  };
}

/** The list without what this app has deleted since it was read. */
export const worktreesLeft = (worktrees: Worktrees, { deleted }: WorktreeRemovals): Worktrees =>
  deleted.length === 0
    ? worktrees
    : worktrees.filter(({ path }) => !deleted.some((gone) => gone.path === path));

/** Whether a deletion's end is still to be learnt from the machine's list, so it is read again. */
export const worktreeRemovalPending = (
  { unanswered }: WorktreeRemovals,
  report: Pick<MatterWorktreeSpaceResponse, "removals"> | undefined,
) =>
  unanswered.some(({ here }) => !here) ||
  report?.removals?.some(({ state }) => state === "removing") === true;

/** How one worktree stands: `deleting` now, `held` from being picked, or still there with a `problem`. */
export function worktreeRemovalState(
  { problems, queue, unanswered }: WorktreeRemovals,
  report: Pick<MatterWorktreeSpaceResponse, "removals"> | undefined,
  path: string,
) {
  const lost = unanswered.find(({ worktree }) => worktree.path === path);
  // Another device, or this window before it was reloaded, can have asked for it.
  const deleting =
    queue[0]?.path === path ||
    report?.removals?.some((entry) => entry.path === path && entry.state === "removing") === true;
  const queued = queue.some((worktree) => worktree.path === path);
  const problem: string | null =
    lost === undefined
      ? (problems.find(({ worktree }) => worktree.path === path)?.problem ?? null)
      : ((lost.here ? "still_here" : "no_answer") satisfies ClientProblem);
  return {
    deleting,
    queued,
    held: deleting || queued || lost?.here === false,
    problem: deleting || queued ? null : problem,
  };
}

/** What the latest deletion did, a line each. The rows still there say why. */
export function worktreeOutcomeLines(
  { deleted, problems, queue, unanswered }: WorktreeRemovals,
  report: Pick<MatterWorktreeSpaceResponse, "sharesBlocks"> | undefined,
  m: M,
): ReadonlyArray<{ readonly text: string; readonly trouble: boolean }> {
  if (queue.length > 0) return [];
  const left = problems.length + unanswered.filter(({ here }) => here).length;
  const size = worktreeFreesText(deleted, report, m);
  return [
    ...(deleted.length === 0
      ? []
      : [
          {
            trouble: false,
            text: m(
              msg`${plural(
                { count: deleted.length },
                {
                  one: part`Deleted ${{ count: deleted.length }} worktree (${{ size }})`,
                  other: part`Deleted ${{ count: deleted.length }} worktrees (${{ size }})`,
                },
              )}`,
            ),
          },
        ]),
    ...(left === 0
      ? []
      : [
          {
            trouble: true,
            text: m(
              msg`${plural(
                { count: left },
                {
                  one: part`${{ count: left }} worktree wasn't deleted.`,
                  other: part`${{ count: left }} worktrees weren't deleted.`,
                },
              )}`,
            ),
          },
        ]),
    ...(unanswered.some(({ here }) => !here)
      ? [{ trouble: true, text: m(CLIENT_PROBLEMS.no_answer) }]
      : []),
  ];
}

/** "Deleting 2 of 5…", or null while nothing is being deleted. */
export function worktreeProgressText({ queue, total }: WorktreeRemovals, m: M) {
  if (queue.length === 0) return null;
  const current = total - queue.length + 1;
  return total === 1 ? m(msg("Deleting…")) : m(msg`Deleting ${{ current }} of ${{ total }}…`);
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
