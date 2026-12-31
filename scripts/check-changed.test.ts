// oxlint-disable effecttsgo/node-builtin-import -- runs the script with spawnSync against temp git repositories built synchronously
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { expect } from "vite-plus/test";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Option from "effect/Option";
import { afterAll, assert, describe, it } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Sink from "effect/Sink";
import * as Stream from "effect/Stream";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as TestClock from "effect/testing/TestClock";

import {
  comparisonBase,
  defaultConcurrency,
  docReaderTests,
  gitLines,
  ignoredCheckInputs,
  INSTALL_STATE,
  runSteps,
  splitTests,
  stepKey,
  typecheckWorkers,
  type Step,
} from "./check-changed.ts";
import { decide, readWorkspace } from "../.github/scripts/ci-changes.cjs";

const GiB = 1024 ** 3;

describe("check:changed", () => {
  it("bounds the default concurrency by the scarcer of cores and available memory", () => {
    assert.strictEqual(defaultConcurrency(32, 128 * GiB), 16);
    assert.strictEqual(defaultConcurrency(32, 20 * GiB), 3);
    assert.strictEqual(defaultConcurrency(4, 15 * GiB), 2);
    assert.strictEqual(defaultConcurrency(4, 2 * GiB), 1);
    assert.strictEqual(defaultConcurrency(1, 64 * GiB), 1);
  });

  it("runs the server tests for the one guide they read and leaves other docs inert", () => {
    const packages = readWorkspace();
    assert.isTrue(
      decide(["docs/user/t3-connect-troubleshooting.md"], packages, false).outputs.test_server,
    );
    assert.deepStrictEqual(docReaderTests(["docs/user/t3-connect-troubleshooting.md"]), [
      "apps/server/src/cloud/ConnectReachability.test.ts",
    ]);
    assert.deepStrictEqual(decide(["docs/user/install.md"], packages, false).affected, []);
  });

  it.effect(
    "keeps weighted steps within the budget, in order, and serial steps one at a time",
    () =>
      Effect.gen(function* () {
        const startedAt: Record<string, number> = {};
        let active = 0;
        let maxActive = 0;
        let serialActive = 0;
        let maxSerial = 0;
        const step = (
          name: string,
          options: { weight?: number; serial?: boolean } = {},
        ): Step<never> => {
          const slots = Math.min(options.weight ?? 1, 3);
          return {
            name,
            ...options,
            run: Effect.gen(function* () {
              startedAt[name] = (yield* Clock.currentTimeMillis) / 1000;
              active += slots;
              maxActive = Math.max(maxActive, active);
              if (options.serial) maxSerial = Math.max(maxSerial, ++serialActive);
              yield* Effect.sleep("1 second");
              active -= slots;
              if (options.serial) serialActive--;
              return { ok: true, output: "" };
            }),
          };
        };
        const fiber = yield* runSteps(
          [
            step("light 1"),
            // Above the budget, so it holds every slot rather than never starting.
            step("heavy", { weight: 5 }),
            step("pair", { weight: 2 }),
            step("light 2"),
            step("test 1", { serial: true }),
            step("test 2", { serial: true }),
          ],
          { concurrency: 3, timeoutSeconds: 60 },
        ).pipe(Effect.forkChild);
        yield* TestClock.adjust("10 seconds");
        const results = yield* Fiber.join(fiber);

        assert.deepStrictEqual(
          results.map((result) => result.outcome),
          ["pass", "pass", "pass", "pass", "pass", "pass"],
        );
        assert.strictEqual(maxActive, 3);
        // Lighter steps queued behind the heavy one never start ahead of it.
        assert.deepStrictEqual(startedAt, {
          "light 1": 0,
          heavy: 1,
          pair: 2,
          "light 2": 2,
          "test 1": 3,
          "test 2": 4,
        });
        assert.strictEqual(maxSerial, 1);
      }),
  );

  it.effect("interrupts a step at its timeout and reports TIMEOUT, apart from FAIL", () =>
    Effect.gen(function* () {
      let interrupted = false;
      const fiber = yield* runSteps(
        [
          {
            name: "hangs",
            run: Effect.never.pipe(
              Effect.onInterrupt(() => Effect.sync(() => (interrupted = true))),
            ),
          },
          { name: "fails", run: Effect.succeed({ ok: false, output: "error" }) },
          { name: "passes", run: Effect.succeed({ ok: true, output: "" }) },
        ],
        { concurrency: 3, timeoutSeconds: 10 },
      ).pipe(Effect.forkChild);
      yield* TestClock.adjust("9 seconds");
      assert.isFalse(interrupted);
      yield* TestClock.adjust("1 second");
      const results = yield* Fiber.join(fiber);

      assert.isTrue(interrupted);
      assert.deepStrictEqual(
        results.map(({ name, outcome, time }) => [name, outcome, time]),
        [
          ["hangs", "TIMEOUT", "killed after 10s"],
          ["fails", "FAIL", "0.0s"],
          ["passes", "pass", "0.0s"],
        ],
      );
    }),
  );

  it("leaves typecheck up to half the budget's slots for the steps beside it", () => {
    // Six slots, five sibling steps: typecheck gets three workers, not all six.
    assert.strictEqual(typecheckWorkers(6, 30, 5), 3);
    assert.strictEqual(typecheckWorkers(6, 2, 5), 2);
    // Alone, it takes the whole budget.
    assert.strictEqual(typecheckWorkers(6, 30, 0), 6);
    assert.strictEqual(typecheckWorkers(16, 30, 2), 14);
    assert.strictEqual(typecheckWorkers(1, 30, 5), 1);
    assert.strictEqual(typecheckWorkers(2, 30, 5), 1);
  });

  it.effect("starts typecheck and tests beside the quick steps instead of after knip", () =>
    Effect.gen(function* () {
      const startedAt: Record<string, number> = {};
      const step = (
        name: string,
        seconds: number,
        options: { weight?: number; serial?: boolean } = {},
      ): Step<never> => ({
        name,
        ...options,
        run: Effect.gen(function* () {
          startedAt[name] = (yield* Clock.currentTimeMillis) / 1000;
          yield* Effect.sleep(`${seconds} seconds`);
          return { ok: true, output: "" };
        }),
      });
      const workers = typecheckWorkers(6, 20, 5);
      const fiber = yield* runSteps(
        [
          step("format", 1),
          step("lint", 2),
          step("typecheck", 30, { weight: workers }),
          step("test", 20, { serial: true }),
          step("knip 1/2", 10),
          step("knip 2/2", 10),
        ],
        { concurrency: 6, timeoutSeconds: 600 },
      ).pipe(Effect.forkChild);
      yield* TestClock.adjust("60 seconds");
      yield* Fiber.join(fiber);

      // Typecheck holding all six slots started it after both knip passes (10 s) and the
      // tests after typecheck (40 s), for a 60 s run; now the run takes as long as typecheck.
      assert.deepStrictEqual(startedAt, {
        format: 0,
        lint: 0,
        typecheck: 0,
        test: 0,
        "knip 1/2": 1,
        "knip 2/2": 2,
      });
    }),
  );

  it("keys a scoped step only on the inputs it reads", () => {
    const snapshot = (files: Record<string, string>, diff = "diff") => ({
      diff,
      files: new Map(Object.entries(files)),
    });
    const base = { "a.ts": "1", "notes.md": "1", [INSTALL_STATE[0]!]: "1" };
    const codeOnly = (file: string) => file.endsWith(".ts");
    const key = (files: Record<string, string>, scope: "all" | typeof codeOnly, diff?: string) =>
      stepKey("prefix", snapshot(files, diff), "step", scope);

    assert.strictEqual(
      key({ ...base, "notes.md": "2" }, codeOnly, "other diff"),
      key(base, codeOnly),
    );
    assert.notStrictEqual(key({ ...base, "a.ts": "2" }, codeOnly), key(base, codeOnly));
    assert.notStrictEqual(
      key({ ...base, [INSTALL_STATE[0]!]: "2" }, codeOnly),
      key(base, codeOnly),
    );
    assert.notStrictEqual(key({ ...base, "notes.md": "2" }, "all"), key(base, "all"));
    assert.notStrictEqual(key(base, "all", "other diff"), key(base, "all"));
    // Map order doesn't matter.
    assert.strictEqual(
      key({ "notes.md": "1", [INSTALL_STATE[0]!]: "1", "a.ts": "1" }, "all"),
      key(base, "all"),
    );
    assert.notStrictEqual(stepKey("prefix", snapshot(base), "other step", "all"), key(base, "all"));
  });

  it("runs the .github/scripts node:test files with node --test, not vitest", () => {
    assert.deepStrictEqual(
      splitTests(
        [
          "apps/server/src/ws.test.ts",
          ".github/scripts/ci-changes.test.cjs",
          ".github\\scripts\\thread-transfer-report.test.cjs",
          "scripts/check-changed.test.ts",
        ],
        "win32",
      ),
      {
        vitestTests: ["apps/server/src/ws.test.ts", "scripts/check-changed.test.ts"],
        nodeTests: [
          ".github/scripts/ci-changes.test.cjs",
          ".github/scripts/thread-transfer-report.test.cjs",
        ],
      },
    );
  });

  it("passes each test once when git and the sibling scan spell it with different separators", () => {
    assert.deepStrictEqual(
      splitTests(
        [
          "scripts/check-changed.test.ts",
          NodePath.win32.join("scripts", "check-changed.test.ts"),
          ".github/scripts/ci-changes.test.cjs",
          NodePath.win32.join(".github", "scripts", "ci-changes.test.cjs"),
        ],
        "win32",
      ),
      {
        vitestTests: ["scripts/check-changed.test.ts"],
        nodeTests: [".github/scripts/ci-changes.test.cjs"],
      },
    );
  });

  it.effect("fails instead of returning an empty file list when git exits nonzero", () => {
    const spawner = (exitCode: number) =>
      ChildProcessSpawner.make(() =>
        Effect.succeed(
          ChildProcessSpawner.makeHandle({
            pid: ChildProcessSpawner.ProcessId(1),
            exitCode: Effect.succeed(ChildProcessSpawner.ExitCode(exitCode)),
            exitStatus: Effect.succeed({
              _tag: "Exited",
              code: ChildProcessSpawner.ExitCode(exitCode),
            }),
            isRunning: Effect.succeed(false),
            kill: () => Effect.void,
            unref: Effect.succeed(Effect.void),
            stdin: Sink.drain,
            stdout: Stream.encodeText(Stream.make(exitCode === 0 ? "a.ts\nb.ts\n" : "")),
            stderr: Stream.encodeText(
              Stream.make(exitCode === 0 ? "" : "fatal: index file corrupt"),
            ),
            all: Stream.empty,
            getInputFd: () => Sink.drain,
            getOutputFd: () => Stream.empty,
          }),
        ),
      );
    return Effect.gen(function* () {
      const listed = yield* gitLines("/repo", ["ls-files"]).pipe(
        Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner(0)),
      );
      assert.deepStrictEqual(listed, ["a.ts", "b.ts"]);
      const error = yield* gitLines("/repo", ["ls-files"]).pipe(
        Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner(128)),
        Effect.flip,
      );
      assert.strictEqual(
        error,
        "check:changed: git ls-files exited with 128: fatal: index file corrupt",
      );
    });
  });

  it("opens the built desktop app only for startup, settlement, and sidebar changes", () => {
    const packages = readWorkspace();
    const launches = (file: string) => decide([file], packages, false).outputs.desktop_launch;
    for (const file of [
      "apps/server/src/orchestration-v2/ThreadSettlementService.ts",
      "apps/server/src/persistence/Migrations/054_ProjectionThreadsAutoSettleDisabledAt.ts",
      "apps/web/src/components/sidebar/SidebarThreadRow.tsx",
      "apps/desktop/src/backend/DesktopBackendManager.ts",
      "apps/desktop/src/electron/ElectronProtocol.ts",
      "packages/contracts/src/settings.ts",
      "scripts/fixtures/desktop-launch/statev2.sqlite",
    ]) {
      assert.isTrue(launches(file), file);
    }
    for (const file of [
      "apps/server/src/orchestration-v2/ThreadSettlementService.test.ts",
      "apps/web/src/components/chat/ChatView.tsx",
      "apps/desktop/src/updates/DesktopRemoteUpdates.ts",
      "packages/contracts/src/orchestration.ts",
    ]) {
      assert.isFalse(launches(file), file);
    }
    // A script-only change still builds the app it opens.
    assert.isTrue(decide(["scripts/smoke-desktop-app.ts"], packages, false).outputs.build);
  });

  it.each([
    "packages/shared/src/testing/longTempDir.ts",
    "packages/shared/src/testing/providerEnv.ts",
    "packages/shared/src/testing/gitEnv.ts",
    "packages/shared/src/testing/gitRepositoryEnv.ts",
  ])("tests every package when the shared test setup file %s changes", (file) => {
    assert.strictEqual(decide([file], readWorkspace(), false).outputs.test_packages, "");
  });
});

