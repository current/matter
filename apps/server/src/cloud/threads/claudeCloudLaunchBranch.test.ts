// oxlint-disable effecttsgo/node-builtin-import -- the rule is checked with real git on a throwaway remote.
import { assert, it } from "@effect/vitest";
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as Effect from "effect/Effect";

import {
  claudeCloudLeftOutNote,
  prepareClaudeCloudBranch,
  removeClaudeCloudLaunchBranch,
} from "./claudeCloudLaunchBranch.ts";

const repository = Effect.acquireRelease(
  Effect.sync(() => {
    const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "cloud-branch-"));
    const cwd = NodePath.join(root, "work");
    const run = (args: ReadonlyArray<string>, at = cwd) =>
      NodeChildProcess.spawnSync(
        "git",
        ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args],
        { cwd: at, encoding: "utf8" },
      );
    run(["init", "-q", "--bare", "origin.git"], root);
    run(["init", "-q", "-b", "main", "work"], root);
    run(["remote", "add", "origin", "../origin.git"]);
    return {
      root,
      commit: (text: string) => run(["commit", "-q", "--allow-empty", "-m", text]),
      run,
      remoteSubject: (branch: string) =>
        run(["--git-dir", "../origin.git", "log", "-1", "--format=%s", branch]).stdout.trim(),
      removeBranch: (branch: string, at: string) =>
        removeClaudeCloudLaunchBranch({
          branch,
          commit: run(["rev-parse", at]).stdout.trim(),
          git: (args) =>
            Effect.sync(() => {
              const { status, stdout, stderr } = run(args);
              return { exitCode: status, stdout, stderr };
            }),
        }),
      prepare: (branch: string, mayPush: boolean) =>
        prepareClaudeCloudBranch({
          branch,
          mayPush,
          git: (args) =>
            Effect.sync(() => {
              const { status, stdout, stderr } = run(args);
              return { exitCode: status, stdout, stderr };
            }),
        }).pipe(
          Effect.map(({ commit, ...result }) => ({
            ...result,
            from: run(["log", "-1", "--format=%s", commit]).stdout.trim(),
          })),
        ),
    };
  }),
  ({ root }) => Effect.sync(() => NodeFS.rmSync(root, { recursive: true, force: true })),
);

it.effect("a new worktree branch launches, and its own commits stay here unless allowed up", () =>
  Effect.gen(function* () {
    const git = yield* repository;
    git.commit("base");
    const nothing = yield* Effect.flip(git.prepare("main", false));
    assert.strictEqual("code" in nothing && nothing.code, "not_eligible");
    git.run(["push", "-q", "origin", "main"]);

    git.run(["checkout", "-q", "-b", "feature"]);
    assert.deepStrictEqual(yield* git.prepare("feature", false), {
      from: "base",
      leftOut: 0,
      created: true,
    });
    assert.strictEqual(git.remoteSubject("feature"), "base");

    git.commit("mine");
    assert.deepStrictEqual(yield* git.prepare("feature", false), {
      from: "base",
      leftOut: 1,
      created: false,
    });
    assert.strictEqual(git.remoteSubject("feature"), "base");

    git.run(["checkout", "-q", "-b", "second"]);
    assert.deepStrictEqual(yield* git.prepare("second", false), {
      from: "base",
      leftOut: 1,
      created: true,
    });
    assert.strictEqual(git.remoteSubject("second"), "base");
    assert.deepStrictEqual(yield* git.prepare("second", true), {
      from: "mine",
      leftOut: 0,
      created: false,
    });
    assert.strictEqual(git.remoteSubject("second"), "mine");
  }).pipe(Effect.scoped),
);

it.effect("a branch created for a launch is removed only while it is as Matter pushed it", () =>
  Effect.gen(function* () {
    const git = yield* repository;
    git.commit("base");
    git.run(["push", "-q", "origin", "main"]);
    git.run(["checkout", "-q", "-b", "feature"]);
    yield* git.prepare("feature", false);
    assert.isTrue(yield* git.removeBranch("feature", "main"));
    assert.strictEqual(git.remoteSubject("feature"), "");
    assert.isTrue(yield* git.removeBranch("feature", "main"));

    yield* git.prepare("feature", false);
    git.commit("mine");
    git.run(["push", "-q", "origin", "feature"]);
    assert.isTrue(yield* git.removeBranch("feature", "main"));
    assert.strictEqual(git.remoteSubject("feature"), "mine");
    git.run(["remote", "set-url", "origin", "/nowhere"]);
    assert.isFalse(yield* git.removeBranch("feature", "main"));
  }).pipe(Effect.scoped),
);

it("says what the session starts without", () => {
  assert.isNull(claudeCloudLeftOutNote({ branch: "feature", leftOut: 0, dirty: false }));
  assert.strictEqual(
    claudeCloudLeftOutNote({ branch: "feature", leftOut: 1, dirty: true }),
    "Started without 1 local commit and uncommitted changes. Claude Cloud cloned feature from GitHub.",
  );
});
