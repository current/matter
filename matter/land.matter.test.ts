// oxlint-disable effecttsgo/node-builtin-import -- Tests of plain Node scripts, with no Effect runtime.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { describe, expect, it, vi } from "vite-plus/test";

import { runLand, whatsNewReminder } from "./land.mjs";

function git(cwd: string, args: ReadonlyArray<string>): string {
  return NodeChildProcess.execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
}

// Keeps one pull request as a log of changes and, like GitHub, reads its head and merged state from the
// branch and main. FAKE_GH=fail|hang stands in for an outage.
const FAKE_GH = `#!/usr/bin/env node
const fs = require("node:fs");
const { spawnSync } = require("node:child_process");
const { FAKE_GH_STATE: file, FAKE_GH_BARE: bare, FAKE_GH: mode } = process.env;
const args = process.argv.slice(2);
if (mode === "fail") { console.error("HTTP 502"); process.exit(1); }
if (mode === "hang") { setInterval(() => {}, 1000); return; }
const git = (...a) => spawnSync("git", ["--git-dir", bare, ...a], { encoding: "utf8" });
const field = (name) => args.find((arg) => arg.startsWith(name + "="))?.slice(name.length + 1);
// Calls run side by side, so each change is appended, never a rewrite of the whole file.
const record = (change) => fs.appendFileSync(file, JSON.stringify(change) + "\\n");
if (field("head") && args[1].endsWith("/pulls")) {
  if (git("rev-parse", "--verify", field("head")).status !== 0) process.exit(1);
  record({ number: 1, html_url: "https://github.com/o/r/pull/1", title: field("title"),
    body: field("body"), draft: field("draft") === "true", branch: field("head") });
}
if (args.includes("PATCH")) record({ title: field("title") });
if (args[1] === "ready") record({ draft: false });
const changes = fs.existsSync(file) ? fs.readFileSync(file, "utf8").trim().split("\\n") : [];
const pull = changes.length ? Object.assign({}, ...changes.map((line) => JSON.parse(line))) : null;
if (pull) {
  pull.head = { sha: git("rev-parse", "--verify", "-q", pull.branch).stdout.trim() };
  pull.merged = git("merge-base", "--is-ancestor", pull.head.sha, "main").status === 0;
}
const list = args[1].includes("/pulls?");
console.log(JSON.stringify(list ? (pull && !pull.merged ? [pull] : []) : pull));
`;

async function withGitHub(
  run: (repo: {
    main: string;
    wt: string;
    pull: () => { title: string; body: string; draft: boolean } | null;
    remote: (ref: string) => string;
    stateFile: string;
  }) => Promise<void>,
) {
  const tmp = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "matter-land-test-"));
  try {
    const bare = NodePath.join(tmp, "origin.git");
    const main = NodePath.join(tmp, "main");
    const wt = NodePath.join(tmp, "wt-feat");
    const stateFile = NodePath.join(tmp, "pull.json");
    git(tmp, ["init", "--bare", "-q", "-b", "main", bare]);
    git(tmp, ["init", "-q", "-b", "main", main]);
    git(main, ["config", "user.email", "test@example.com"]);
    git(main, ["config", "user.name", "Test"]);
    git(main, ["config", `url.${bare}.insteadOf`, "https://github.com/o/r.git"]);
    git(main, ["remote", "add", "origin", "https://github.com/o/r.git"]);
    git(main, ["commit", "-q", "--allow-empty", "-m", "init"]);
    git(main, ["push", "-q", "-u", "origin", "main"]);
    git(main, ["worktree", "add", "-q", "-b", "feat/x", wt]);
    NodeFS.writeFileSync(NodePath.join(wt, "b.txt"), "feat\n");
    git(wt, ["add", "b.txt"]);
    git(wt, ["commit", "-q", "-m", "fix: x", "-m", "It was broken."]);
    NodeFS.mkdirSync(NodePath.join(tmp, "bin"));
    NodeFS.writeFileSync(NodePath.join(tmp, "bin", "gh"), FAKE_GH, { mode: 0o755 });
    vi.stubEnv("PATH", `${NodePath.join(tmp, "bin")}:${process.env.PATH}`);
    vi.stubEnv("FAKE_GH_STATE", stateFile);
    vi.stubEnv("FAKE_GH_BARE", bare);
    await run({
      main,
      wt,
      stateFile,
      pull: () =>
        NodeFS.existsSync(stateFile)
          ? Object.assign(
              {},
              ...NodeFS.readFileSync(stateFile, "utf8")
                .trim()
                .split("\n")
                .map((line) => JSON.parse(line)),
            )
          : null,
      remote: (ref) => git(tmp, ["--git-dir", bare, "for-each-ref", "--format=%(objectname)", ref]),
    });
  } finally {
    vi.unstubAllEnvs();
    NodeFS.rmSync(tmp, { recursive: true, force: true });
  }
}