// Hooks export GIT_DIR and GIT_INDEX_FILE, and user config or the default
// ~/.config/git/ignore can ignore or sign fixture files.
// Git for Windows rejects the null device as a config path, so use an empty file.
const emptyConfigDir = NodeFS.mkdtempSync(
  NodePath.join(NodeOS.tmpdir(), "t3-check-changed-config-"),
);
const emptyConfig = NodePath.join(emptyConfigDir, "empty.gitconfig");
NodeFS.writeFileSync(emptyConfig, "");
afterAll(() => NodeFS.rmSync(emptyConfigDir, { recursive: true, force: true }));
const fixtureConfig = {
  "core.excludesFile": emptyConfig,
  "user.name": "Fixture",
  "user.email": "fixture@example.invalid",
};
const env = {
  ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_"))),
  GIT_CONFIG_GLOBAL: emptyConfig,
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_CONFIG_COUNT: String(Object.keys(fixtureConfig).length),
  ...Object.fromEntries(
    Object.entries(fixtureConfig).flatMap(([key, value], index) => [
      [`GIT_CONFIG_KEY_${index}`, key],
      [`GIT_CONFIG_VALUE_${index}`, value],
    ]),
  ),
};

// History A -> B -> C, with HEAD at C. Each remote's main points at A or B.
function fixture(remotes: Record<string, "A" | "B">) {
  const root = NodeFS.realpathSync(
    NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-check-changed-")),
  );
  const commits: Record<string, string> = {};
  try {
    const write = (file: string, content: string) => {
      const path = NodePath.join(root, file);
      NodeFS.mkdirSync(NodePath.dirname(path), { recursive: true });
      NodeFS.writeFileSync(path, content);
    };
    const git = (...args: Array<string>) =>
      NodeChildProcess.execFileSync("git", args, { cwd: root, encoding: "utf8", env }).trim();
    git("init");
    for (const name of ["A", "B", "C"]) {
      write(`${name}.txt`, name);
      git("add", ".");
      git("commit", "-m", name);
      commits[name] = git("rev-parse", "HEAD");
    }
    for (const [remote, commit] of Object.entries(remotes)) {
      git("remote", "add", remote, NodePath.join(root, "missing"));
      git("update-ref", `refs/remotes/${remote}/main`, commits[commit]!);
    }
  } catch (error) {
    NodeFS.rmSync(root, { recursive: true, force: true });
    throw error;
  }
  return {
    commits,
    root,
    [Symbol.dispose]() {
      NodeFS.rmSync(root, { recursive: true, force: true });
    },
  };
}

