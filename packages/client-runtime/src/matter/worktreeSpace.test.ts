import { ProjectId } from "@t3tools/contracts/baseSchemas";
import type { MatterUnusedWorktree } from "@t3tools/contracts/matterWorktreeSpace";
import { mSource } from "gt-i18n";
import { expect, it } from "vite-plus/test";

import {
  createWorktreeRemovals,
  worktreeCanBeDeleted,
  worktreeFreesText,
  worktreeGroups,
  worktreeHolds,
  worktreeOutcomeLines,
  worktreeProgressText,
  worktreeRemovalPending,
  worktreeRemovalState,
  worktreeRemoveAnswer,
  worktreeRemovePath,
  worktreeRemoveProblem,
  worktreeReviewChat,
} from "./worktreeSpace.ts";

const worktree = (
  path: string,
  more: Partial<MatterUnusedWorktree> = {},
): MatterUnusedWorktree => ({
  path,
  projectTitle: "App",
  projectId: ProjectId.make("app"),
  branch: path,
  threadId: null,
  threadTitle: null,
  lastUsedAt: "2026-12-01T00:00:00.000Z",
  bytes: 1,
  uncommittedFiles: 0,
  unpushedCommits: 0,
  ...more,
});

it("warns only about what deleting loses", () => {
  const ahead = worktree("ahead", { unpushedCommits: 1199 });
  const edited = worktree("edited", { uncommittedFiles: 1 });
  const loose = worktree("loose", { branch: null, unpushedCommits: 2 });
  expect(worktreeGroups([loose, edited, ahead])).toEqual({
    safe: [ahead],
    check: [edited, loose],
  });
  expect(worktreeHolds(ahead, mSource)).toEqual({
    lost: null,
    names: null,
    stays: "1199 commits stay on the branch",
  });
  expect(worktreeHolds(edited, mSource)).toMatchObject({
    lost: "1 uncommitted file",
    stays: null,
  });
  expect(worktreeHolds(loose, mSource).stays).toBe("Can't be deleted: 2 commits are on no branch");
  expect([ahead, edited, loose].map(worktreeCanBeDeleted)).toEqual([true, true, false]);
  const hidden = worktree("hidden", { blockedBy: "hidden_edits" });
  expect(worktreeGroups([hidden, ahead])).toEqual({ safe: [ahead], check: [hidden] });
  expect(worktreeHolds(hidden, mSource).stays).toMatch(/told to ignore$/);
  const settings = { ...edited, uncommittedPaths: [".claude/settings.json"] };
  const work = { uncommittedFiles: 5, uncommittedPaths: ["a/b/c/d.ts", "notes/"] };
  expect(worktreeHolds(settings, mSource).names).toBe(".claude/settings.json");
  expect(worktreeHolds({ ...edited, ...work }, mSource).names).toBe("c/d.ts, notes/ +3");
  expect(worktreeFreesText([ahead], { sharesBlocks: true }, mSource)).toBe("up to 1 B");
  // An older machine doesn't know this route, so it can never delete files meant to be kept.
  expect(worktreeRemovePath(edited, true)).not.toBe(worktreeRemovePath(edited, false));
});

it("asks about every folder from the project that holds most of them", () => {
  const site = { projectTitle: "Site", projectId: ProjectId.make("site"), uncommittedFiles: 1 };
  const chat = worktreeReviewChat([
    worktree("/w/one", { uncommittedFiles: 2, threadTitle: "Fix\nlogin" }),
    worktree("/w/two", site),
    worktree("/w/three", { ...site, branch: null, uncommittedFiles: 0, unpushedCommits: 2 }),
  ]);
  expect(chat?.projectId).toBe("site");
  expect(chat?.prompt).toContain(
    "Site:\n- /w/two (branch /w/two, uncommitted: 1)\n- /w/three (no branch, uncommitted: 0, Can't be deleted: 2 commits are on no branch)\n\nApp:\n- /w/one (branch /w/one, uncommitted: 2, chat: Fix login)",
  );
  expect(worktreeReviewChat([worktree("/w", { projectId: undefined })])).toBeNull();
});

it("keeps a deletion and its result outside the page, and never starts a second over it", async () => {
  const removals = createWorktreeRemovals({ now: () => 0 });
  const [one, two] = [worktree("one", { uncommittedFiles: 1 }), worktree("two")];
  const answers: Array<(answer: ReturnType<typeof worktreeRemoveAnswer>) => void> = [];
  const send = () =>
    new Promise<ReturnType<typeof worktreeRemoveAnswer>>((resolve) => answers.push(resolve));
  const run = removals.start("mac", [one, two], send);
  await removals.start("mac", [two], send);
  expect(answers).toHaveLength(1);
  expect(worktreeProgressText(removals.read("mac"), mSource)).toBe("Deleting 1 of 2…");
  expect(worktreeRemovalState(removals.read("mac"), undefined, "one").deleting).toBe(true);
  expect(worktreeRemovalState(removals.read("mac"), undefined, "two").held).toBe(true);
  expect(removals.read("other").queue).toEqual([]);

  answers[0]!(worktreeRemoveAnswer(true, { removed: true, keptBranch: "one-kept" }));
  await expect.poll(() => answers).toHaveLength(2);
  answers[1]!(worktreeRemoveAnswer(false, { error: "failed", keptBranch: "two-kept" }));
  await run;
  expect(worktreeRemovalState(removals.read("mac"), undefined, "two")).toMatchObject({
    held: false,
    problem: "failed_kept",
  });
  expect(
    worktreeOutcomeLines(removals.read("mac"), undefined, mSource).map(({ text }) => text),
  ).toEqual(["Deleted 1 worktree (1 B)", "1 worktree wasn't deleted."]);

  // The next deletion adds to the kept branches, and only the person takes them away.
  await removals.start("mac", [two], async () => ({ problem: null, keptBranch: null }));
  expect(removals.read("mac").kept.map(({ branch }) => branch)).toEqual(["one-kept", "two-kept"]);
  removals.dismiss("mac");
  expect(removals.read("mac")).toMatchObject({ kept: [], deleted: [] });
});

