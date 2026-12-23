// oxlint-disable effecttsgo/node-builtin-import -- the rule is checked with real git on a throwaway remote.
import { assert, it } from "@effect/vitest";
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as Effect from "effect/Effect";

import {
  adoptClaudeCloudBranch,
  CLAUDE_CLOUD_GIT_ENV,
  shareClaudeCloudMirror,
  syncClaudeCloudMirror,
} from "./claudeCloudMirror.ts";

const BRANCH = "claude/work";

const setup = Effect.acquireRelease(
  Effect.sync(() => {
    const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "cloud-mirror-"));
    const run = (at: string, ...args: ReadonlyArray<string>) =>
      NodeChildProcess.spawnSync(
        "git",
        ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args],
        {
          cwd: NodePath.join(root, at),
          encoding: "utf8",
          env: { ...process.env, ...(at === "mirror" ? CLAUDE_CLOUD_GIT_ENV : {}) },
        },
      );
    const write = (at: string, file: string, text: string) =>
      NodeFS.writeFileSync(NodePath.join(root, at, file), text);
    const commit = (at: string, file: string, text: string) => {
      write(at, file, text);
      run(at, "add", "-A");
      run(at, "commit", "-q", "-m", text);
    };
    run(".", "init", "-q", "--bare", "-b", "main", "origin.git");
    run(".", "clone", "-q", "origin.git", "cloud");
    commit("cloud", "a.txt", "base");
    run("cloud", "push", "-q", "origin", "HEAD:main");
    run(".", "clone", "-q", "-b", "main", "origin.git", "home");
    run("home", "worktree", "add", "-q", "-b", "claude-cloud/x", "../mirror", "main");
    run("cloud", "switch", "-q", "-c", BRANCH);
    const at = (dir: string, ...args: ReadonlyArray<string>) => run(dir, ...args).stdout.trim();
    let synced = at("mirror", "rev-parse", "HEAD");
    const mirror = () => ({
      synced,
      placeholder: "claude-cloud/x",
      git: (args: ReadonlyArray<string>) =>
        Effect.sync(() => {
          const { status, stdout, stderr } = run("mirror", ...args);
          return { exitCode: status, stdout, stderr };
        }),
    });
    return {
      root,
      write,
      push: (...texts: ReadonlyArray<string>) => {
        for (const text of texts) commit("cloud", "a.txt", text);
        run("cloud", "push", "-q", "--force", "origin", BRANCH);
      },
      rewrite: () => run("cloud", "reset", "-q", "--hard", "HEAD~1"),
      commitHere: () => commit("mirror", "mine.txt", "mine"),
      adopt: Effect.suspend(() => adoptClaudeCloudBranch(mirror(), BRANCH)),
      sync: Effect.suspend(() => syncClaudeCloudMirror(mirror(), BRANCH)).pipe(
        Effect.tap((commit) => Effect.sync(() => (synced = commit ?? synced))),
      ),
      share: (mayPush: boolean) =>
        Effect.suspend(() => shareClaudeCloudMirror(mirror(), BRANCH, mayPush)),
      pushHere: () => run("mirror", "push", "-q", "origin", `HEAD:${BRANCH}`),
      head: () => at("mirror", "rev-parse", "HEAD"),
      pushed: () => at("origin.git", "rev-parse", BRANCH),
      branch: () => at("mirror", "rev-parse", "--abbrev-ref", "HEAD"),
      subject: () => at("mirror", "log", "-1", "--format=%s"),
      status: () => at("mirror", "status", "-sb"),
      moves: () => at("mirror", "log", "-g", "--format=%s|%gs", "HEAD").split("\n"),
      homeBranch: () => at("home", "rev-parse", "--abbrev-ref", "HEAD"),
    };
  }),
  ({ root }) => Effect.sync(() => NodeFS.rmSync(root, { recursive: true, force: true })),
);

it.effect("the worktree follows what the session pushes, a rewritten branch included", () =>
  Effect.gen(function* () {
    const git = yield* setup;
    yield* git.adopt;
    assert.strictEqual(git.branch(), BRANCH);
    assert.isNull(yield* git.sync);
    assert.strictEqual(git.subject(), "base");

    git.push("zero", "one");
    assert.isNotNull(yield* git.sync);
    assert.strictEqual(git.subject(), "one");
    // Checkpoints count a commit as the turn's own when a reflog names it as made here.
    assert.deepStrictEqual(git.moves().slice(0, 2), [
      "one|claude cloud commit: updating HEAD",
      "zero|claude cloud commit: updating HEAD",
    ]);
    assert.strictEqual(git.status(), `## ${BRANCH}...origin/${BRANCH}`);

    git.rewrite();
    git.push("again");
    yield* git.sync;
    assert.strictEqual(git.subject(), "again");
    assert.strictEqual(git.homeBranch(), "main");
  }).pipe(Effect.scoped),
);

it.effect("the user's own edits and commits in the worktree stay", () =>
  Effect.gen(function* () {
    const git = yield* setup;
    git.push("one");
    yield* git.sync;
    git.write("mirror", "a.txt", "edited");
    git.push("two");
    assert.isNull(yield* git.sync);
    assert.strictEqual(git.subject(), "one");
    git.commitHere();
    assert.isNull(yield* git.sync);
    assert.strictEqual(git.subject(), "mine");
  }).pipe(Effect.scoped),
);

it.effect("commits made in the worktree reach the session once they may be pushed", () =>
  Effect.gen(function* () {
    const git = yield* setup;
    git.push("one");
    yield* git.sync;
    assert.deepStrictEqual(yield* git.share(true), { pull: null, kept: 0, dirty: false });

    git.commitHere();
    assert.deepStrictEqual(yield* git.share(false), { pull: null, kept: 1, dirty: false });
    assert.notStrictEqual(git.pushed(), git.head());
    assert.deepStrictEqual(yield* git.share(true), { pull: git.head(), kept: 0, dirty: false });
    assert.strictEqual(git.pushed(), git.head());
    // Pushed by the user, the session still has to hear of it.
    assert.strictEqual((yield* git.share(false)).pull, git.head());

    git.push("two");
    git.commitHere();
    assert.isNull((yield* git.share(true)).pull);
    assert.notStrictEqual(git.pushed(), git.head());
  }).pipe(Effect.scoped),
);