const inFixture = <A, E>(effect: Effect.Effect<A, E, ChildProcessSpawner.ChildProcessSpawner>) =>
  Effect.gen(function* () {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    return yield* effect.pipe(
      Effect.provideService(
        ChildProcessSpawner.ChildProcessSpawner,
        ChildProcessSpawner.make((command) => spawner.spawn(ChildProcess.setEnv(command, env))),
      ),
    );
  }).pipe(Effect.provide(NodeServices.layer), Effect.runPromise);
const compare = (root: string, ref: Option.Option<string>) => inFixture(comparisonBase(root, ref));

it.each(["upstream", "team/upstream"])(
  "compares against %s/main when the fork's origin/main lags it",
  async (remote) => {
    using project = fixture({ origin: "A", [remote]: "B" });
    const result = await compare(project.root, Option.none());
    assert.strictEqual(result.base, project.commits.B);
    assert.strictEqual(result.ref, remote + "/main");
  },
);

it("compares against an explicit ref instead of the closest remote main", async () => {
  using project = fixture({ origin: "A", upstream: "B" });
  const result = await compare(project.root, Option.some("origin/main"));
  assert.strictEqual(result.base, project.commits.A);
  assert.strictEqual(result.ref, "origin/main");
});

it("lists the ignored inputs that main's pathspecs list, without entering node_modules", async () => {
  using project = fixture({});
  const git = (...args: Array<string>) =>
    NodeChildProcess.execFileSync("git", args, { cwd: project.root, encoding: "utf8", env });
  const write = (file: string, content = "") => {
    NodeFS.mkdirSync(NodePath.dirname(NodePath.join(project.root, file)), { recursive: true });
    NodeFS.writeFileSync(NodePath.join(project.root, file), content);
  };
  write(".gitignore", "node_modules/\ndist/\n.generated/\n.env*\n*.gen.d.ts\nreplaced/\nskipped/");
  for (const file of ["replaced", "skipped"]) write(file);
  git("add", ".");
  git("commit", "-m", "files that directories replace");
  git("update-index", "--skip-worktree", "skipped");
  for (const file of ["replaced", "skipped"]) NodeFS.rmSync(NodePath.join(project.root, file));
  for (const file of [
    ".env.local",
    "src/types.gen.d.ts",
    "src/.generated/routes.ts",
    "dist/index.d.ts",
    "dist/node_modules/pkg/index.d.ts",
    "node_modules/pkg/index.d.ts",
    // A package folder left behind by a branch switch.
    "old/dist/a.d.ts",
    "old/node_modules/pkg/index.d.ts",
    "replaced/sub/a.d.ts",
    "skipped/a.d.ts",
  ])
    write(file);
  const command =
    "ls-files -o -i --exclude-standard -- :(glob)**/.generated/** :(glob)**/.astro/** :(glob)**/*.d.ts :(glob)**/.env* :(exclude,glob)**/node_modules/**";
  const old = git(...command.split(" "))
    .split("\n")
    .filter(Boolean)
    .sort();
  assert.includeMembers(old, ["old/dist/a.d.ts", "replaced/sub/a.d.ts", "skipped/a.d.ts"]);
  assert.deepStrictEqual(await inFixture(ignoredCheckInputs(project.root)), old);
});

