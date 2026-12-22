// oxlint-disable effecttsgo/node-builtin-import -- builds throwaway git repositories for a plain Node script.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";

import { evaluateCommand } from "./guard-commands.mjs";

const HOME = "/home/someone";
let root = "";
let clean = "";
let dirty = "";

const git = (cwd: string, ...args: ReadonlyArray<string>) =>
  NodeChildProcess.execFileSync(
    "git",
    ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args],
    { cwd, stdio: "pipe" },
  );

const makeRepo = (name: string) => {
  const dir = NodePath.join(root, name);
  NodeFS.mkdirSync(NodePath.join(dir, "src"), { recursive: true });
  git(dir, "init", "-q", "-b", "main");
  NodeFS.writeFileSync(NodePath.join(dir, ".gitignore"), "dist\n.env\n");
  for (const file of ["src/edited.ts", "src/same.ts", "src/deleted.ts", "src/staged.ts"]) {
    NodeFS.writeFileSync(NodePath.join(dir, file), "old\n");
  }
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "--no-verify", "-m", "init");
  git(dir, "branch", "other");
  NodeFS.mkdirSync(NodePath.join(dir, "dist"));
  NodeFS.writeFileSync(NodePath.join(dir, "dist/out.js"), "built\n");
  return dir;
};

beforeAll(() => {
  root = NodeFS.realpathSync(NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "guard-commands-")));
  clean = makeRepo("clean");
  dirty = makeRepo("dirty");
  NodeFS.writeFileSync(NodePath.join(dirty, "src/edited.ts"), "new\n");
  NodeFS.writeFileSync(NodePath.join(dirty, "src/staged.ts"), "new\n");
  git(dirty, "add", "src/staged.ts");
  NodeFS.rmSync(NodePath.join(dirty, "src/deleted.ts"));
  NodeFS.writeFileSync(NodePath.join(dirty, "notes.md"), "untracked\n");
  NodeFS.writeFileSync(NodePath.join(dirty, ".env"), "KEY=fake\n");
});
afterAll(() => NodeFS.rmSync(root, { recursive: true, force: true }));

const run = (command: string, cwd = "/repo", temporary: ReadonlyArray<string> = []) =>
  evaluateCommand({ tool_input: { command }, cwd }, { home: HOME, temporary: [...temporary] });
const blocks = (commands: ReadonlyArray<string>, cwd?: () => string) =>
  it.each(commands)("blocks %j", (command) => {
    expect(run(command, cwd?.())).toMatchObject({ allow: false });
  });
const passes = (commands: ReadonlyArray<string>, cwd?: () => string) =>
  it.each(commands)("passes %j", (command) => {
    expect(run(command, cwd?.())).toEqual({ allow: true });
  });

describe("killing by pattern", () => {
  blocks([
    "pkill -f vite",
    "sudo pkill -9 node",
    "/usr/bin/pkill node",
    "timeout 5 pkill -f dev-runner",
    "killall node",
    "cd apps/web && pkill -f 'vite dev' || true",
    "kill $(pgrep -f vite)",
    "kill -9 `pidof node`",
    "pgrep -f vite | xargs kill -9",
    "pgrep -f vite | xargs -r pkill",
    "ps aux | grep vite | awk '{print $2}' | xargs kill",
    "PIDS=$(pgrep -f vite); kill $PIDS",
    "for p in $(pgrep -f vite); do kill $p; done",
    "pgrep -f vite | while read p; do kill $p; done",
    "bash -c 'pkill -f vite'",
    "bash <<'E'\npkill -f vite\nE",
  ]);
  passes([
    "kill 12345",
    "kill -TERM -12345",
    "node server.js & PID=$!; sleep 1; kill $PID; pgrep -af vite",
    "kill $(cat .t3/server.pid)",
    "kill -0 $(pgrep -f vite)",
    "pkill -TERM -P 4321",
    "kill $(pgrep -P 4321)",
    "pgrep -af vite",
    "ps aux | grep vite",
    "rg 'pkill -f' docs",
    "git commit -m 'docs: never pkill -f or killall'",
    "cat > notes.md <<'E'\npkill -f vite\nE",
    "echo done # pkill -f vite",
  ]);
});