it("learns what became of a deletion without an answer from a later list", async () => {
  let now = 0;
  const saved: Array<Readonly<Record<string, ReturnType<typeof removals.read>>>> = [];
  const removals = createWorktreeRemovals({ now: () => now, save: (all) => saved.push(all) });
  const [one, two, three] = [worktree("one"), worktree("two"), worktree("three")];
  const lose = async (path: typeof one) => {
    now += 10;
    await removals.start("mac", [path, three], async () => null);
  };
  const state = (path: string) => worktreeRemovalState(removals.read("mac"), undefined, path);

  // A tunnel's own page is no answer, whatever its status.
  expect(worktreeRemoveAnswer(false, null)).toBeNull();
  expect(worktreeRemoveAnswer(true, null)).toBeNull();
  await lose(one);
  expect(state("one")).toMatchObject({ held: true, problem: "no_answer" });
  expect(state("three")).toMatchObject({ held: false, problem: "not_sent" });

  // A list asked for before the connection went, or while the machine still works on it, says nothing.
  removals.settle("mac", { worktrees: [] }, 5);
  const removing = { path: "one", state: "removing", keptBranch: null } as const;
  removals.settle("mac", { worktrees: [one], removals: [removing] }, 20);
  expect(state("one").problem).toBe("no_answer");
  expect(worktreeRemovalPending(removals.read("mac"), undefined)).toBe(true);
  const done = { ...removing, state: "removed", keptBranch: "one-kept" } as const;
  removals.settle("mac", { worktrees: [three], removals: [done] }, 21);
  expect(removals.read("mac")).toMatchObject({
    deleted: [one],
    kept: [{ branch: "one-kept", projectTitle: "App" }],
    unanswered: [],
  });

  // An older machine only shows whether it is gone, and names no branch.
  await lose(two);
  removals.settle("mac", { worktrees: [two, three] }, 30);
  expect(state("two")).toMatchObject({ held: false, problem: "still_here" });
  removals.settle("mac", { worktrees: [three] }, 40);
  expect(removals.read("mac")).toMatchObject({ deleted: [two], kept: [{ branch: "one-kept" }] });

  // A window that reloads mid-deletion waits for the list like one that lost the answer.
  void removals.start("mac", [two, three], () => new Promise(() => {}));
  const reloaded = createWorktreeRemovals({ now: () => now, saved: saved.at(-1)! });
  expect(reloaded.read("mac")).toMatchObject({
    queue: [],
    kept: [{ branch: "one-kept" }],
    problems: [{ worktree: three, problem: "not_sent" }],
    unanswered: [{ worktree: two, here: false }],
  });
  // Nothing was lost there but the turn, so the words fit a reload and a lost connection alike.
  expect(worktreeRemoveProblem("not_sent", mSource)).toBe(
    "Not deleted: this was interrupted before its turn.",
  );
});

it("counts a worktree another window deleted as deleted, not as a failure", async () => {
  const removals = createWorktreeRemovals({ now: () => 0 });
  const [one, two, three] = [worktree("one"), worktree("two"), worktree("three")];
  const answers = new Map([
    [one, "not_found"],
    [two, "failed"],
    [three, "in_use"],
  ]);
  await removals.start("mac", [one, two, three], async (asked) => ({
    problem: answers.get(asked) ?? null,
    keptBranch: null,
  }));
  const lines = () =>
    worktreeOutcomeLines(removals.read("mac"), undefined, mSource).map(({ text }) => text);
  const removed = { path: "two", state: "removed", keptBranch: "two-kept" } as const;

  // An older machine only stops listing it. Leaving the list is no proof for the others.
  removals.settle("mac", { worktrees: [two] }, 1);
  expect(removals.read("mac").deleted).toEqual([one]);
  expect(lines()).toEqual(["Deleted 1 worktree (1 B)", "2 worktrees weren't deleted."]);
  removals.settle("mac", { worktrees: [], removals: [removed] }, 2);
  expect(lines()).toEqual(["Deleted 2 worktrees (2 B)", "1 worktree wasn't deleted."]);
  expect(removals.read("mac").kept).toEqual([{ branch: "two-kept", projectTitle: "App" }]);
});