function launcherFixture() {
  const root = NodeFS.realpathSync(
    NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3 checks & (fixture) ")),
  );
  const write = (file: string, content: string) => {
    const path = NodePath.join(root, file);
    NodeFS.mkdirSync(NodePath.dirname(path), { recursive: true });
    NodeFS.writeFileSync(path, content);
  };
  for (const file of [
    "scripts/check-changed.ts",
    "scripts/check-changed-command.ts",
    ".github/scripts/ci-changes.cjs",
    "matter/check/checkChanged.ts",
    "matter/check/fastClassLint.ts",
  ]) {
    write(file, NodeFS.readFileSync(NodePath.join(import.meta.dirname, "..", file), "utf8"));
  }
  write(".gitignore", "node_modules/\nrecords/\n");
  write("pnpm-workspace.yaml", "packages:\n  - packages/*\n");
  write("package.json", JSON.stringify({ type: "module" }));
  write("packages/example/package.json", JSON.stringify({ name: "example" }));
  write("packages/web/package.json", JSON.stringify({ name: "@t3tools/web" }));
  const source = "packages/example/space & (draft) %PATH% ! 研究.ts";
  write(source, "export const value = 1;\n");
  write(
    "node_modules/vite-plus/package.json",
    JSON.stringify({ type: "module", exports: { "./bin": "./cli.js" } }),
  );
  write(
    "node_modules/vite-plus/cli.js",
    `
    import fs from 'node:fs';
    import path from 'node:path';
    const args = process.argv.slice(2);
    fs.writeFileSync(path.join(process.env.RECORDS, process.pid + '.json'), JSON.stringify({ args, cwd: process.cwd() }));
    console.log('fixture stdout: ' + args[0]);
    console.error('fixture stderr: ' + args[0]);
    process.exit(args[0] === process.env.FAIL_STEP ? 23 : 0);
  `,
  );
  // Select the Windows launcher without changing the Effect runtime's host platform.
  write(
    "scripts/check-changed.ts",
    NodeFS.readFileSync(NodePath.join(import.meta.dirname, "check-changed.ts"), "utf8").replace(
      "vitePlusCommand(args, platform)",
      'vitePlusCommand(args, "win32")',
    ),
  );
  for (const name of ["effect", "@effect/platform-node", "@t3tools/shared"]) {
    const dest = NodePath.join(root, "node_modules", name);
    NodeFS.mkdirSync(NodePath.dirname(dest), { recursive: true });
    NodeFS.symlinkSync(
      NodeFS.realpathSync(NodePath.join(import.meta.dirname, "node_modules", name)),
      dest,
      "junction",
    );
  }
  const git = (...args: Array<string>) =>
    NodeChildProcess.execFileSync("git", args, { cwd: root, stdio: "pipe", env });
  git("init");
  git("add", ".");
  git(
    "-c",
    "user.name=Fixture",
    "-c",
    "user.email=fixture@example.invalid",
    "-c",
    "commit.gpgsign=false",
    "-c",
    "core.hooksPath=",
    "commit",
    "-m",
    "fixture",
  );
  const records = NodePath.join(root, "records");
  NodeFS.mkdirSync(records);
  return {
    root,
    source,
    write,
    run(failStep = "", args: ReadonlyArray<string> = []) {
      for (const file of NodeFS.readdirSync(records)) NodeFS.rmSync(NodePath.join(records, file));
      return NodeChildProcess.spawnSync(
        process.execPath,
        ["scripts/check-changed.ts", "HEAD", ...args],
        {
          cwd: root,
          encoding: "utf8",
          env: { ...env, TEMP: NodeOS.tmpdir(), RECORDS: records, FAIL_STEP: failStep },
        },
      );
    },
    calls: (): Array<{ args: Array<string>; cwd: string }> =>
      NodeFS.readdirSync(records).map((file) =>
        JSON.parse(NodeFS.readFileSync(NodePath.join(records, file), "utf8")),
      ),
    [Symbol.dispose]() {
      NodeFS.rmSync(root, { recursive: true, force: true });
    },
  };
}

