#!/usr/bin/env node
// Setup Worktree (matter.json): clones the main checkout's node_modules into a fresh worktree,
// then runs upstream's scripts/setup-worktree.ts, whose `vp i` links only what differs.
// Anything unexpected skips the clone, leaving upstream's plain install. Node built-ins only.

import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { cloneNodeModules } from "./clone-node-modules.mjs";

const worktree = NodePath.dirname(import.meta.dirname);
const projectRoot = process.env.T3CODE_PROJECT_ROOT;
const markerDir = NodePath.join(worktree, ".t3");
const runningMarker = NodePath.join(markerDir, "setup-running");

// Agents wait while this names a live PID; upstream's setup takes it over when it starts.
NodeFS.mkdirSync(markerDir, { recursive: true });
NodeFS.writeFileSync(runningMarker, `${process.pid}\n`);
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) {
  process.on(signal, () => {
    NodeFS.writeFileSync(NodePath.join(markerDir, "setup-failed"), `Cancelled by ${signal}.\n`);
    NodeFS.rmSync(runningMarker, { force: true });
    process.exit(1);
  });
}

// Evals read the repo root .env; one shared key file outside every checkout keeps it out of git.
// Dev servers load that .env too and pass it to provider CLIs, so a key under Anthropic's own
// names would bill agent turns to it: evals take MATTER_EVALS_ANTHROPIC_API_KEY instead.
const evalsEnv = NodePath.join(process.env.HOME ?? "", ".antimatter", "evals.env");
const worktreeEnv = NodePath.join(worktree, ".env");
if (NodeFS.existsSync(evalsEnv) && !NodeFS.existsSync(worktreeEnv)) {
  const providerKey = /^\s*(?:export\s+)?(ANTHROPIC_API_KEY|ANTHROPIC_AUTH_TOKEN)\s*=/m.exec(
    NodeFS.readFileSync(evalsEnv, "utf8"),
  );
  if (providerKey) {
    console.log(
      `[matter-setup] Not linking .env: ${evalsEnv} sets ${providerKey[1]}, which dev servers would hand to Claude. Rename it to MATTER_EVALS_ANTHROPIC_API_KEY.`,
    );
  } else {
    NodeFS.symlinkSync(evalsEnv, worktreeEnv);
  }
}

// The maintainer's own Claude Code settings (accounts, skills, MCP servers) stay out of the repo.
const claudeSettings = NodePath.join(process.env.HOME ?? "", ".antimatter", "claude-settings.json");
const worktreeClaudeSettings = NodePath.join(worktree, ".claude", "settings.local.json");
if (NodeFS.existsSync(claudeSettings) && !NodeFS.existsSync(worktreeClaudeSettings)) {
  NodeFS.copyFileSync(claudeSettings, worktreeClaudeSettings);
}

const cloned = cloneNodeModules(projectRoot, worktree);

// Upstream's setup runs `vp`, which a terminal without a global vite-plus lacks; the clone
// brings this worktree's own, so put it last on PATH where a global vp still wins.
const env = cloned
  ? {
      ...process.env,
      PATH: [process.env.PATH, NodePath.join(worktree, "node_modules", ".bin")]
        .filter(Boolean)
        .join(NodePath.delimiter),
    }
  : process.env;
const setup = NodeChildProcess.spawn(
  process.execPath,
  [NodePath.join(worktree, "scripts/setup-worktree.ts")],
  { cwd: worktree, stdio: "inherit", env },
);
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) {
  process.removeAllListeners(signal);
  process.on(signal, () => setup.kill(signal));
}
setup.on("exit", (code, signal) => {
  if (code === 0) ensureTestBrowser();
  process.exit(code ?? (signal ? 1 : 0));
});

// Browser tests need the headless shell of apps/web's Playwright version. A no-op when present.
// Playwright's install also deletes every browser whose linked checkout is gone, and worktrees
// come and go, so it would delete the browsers other checkouts still use: skip that GC.
function ensureTestBrowser() {
  const cli = NodePath.join(worktree, "apps", "web", "node_modules", ".bin", "playwright");
  if (!NodeFS.existsSync(cli)) return;
  const result = NodeChildProcess.spawnSync(cli, ["install", "chromium", "--only-shell"], {
    cwd: NodePath.join(worktree, "apps", "web"),
    stdio: "inherit",
    env: { ...process.env, PLAYWRIGHT_SKIP_BROWSER_GC: "1" },
  });
  if (result.status !== 0) {
    console.log(
      "[matter-setup] Could not install Playwright's headless shell; browser tests may fail.",
    );
  }
}
