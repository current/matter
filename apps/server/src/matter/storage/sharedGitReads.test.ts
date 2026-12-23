import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import * as ServerConfig from "../../config.ts";
import * as GitVcsDriver from "../../vcs/GitVcsDriver.ts";
import * as SharedGitReads from "./sharedGitReads.ts";

/** A repository on `main` with worktrees `one` (pushed), `two` (ahead) and `three` (detached). */
const fixture = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  let processes = 0;
  const context = yield* Layer.build(
    GitVcsDriver.layer.pipe(
      Layer.provide(ServerConfig.layerTest(process.cwd(), { prefix: "shared-git-reads-" })),
      Layer.provide(
        Layer.succeed(
          ChildProcessSpawner.ChildProcessSpawner,
          ChildProcessSpawner.make((command) => {
            processes++;
            return spawner.spawn(command);
          }),
        ),
      ),
    ),
  );
  const git = Context.get(context, GitVcsDriver.GitVcsDriver);
  const run = (cwd: string, args: ReadonlyArray<string>) =>
    git.execute({ operation: "test", cwd, args, allowNonZeroExit: true });
  const root = yield* fs.realPath(yield* fs.makeTempDirectoryScoped({ prefix: "shared-reads-" }));
  const repo = `${root}/repo`;
  yield* run(root, ["init", "-q", "--bare", "-b", "main", "remote"]);
  yield* run(root, ["init", "-q", "-b", "main", repo]);
  yield* run(repo, ["config", "user.email", "test@example.test"]);
  yield* run(repo, ["config", "user.name", "Test"]);
  yield* run(repo, ["commit", "-q", "--allow-empty", "-m", "first"]);
  yield* run(repo, ["remote", "add", "origin", `${root}/remote`]);
  yield* run(repo, ["push", "-q", "-u", "origin", "main"]);
  yield* run(repo, ["remote", "set-head", "origin", "main"]);
  const worktrees = ["one", "two", "three"].map((name) => `${root}/${name}`);
  for (const [index, name] of ["one", "two", "three"].entries()) {
    yield* run(repo, ["worktree", "add", "-q", "-b", name, worktrees[index]!]);
    yield* run(worktrees[index]!, ["commit", "-q", "--allow-empty", "-m", name]);
  }
  yield* run(worktrees[0]!, ["push", "-q", "-u", "origin", "one"]);
  yield* run(worktrees[2]!, ["checkout", "-q", "--detach"]);
  // Its name starts like `two`, which a pattern for `two` must not select.
  yield* run(repo, ["branch", "two-more"]);
  const shared = yield* SharedGitReads.makeSharedGitReads(SharedGitReads.makeCommitAnswers());
  return {
    fs,
    repo,
    worktrees,
    run,
    share: Effect.provideService(SharedGitReads.SharedGitReads, shared),
    count: <A, E, R>(effect: Effect.Effect<A, E, R>) =>
      Effect.suspend(() => {
        const before = processes;
        return Effect.map(effect, () => processes - before);
      }),
  };
});
const layer = Layer.mergeAll(NodeServices.layer, NodeCrypto.layer);

const questions = (branch: string, head: string, main: string) => [
  ["remote"],
  ["remote", "get-url", "--", "origin"],
  ["config", "-z", "--get-all", "remote.origin.url"],
  ["config", "--get", `branch.${branch}.remote`],
  ["config", "--get", `branch.${branch}.merge`],
  ["config", "--get-regexp", "^remote\\..*\\.gh-resolved$"],
  ["for-each-ref", "--count=1", "--format=%(refname)", "refs/remotes"],
  ["for-each-ref", "--format=%(refname)", `refs/remotes/origin/${branch}`],
  [
    "for-each-ref",
    "--format=%(refname)%00%(objectname)",
    `refs/heads/${branch}`,
    `refs/remotes/origin/${branch}`,
  ],
  [
    "for-each-ref",
    "--format=%(refname)%00%(upstream:short)%00%(upstream:remotename)%00%(upstream:remoteref)%00%(objectname)",
    `refs/heads/${branch}`,
  ],
  ["rev-parse", "--verify", "--quiet", "--symbolic-full-name", "refs/remotes/origin/HEAD"],
  ["rev-parse", "--verify", "--quiet", `refs/heads/${branch}`],
  ["rev-parse", "--verify", "refs/remotes/origin/main^{commit}"],
  ["rev-parse", "--verify", "HEAD^{commit}"],
  ["symbolic-ref", "--quiet", "HEAD"],
  ["merge-base", "--is-ancestor", head, main],
  ["merge-base", "--is-ancestor", main, head],
  ["rev-list", "--cherry-pick", "--right-only", `${main}...${head}`],
];