it("invalidates cached checks for same-size tracked binary edits", () => {
  using project = launcherFixture();
  const run = () => {
    const result = project.run();
    expect(result.status, result.stdout + result.stderr).toBe(0);
    return project.calls().map(({ args }) => args[0]);
  };

  project.write(project.source, "a\0b");
  expect(run()).toContain("exec");
  expect(run()).toEqual([]);
  project.write(project.source, "a\0c");
  expect(run()).toContain("exec");
});

it("checks changed source paths through the Windows launcher", () => {
  using project = launcherFixture();
  project.write(project.source, "export const value = 2;\n");
  const result = project.run();
  expect(result.status, result.stdout + result.stderr).toBe(0);
  const calls = project.calls();
  expect(calls.find(({ args }) => args[0] === "exec")).toEqual({
    args: [
      "exec",
      "effect-tsgo",
      "vp",
      "check",
      "--no-fmt",
      "--no-error-on-unmatched-pattern",
      "packages/example",
    ],
    cwd: project.root,
  });
  expect(calls.some(({ args }) => args[0] === "fmt" && args.includes(project.source))).toBe(true);
  expect(calls.some(({ args }) => args[0] === "install")).toBe(false);
  expect(result.stdout).toContain("fixture stdout: exec");
  expect(result.stdout).toContain("fixture stderr: exec");
});