describe("the live database", () => {
  blocks([
    "sqlite3 ~/.t3/userdata/statev2.sqlite 'select 1'",
    'sqlite3 "$HOME/.antimatter/userdata/statev2.sqlite" "delete from t"',
    "cd ~/.t3/userdata && sqlite3 statev2.sqlite .tables",
    "DB=~/.t3/userdata/statev2.sqlite; sqlite3 $DB vacuum",
    "rm -rf ~/.t3",
    "rm -rf ~/.antimatter/userdata/attachments",
    "rm ~/.t3/userdata/*",
    "find ~/.t3/userdata -name '*.wal' -delete",
    `python3 -c "import sqlite3; sqlite3.connect('${HOME}/.t3/userdata/statev2.sqlite')"`,
    "node - <<'E'\nnew DatabaseSync(`$HOME/.antimatter/userdata/statev2.sqlite`)\nE",
  ]);
  passes([
    "sqlite3 -readonly ~/.t3/userdata/statev2.sqlite 'select 1'",
    "sqlite3 'file:/home/someone/.t3/userdata/statev2.sqlite?mode=ro' 'select 1'",
    "sqlite3 .t3/userdata/statev2.sqlite 'delete from t'",
    "cp ~/.t3/userdata/statev2.sqlite /tmp/copy.sqlite && sqlite3 /tmp/copy.sqlite vacuum",
    "node apps/server/scripts/migrate-dev-db.ts --source ~/.antimatter/userdata/statev2.sqlite --base-dir /tmp/x",
    "python3 -c \"sqlite3.connect('file:/home/someone/.t3/userdata/statev2.sqlite?mode=ro', uri=True)\"",
    "jq '.a=1' ~/.t3/userdata/settings.json > /tmp/s && mv /tmp/s ~/.t3/userdata/settings.json",
    "rm -rf ~/.t3/worktrees/t3code/mine .t3/userdata",
    "ls -la ~/.t3/userdata",
  ]);
});

describe("the shared stash", () => {
  blocks([
    "git stash",
    "git stash -u",
    "git stash push -- src/a.ts",
    "git stash pop",
    "git stash pop stash@{1}",
    "git stash clear",
    "git stash drop",
    "git -C ../other stash && git pull",
  ]);
  passes([
    "git stash list --format='%H %gs'",
    "git stash push -u -m 'thread-42' -- src",
    "git stash push -um thread-42",
    "git stash apply 1a2b3c",
    "git stash show -p stash@{0}",
    "git stash drop stash@{2}",
    "rg 'git stash' docs",
  ]);
});

describe("uncommitted work", () => {
  const discarding = [
    "git reset --hard",
    "git reset --hard origin/main",
    "git checkout .",
    "git checkout -- src/edited.ts",
    "git checkout src/edited.ts",
    "git checkout HEAD -- src/staged.ts",
    "git checkout -f other",
    "git switch --discard-changes other",
    "git restore .",
    "git restore --staged --worktree src/staged.ts",
    "cd src && git checkout -- edited.ts",
    "git clean -fd",
    "git clean -fdx",
    "git clean -fX",
  ];
  blocks(discarding, () => dirty);
  passes(
    discarding.filter((command) => !command.includes("clean")),
    () => clean,
  );
  passes(["git clean -fdx", "git clean -fd"], () => clean);
  passes(
    [
      "git checkout other",
      "git checkout -b new",
      "git checkout -- src/deleted.ts",
      "git checkout -- src/same.ts",
      "git checkout --theirs src/edited.ts",
      "git restore --staged src/staged.ts",
      "git restore src/staged.ts",
      "git reset --soft HEAD~1",
      "git reset --keep other",
      "git clean -nd",
      "git clean -fX dist",
      "git diff > /tmp/x.patch",
    ],
    () => dirty,
  );

  it("blocks removing another worktree with uncommitted work", () => {
    expect(run(`git worktree remove --force ${dirty}`, clean)).toMatchObject({ allow: false });
    expect(run(`git worktree remove --force ${clean}`, dirty)).toEqual({ allow: true });
    expect(run(`git worktree remove ${dirty}`, clean)).toEqual({ allow: true });
  });

  it("keeps a subshell's folder to the subshell", () => {
    expect(run(`(cd ${clean} && git status); git reset --hard`, dirty).allow).toBe(false);
    expect(run(`ROOT=$(cd ${clean} && pwd); git reset --hard`, dirty).allow).toBe(false);
  });

  it("leaves throwaway repositories alone, and asks for a folder it can check elsewhere", () => {
    expect(run("git reset --hard && git stash pop", dirty, [root])).toEqual({ allow: true });
    expect(
      run('D=$(mktemp -d); cd "$D" && git init && git clean -fd', clean, [NodeOS.tmpdir()]),
    ).toEqual({ allow: true });
    expect(run('cd "$SOMEWHERE" && git reset --hard', clean).allow).toBe(false);
  });
});

describe("co-author trailers", () => {
  blocks([
    "git commit -m 'fix: x' -m 'Co-Authored-By: Claude <noreply@anthropic.com>'",
    "git commit -m \"$(cat <<'E'\nfix: x\n\nCo-Authored-By: Claude <noreply@anthropic.com>\nE\n)\"",
    "git add -A && git commit -F - <<'E'\nfix: x\n\nCo-authored-by: Codex <noreply@openai.com>\nE",
    "git commit --trailer 'Co-authored-by: A <a@example.com>' -m x",
  ]);
  passes([
    "git commit -m 'chore: reject Co-Authored-By trailers'",
    "git log --format='%(trailers:key=Co-authored-by)'",
  ]);
});

it("lets a call it cannot read through", () => {
  expect(evaluateCommand({})).toEqual({ allow: true });
  expect(run("echo 'unterminated \"$(")).toEqual({ allow: true });
});
