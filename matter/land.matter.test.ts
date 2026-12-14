// oxlint-disable effecttsgo/node-builtin-import -- Tests of plain Node scripts, with no Effect runtime.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { describe, expect, it } from "vite-plus/test";

import { runLand } from "./land.mjs";

function git(cwd: string, args: ReadonlyArray<string>): string {
  return NodeChildProcess.execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
}

describe("matter/land", () => {
  it("refuses a dirty worktree and cleanly rebases, fast-forwards, and pushes a feature worktree", () => {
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

      expect(() => runLand({ cwd: wt, checkCmd: "true" })).toThrow(/uncommitted changes/);

      git(wt, ["add", "b.txt"]);
      git(wt, ["commit", "-q", "-m", "feat x"]);

      // Advance main so rebase is required, and leave an unrelated untracked file in main.
      NodeFS.writeFileSync(NodePath.join(main, "c.txt"), "main\n");
      git(main, ["add", "c.txt"]);
      git(main, ["commit", "-q", "-m", "main advance"]);
      git(main, ["push", "-q", "origin", "main"]);
      NodeFS.writeFileSync(NodePath.join(main, "unrelated-untracked.tmp"), "ignore\n");

      runLand({ cwd: wt, checkCmd: "true" });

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

  it("lands without stashing the local edit to .claude/settings.json, merging main's change into it", () => {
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

      runLand({ cwd: wt, checkCmd: "git diff --quiet main -- .claude/settings.json" });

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
});