<<<<<<< refs/up/ours
it("leaves an untracked nested worktree to its own checkout", () => {
  using project = launcherFixture();
  project.write(project.source, "export const value = 2;\n");
  project.write(".claude/worktrees/agent-a/packages/example/copy.ts", "export const copy = 1;\n");
  NodeChildProcess.execFileSync("git", ["init"], {
    cwd: NodePath.join(project.root, ".claude/worktrees/agent-a"),
    stdio: "pipe",
    env,
  });
  const result = project.run();
  expect(result.status, result.stdout + result.stderr).toBe(0);
  const fmt = project.calls().find(({ args }) => args[0] === "fmt");
  expect(fmt?.args).toEqual(["fmt", "--check", "--no-error-on-unmatched-pattern", project.source]);
});

it("warns when the lockfile changed after the last install", () => {
  using project = launcherFixture();
  project.write(project.source, "export const value = 2;\n");
  project.write("pnpm-lock.yaml", "lockfileVersion: '9.0'\n");
  project.write("node_modules/.modules.yaml", "{}\n");
  const lockfile = NodePath.join(project.root, "pnpm-lock.yaml");
  const installState = NodePath.join(project.root, "node_modules/.modules.yaml");
  NodeFS.utimesSync(lockfile, 1_000, 1_000);
  NodeFS.utimesSync(installState, 2_000, 2_000);
  const fresh = project.run();
  expect(fresh.status, fresh.stdout + fresh.stderr).toBe(0);
  expect(fresh.stderr).not.toContain("changed after the last install");

  NodeFS.utimesSync(lockfile, 3_000, 3_000);
  const stale = project.run();
  expect(stale.status, stale.stdout + stale.stderr).toBe(0);
  expect(stale.stderr).toContain("pnpm-lock.yaml changed after the last install");
});