describe("matter/land", () => {
  it("refuses a dirty worktree and cleanly rebases, fast-forwards, and pushes a feature worktree", async () => {
    const tmp = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "matter-land-test-"));
    try {
      const bare = NodePath.join(tmp, "origin.git");
      const main = NodePath.join(tmp, "main");
      const wt = NodePath.join(tmp, "wt-feat");

      NodeChildProcess.execFileSync("git", ["init", "--bare", "-q", bare]);
      NodeChildProcess.execFileSync("git", ["clone", "-q", bare, main]);
      git(main, ["config", "user.email", "test@example.com"]);
      git(main, ["config", "user.name", "Test"]);
      git(main, ["checkout", "-q", "-b", "main"]);
      NodeFS.writeFileSync(NodePath.join(main, "a.txt"), "v1\n");
      git(main, ["add", "a.txt"]);
      git(main, ["commit", "-q", "-m", "init"]);
      git(main, ["push", "-q", "-u", "origin", "main"]);

      git(main, ["worktree", "add", "-q", "-b", "feat/x", wt]);
      NodeFS.writeFileSync(NodePath.join(wt, "b.txt"), "feat\n");

      await expect(runLand({ cwd: wt, checkCmd: "true" })).rejects.toThrow(/uncommitted changes/);

      git(wt, ["add", "b.txt"]);
      git(wt, ["commit", "-q", "-m", "feat x"]);

      // Advance main so rebase is required, and leave an unrelated untracked file in main.
      NodeFS.writeFileSync(NodePath.join(main, "c.txt"), "main\n");
      git(main, ["add", "c.txt"]);
      git(main, ["commit", "-q", "-m", "main advance"]);
      git(main, ["push", "-q", "origin", "main"]);
      NodeFS.writeFileSync(NodePath.join(main, "unrelated-untracked.tmp"), "ignore\n");

      await runLand({ cwd: wt, checkCmd: "true" });

      const originLog = NodeChildProcess.execFileSync(
        "git",
        ["--git-dir", bare, "log", "--oneline", "main"],
        { encoding: "utf8" },
      );
      expect(originLog).toContain("feat x");
      expect(originLog).toContain("main advance");
    } finally {
      NodeFS.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("lands without stashing the local edit to .claude/settings.json, merging main's change into it", async () => {
    const tmp = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "matter-land-test-"));
    try {
      const bare = NodePath.join(tmp, "origin.git");
      const main = NodePath.join(tmp, "main");
      const wt = NodePath.join(tmp, "wt-feat");
      const settings = (dir: string) => NodePath.join(dir, ".claude", "settings.json");
      const committed = (a: number) => `{\n  "a": ${a},\n  "b": 1,\n  "c": 1,\n  "d": 1\n}\n`;

      NodeChildProcess.execFileSync("git", ["init", "--bare", "-q", bare]);
      NodeChildProcess.execFileSync("git", ["clone", "-q", bare, main]);
      git(main, ["config", "user.email", "test@example.com"]);
      git(main, ["config", "user.name", "Test"]);
      git(main, ["checkout", "-q", "-b", "main"]);
      NodeFS.mkdirSync(NodePath.join(main, ".claude"));
      NodeFS.writeFileSync(settings(main), committed(1));
      git(main, ["add", "-A"]);
      git(main, ["commit", "-q", "-m", "init"]);
      git(main, ["push", "-q", "-u", "origin", "main"]);

      git(main, ["worktree", "add", "-q", "-b", "feat/y", wt]);
      NodeFS.writeFileSync(NodePath.join(wt, "b.txt"), "feat\n");
      git(wt, ["add", "b.txt"]);
      git(wt, ["commit", "-q", "-m", "feat y"]);

      NodeFS.writeFileSync(settings(main), committed(2));
      git(main, ["commit", "-q", "-am", "main changes settings"]);
      for (const dir of [main, wt]) {
        const text = NodeFS.readFileSync(settings(dir), "utf8");
        NodeFS.writeFileSync(settings(dir), text.replace(/\n}\n$/, ',\n  "env": { "X": "1" }\n}'));
      }

      await runLand({ cwd: wt, checkCmd: "git diff --quiet main -- .claude/settings.json" });

      expect(NodeFS.readFileSync(settings(wt), "utf8")).toBe(
        committed(2).replace(/\n}\n$/, ',\n  "env": { "X": "1" }\n}'),
      );
      expect(NodeFS.readFileSync(settings(main), "utf8")).toContain('"env"');
      expect(git(wt, ["status", "--porcelain"])).toBe("M .claude/settings.json");
      expect(git(wt, ["ls-files", "-v", ".claude/settings.json"])).toMatch(/^H /);
      expect(git(main, ["log", "--oneline", "origin/main"])).toContain("feat y");
    } finally {
      NodeFS.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("opens the pull request during the checks and lands its exact head after main moved", () =>
    withGitHub(async ({ main, wt, pull, remote, stateFile }) => {
      // The check itself waits for the pull request, then moves main under the landing.
      const checkCmd = `for i in $(seq 100); do [ -f "${stateFile}" ] && break; sleep 0.1; done; [ -f "${stateFile}" ] && git -C "${main}" commit -q --allow-empty -m "main moved"`;
      await runLand({ cwd: wt, checkCmd });

      const landed = git(wt, ["rev-parse", "HEAD"]);
      expect(git(wt, ["log", "--format=%s", "-2"])).toBe("fix: x\nmain moved");
      expect(remote("refs/heads/main")).toBe(landed);
      expect(pull()).toMatchObject({ title: "fix: x", draft: false });
      expect(pull()?.body).toMatch(/^It was broken\.\n\nVerification: /);
      await vi.waitFor(() => expect(remote("refs/heads/feat/x")).toBe(""), 10_000);
    }));

  it("takes over the draft opened by --open, with checks skipped", () =>
    withGitHub(async ({ wt, pull, remote }) => {
      await runLand({ cwd: wt, open: true });
      expect(pull()).toMatchObject({ title: "fix: x", draft: true });
      expect(remote("refs/heads/main")).not.toBe(git(wt, ["rev-parse", "HEAD"]));

      git(wt, ["commit", "-q", "--amend", "-m", "fix: x again"]);
      await runLand({ cwd: wt, skipChecks: true, title: "fix: better" });
      const landed = git(wt, ["rev-parse", "HEAD"]);
      expect(remote("refs/heads/main")).toBe(landed);
      expect(pull()).toMatchObject({ title: "fix: better", draft: false });
      await vi.waitFor(() => expect(remote("refs/heads/feat/x")).toBe(""), 10_000);
    }));

  it("leaves main alone when the checks fail", () =>
    withGitHub(async ({ main, wt, remote }) => {
      const before = remote("refs/heads/main");
      await expect(runLand({ cwd: wt, checkCmd: "false" })).rejects.toThrow(/Command failed/);
      expect(remote("refs/heads/main")).toBe(before);
      expect(git(main, ["rev-parse", "main"])).toBe(before);
    }));

  it.each(["fail", "hang"])("lands without a pull request when gh calls %s", (mode) =>
    withGitHub(async ({ wt, remote }) => {
      vi.stubEnv("FAKE_GH", mode);
      await runLand({ cwd: wt, skipChecks: true, pullRequestWaitMs: 1_500 });
      expect(remote("refs/heads/main")).toBe(git(wt, ["rev-parse", "HEAD"]));
    }),
  );

  it("touches nothing on GitHub for --no-push, --dry-run, --no-pr and Markdown", () =>
    withGitHub(async ({ wt, pull, remote }) => {
      await runLand({ cwd: wt, skipChecks: true, dryRun: true });
      await runLand({ cwd: wt, skipChecks: true, push: false });
      await runLand({ cwd: wt, skipChecks: true, pr: false });
      NodeFS.writeFileSync(NodePath.join(wt, "notes.md"), "notes\n");
      git(wt, ["add", "notes.md"]);
      git(wt, ["commit", "-q", "-m", "docs: notes"]);
      await runLand({ cwd: wt, skipChecks: true });
      expect(pull()).toBeNull();
      expect(remote("refs/heads/feat/x")).toBe("");
      expect(remote("refs/heads/main")).toBe(git(wt, ["rev-parse", "HEAD"]));
    }));

  it("asks for a note about a feature or fix in the apps that has none", () => {
    const app = "apps/web/src/a.ts";
    expect(whatsNewReminder(["fix(web): a"], [app])).toContain("matter/whats-new/");
    expect(whatsNewReminder(["fix(web): a"], [app, "matter/whats-new/a.md"])).toBeNull();
    expect(whatsNewReminder(["fix: a"], ["matter/a.mjs"])).toBeNull();
    expect(whatsNewReminder(["refactor(web): a"], [app])).toBeNull();
  });
});