describe("SharedGitReads", () => {
  it.live.each([
    { config: "one configuration", own: false },
    { config: "a configuration per worktree", own: true },
  ])("says what Git says for every worktree, with $config", ({ own }) =>
    Effect.gen(function* () {
      const { repo, worktrees, run, share } = yield* fixture;
      if (own) {
        yield* run(repo, ["config", "extensions.worktreeConfig", "true"]);
        for (const [index, worktree] of worktrees.entries())
          yield* run(worktree, ["config", "--worktree", "remote.origin.url", `own-${index}`]);
      }
      const oid = (cwd: string, revision: string) =>
        run(cwd, ["rev-parse", revision]).pipe(Effect.map((result) => result.stdout.trim()));
      const main = yield* oid(repo, "main");
      const head = yield* Effect.forEach(worktrees, (worktree) => oid(worktree, "HEAD"));
      // Every folder twice, so each answer is compared both when first asked and when shared.
      for (const _pass of [1, 2])
        for (const [index, cwd] of [...worktrees, repo].entries())
          for (const args of questions(
            ["one", "two", "three", "main"][index]!,
            head[index] ?? main,
            main,
          ))
            expect({ args, cwd, ...(yield* share(run(cwd, args))) }).toEqual({
              args,
              cwd,
              ...(yield* run(cwd, args)),
            });
    }).pipe(Effect.provide(layer)),
  );

  it.live("asks a repository once for all its worktrees, and again after a write", () =>
    Effect.gen(function* () {
      const { repo, worktrees, run, share, count } = yield* fixture;
      const main = (yield* run(repo, ["rev-parse", "main"])).stdout.trim();
      const ask = Effect.fnUntraced(function* (index: number) {
        const cwd = worktrees[index]!;
        const head = (yield* run(cwd, ["rev-parse", "HEAD"])).stdout.trim();
        return yield* count(
          Effect.forEach(questions(["one", "two"][index]!, head, main), (args) =>
            share(run(cwd, args)),
          ),
        );
      });
      yield* ask(0);
      // Which of its commits `two` shares with main, and whether main is in it, are its own.
      expect(yield* ask(1)).toBe(2);
      expect(yield* ask(1)).toBe(0);

      // An edit elsewhere is no news; a commit through the server is, at once.
      const tip = share(run(worktrees[1]!, ["rev-parse", "--verify", "--quiet", "refs/heads/two"]));
      const before = yield* tip;
      yield* run(worktrees[1]!, ["commit", "-q", "--allow-empty", "-m", "later"]);
      const after = yield* tip;
      expect(after.stdout).not.toBe(before.stdout);
      expect(after).toEqual(yield* run(worktrees[1]!, ["rev-parse", "refs/heads/two"]));
    }).pipe(Effect.provide(layer)),
  );

  it.live("never answers for a folder that is gone", () =>
    Effect.gen(function* () {
      const { fs, worktrees, run, share } = yield* fixture;
      const head = ["rev-parse", "--verify", "HEAD^{commit}"];
      yield* share(run(worktrees[0]!, head));
      yield* share(run(worktrees[1]!, head));
      yield* fs.remove(worktrees[1]!, { recursive: true });
      expect((yield* Effect.exit(share(run(worktrees[1]!, head))))._tag).toBe("Failure");
    }).pipe(Effect.provide(layer)),
  );
});