it("lints an Astro component and runs knip when only it changed", () => {
  using project = launcherFixture();
  const page = "packages/example/Page.astro";
  project.write(page, "---\nconst title = 1;\n---\n<h1>{title}</h1>\n");
  const result = project.run();
  expect(result.status, result.stdout + result.stderr).toBe(0);
  const calls = project.calls();
  expect(calls.find(({ args }) => args[0] === "exec")?.args).toEqual([
    "exec",
    "effect-tsgo",
    "vp",
    "check",
    "--no-fmt",
    "--no-error-on-unmatched-pattern",
    "packages/example",
  ]);
  expect(calls.map(({ args }) => args)).toContainEqual(["run", "knip:check"]);
});

it.each(["install", "exec"])("reports a failing %s step with its output", (step) => {
||||||| refs/up/base
it.each(["exec"])("reports a failing %s step with its output", (step) => {
=======
it("reports a failing exec step with its output", () => {
>>>>>>> refs/up/theirs
  using project = launcherFixture();
  project.write(project.source, "export const value = 2;\n");
  project.write(
    "packages/example/package.json",
    JSON.stringify({ name: "example", version: "1.0.1" }),
  );
  const result = project.run("exec");
  expect(result.status, result.stdout + result.stderr).toBe(1);
  const install = project.calls().find(({ args }) => args[0] === "install");
  expect(install?.args, result.stdout + result.stderr).toEqual([
    "install",
    "--lockfile-only",
    "--ignore-scripts",
  ]);
  expect(install?.cwd).not.toBe(project.root);
<<<<<<< refs/up/ours
  expect(result.stdout + result.stderr).toContain(`fixture stdout: ${step}`);
  expect(result.stdout + result.stderr).toContain(`fixture stderr: ${step}`);
  expect(result.stdout).toContain(step === "install" ? "FAIL  unused patches" : "FAIL  check");
  if (step === "exec") expect(result.stdout).toContain("pass  unused patches");
  const cached = JSON.parse(
    NodeFS.readFileSync(
      NodePath.join(project.root, "node_modules/.cache/check-changed-steps.json"),
      "utf8",
    ),
  );
  const names = Object.values(cached).map((entry) => (entry as { name: string }).name);
  expect(names).not.toContain(step === "install" ? "unused patches" : "check");
  expect(names).toContain("format");
||||||| refs/up/base
  expect(result.stdout + result.stderr).toContain(`fixture stdout: ${step}`);
  expect(result.stdout + result.stderr).toContain(`fixture stderr: ${step}`);
  expect(result.stdout).toContain(step === "install" ? "FAIL  unused patches" : "FAIL  check");
  if (step === "exec") expect(result.stdout).toContain("pass  unused patches");
  expect(
    NodeFS.existsSync(NodePath.join(project.root, "node_modules/.cache/check-changed.json")),
  ).toBe(false);
=======
  expect(result.stdout + result.stderr).toContain("fixture stdout: exec");
  expect(result.stdout + result.stderr).toContain("fixture stderr: exec");
  expect(result.stdout).toContain("FAIL  check");
  expect(result.stdout).toContain("pass  unused patches");
  expect(
    NodeFS.existsSync(NodePath.join(project.root, "node_modules/.cache/check-changed.json")),
  ).toBe(false);
>>>>>>> refs/up/theirs
});

it("reruns only the step that failed, then nothing once every step has passed", () => {
  using project = launcherFixture();
  project.write(project.source, "export const value = 2;\n");
  expect(project.run("exec").status).toBe(1);
  const passing = project.calls().filter(({ args }) => args[0] !== "exec").length;
  expect(passing).toBeGreaterThan(1);

  const rerun = project.run();
  expect(rerun.status, rerun.stdout + rerun.stderr).toBe(0);
  expect(project.calls().map(({ args }) => args[0])).toEqual(["exec"]);
  expect(rerun.stdout).toContain("cached  format");
  expect(rerun.stdout).toContain("pass  check");

  const third = project.run();
  expect(third.status, third.stdout + third.stderr).toBe(0);
  expect(project.calls()).toEqual([]);

  // A change in a file the format and check steps read runs them again.
  project.write(project.source, "export const value = 3;\n");
  expect(project.run().status).toBe(0);
  const commands = project.calls().map(({ args }) => args[0]);
  expect(commands).toContain("fmt");
  expect(commands).toContain("exec");
});

it("skips knip and browser tests with --fast and says so", () => {
  using project = launcherFixture();
  const source = "packages/example/widget.ts";
  project.write(source, "export const widget = 1;\n");
  project.write("packages/example/widget.test.ts", "export {};\n");
  project.write("packages/example/widget.browser.test.ts", "export {};\n");
  const result = project.run("", ["--fast"]);
  expect(result.status, result.stdout + result.stderr).toBe(0);
  const commands = project.calls().map(({ args }) => args);
  expect(commands.some((args) => args.includes("knip"))).toBe(false);
  expect(commands.find((args) => args[0] === "test")).toEqual([
    "test",
    "run",
    "--passWithNoTests",
    "packages/example/widget.test.ts",
  ]);
  expect(result.stdout).toContain(
    "--fast skipped knip and 1 browser test files: run check:changed without --fast before pushing",
  );

  // The full run reuses the fast run's passes and adds what it skipped.
  const full = project.run();
  expect(full.status, full.stdout + full.stderr).toBe(0);
  const fullCommands = project.calls().map(({ args }) => args);
  expect(fullCommands.some((args) => args[0] === "lint")).toBe(false);
  expect(fullCommands).toContainEqual(["run", "knip:check"]);
  expect(fullCommands.find((args) => args[0] === "test")).toContain(
    "packages/example/widget.browser.test.ts",
  );
});

it("formats the changed files before checking them with --fix", () => {
  using project = launcherFixture();
  project.write(project.source, "export const value = 2;\n");
  const result = project.run("", ["--fix"]);
  expect(result.status, result.stdout + result.stderr).toBe(0);
  const formats = project
    .calls()
    .filter(({ args }) => args[0] === "fmt")
    .map(({ args }) => args);
  expect(formats).toContainEqual(["fmt", "--no-error-on-unmatched-pattern", project.source]);
  expect(formats).toContainEqual([
    "fmt",
    "--check",
    "--no-error-on-unmatched-pattern",
    project.source,
  ]);
  expect(result.stdout).toContain("> vp fmt (--fix)  done");
});
