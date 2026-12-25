import { type MatterUnusedWorktree, ProjectId } from "@t3tools/contracts";
import { mSource } from "gt-i18n";
import { expect, it } from "vite-plus/test";

import {
  worktreeCanBeDeleted,
  worktreeFreesText,
  worktreeGroups,
  worktreeHolds,
  worktreeRemovePath,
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
