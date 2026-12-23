#!/usr/bin/env node
// One-step landing script for Matter worktree branches (matter/CONTEXT.md):
//   rebase onto main -> vp run check:changed -> ff-only merge into main checkout -> push origin main (-> optional ship-local --install)
// The branch's pull request opens beside the checks and never blocks or fails a landing.
// Usage: land.mjs [--open (only push the branch and its draft)] [--title <text>] [--body-file <path>] [--no-pr] [--skip-checks] [--no-push] [--install] [--dry-run]

import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeTimersPromises from "node:timers/promises";
import * as NodeUtil from "node:util";

import { nodeSpec } from "./build-env.mjs";
import {
  deleteBranchOnceMerged,
  describeCommits,
  parseGitHubRepo,
  syncPullRequest,
} from "./landPullRequest.mjs";

// How long a landing that is otherwise ready to push main waits for its pull request.
const PULL_REQUEST_WAIT_MS = 8_000;
// Trajector writes a local proxy env into this tracked file in every checkout, and Claude
// sessions started there fail without it: landing carries the edit along, never stashes it.
const LOCAL_EDIT_PATHS = [".claude/settings.json"];

function defaultCheckCommand(repoDir) {
  try {
    NodeChildProcess.execFileSync("which", ["vp"], { stdio: "ignore" });
    return "vp run check:changed";
  } catch {
    const localVp = NodePath.join(repoDir, "node_modules", ".bin", "vp");
    return `mise exec ${nodeSpec(repoDir)} -- "${localVp}" run check:changed`;
  }
}

export function parseMainWorktree(porcelain) {
  for (const line of porcelain.split("\n")) {
    if (line.startsWith("worktree ")) {
      return NodePath.resolve(line.slice("worktree ".length).trim());
    }
  }
  throw new Error("Could not locate main worktree from `git worktree list --porcelain`.");
}

const runShell = (command, cwd) =>
  new Promise((resolve, reject) => {
    NodeChildProcess.spawn(command, { shell: true, stdio: "inherit", cwd })
      .on("error", reject)
      .on("close", (code) =>
        code === 0 ? resolve() : reject(new Error(`Command failed: ${command}`)),
      );
  });

/** Says once that people will not hear of a change to the apps. Most fixes need nothing. */
export function whatsNewReminder(subjects, files) {
  const news = subjects.some((subject) => /^(feat|fix)(\([^)]*\))?!?: /.test(subject));
  const inApps = files.some((file) => file.startsWith("apps/"));
  const told = files.some((file) => /^matter\/whats-new\/[^/]+\.md$/.test(file));
  return news && inApps && !told
    ? "Will people notice this change? Then add matter/whats-new/<name>.md, so the update dialog tells them."
    : null;
}

const errorText = (error) => (error instanceof Error ? error.message : String(error));

export async function runLand(options = {}) {
  const cwd = options.cwd ?? process.cwd();
  const push = options.push ?? true;
  const install = options.install ?? false;
  const skipChecks = options.skipChecks ?? false;
  const dryRun = options.dryRun ?? false;
  const checkCmdOverride = options.checkCmd;
  const open = options.open ?? false;
  const pullRequestWaitMs = options.pullRequestWaitMs ?? PULL_REQUEST_WAIT_MS;
  const newText = {
    ...(options.title && { title: options.title }),
    ...(options.bodyFile && {
      body: NodeFS.readFileSync(NodePath.resolve(cwd, options.bodyFile), "utf8").trim(),
    }),
  };

  const started = Date.now();
  const step = (label) =>
    console.log(`\n▸ ${label} (${Math.round((Date.now() - started) / 1000)}s)`);
  const read = (cmd, args, opts = {}) =>
    NodeChildProcess.execFileSync(cmd, args, { encoding: "utf8", cwd, ...opts }).trim();
  const run = (cmd, args, opts = {}) => {
    if (dryRun) {
      console.log(`[dry-run] (${opts.cwd ?? cwd}) ${cmd} ${args.join(" ")}`);
      return;
    }
    NodeChildProcess.execFileSync(cmd, args, { stdio: "inherit", cwd, ...opts });
  };
  const readRaw = (cmd, args, opts = {}) =>
    NodeChildProcess.execFileSync(cmd, args, { encoding: "utf8", cwd, ...opts });
  const isLocalEdit = (line) => LOCAL_EDIT_PATHS.some((path) => line === ` M ${path}`);
  const ensureClean = (dir, label, { includeUntracked = true } = {}) => {
    const args = includeUntracked
      ? ["status", "--porcelain"]
      : ["status", "--porcelain", "--untracked-files=no"];
    const status = readRaw("git", args, { cwd: dir })
      .split("\n")
      .filter((line) => line.length > 0 && !isLocalEdit(line))
      .join("\n");
    if (status.length > 0) {
      throw new Error(
        `${label} (${dir}) has uncommitted changes:\n${status}\nCommit or stash your changes before landing.`,
      );
    }
  };

  const hasRef = (ref) =>
    NodeChildProcess.spawnSync("git", ["show-ref", "--verify", "--quiet", ref], { cwd }).status ===
    0;

  const topLevel = NodePath.resolve(read("git", ["rev-parse", "--show-toplevel"]));
  const mainCheckout = parseMainWorktree(read("git", ["worktree", "list", "--porcelain"]));
  const branch = read("git", ["branch", "--show-current"]);
  if (!branch) {
    throw new Error("Detached HEAD: checkout your worktree branch before landing.");
  }

  const inMain = topLevel === mainCheckout;
  if (!inMain && branch === "main") {
    throw new Error("Unexpected branch 'main' outside the main checkout.");
  }

  const ownerEmail = read("git", ["config", "user.email"], { cwd: mainCheckout });
  const ensureOwnCommits = (dir, tip) => {
    const range = hasRef("refs/remotes/origin/main") ? `origin/main..${tip}` : tip;
    const foreign = read(
      "git",
      ["log", "--format=%h %ae %(trailers:key=Co-authored-by,valueonly,separator=%x2C)", range],
      { cwd: dir },
    )
      .split("\n")
      .filter((line) => {
        const [, email, coAuthors] = line.split(" ");
        return line && (email !== ownerEmail || Boolean(coAuthors));
      });
    if (foreign.length > 0) {
      throw new Error(
        `${tip} has commits not authored by ${ownerEmail} alone (author, co-authors):\n${foreign.join("\n")}\n` +
          "Rewrite them as your own commits without Co-authored-by trailers before pushing.",
      );
    }
  };
  // Read from origin, never left to gh: in a checkout with an `upstream` remote, gh picks that one.
  const pullRequestFor = (draft) => {
    const repo = parseGitHubRepo(read("git", ["config", "--get", "remote.origin.url"]));
    if (!repo) return null;
    const base = hasRef("refs/remotes/origin/main") ? "origin/main" : "main";
    const commits = readRaw("git", ["log", "--reverse", "--format=%s%x1f%b%x1e", `${base}..HEAD`])
      .split("\x1e")
      .filter((entry) => entry.trim())
      .map((entry) => {
        const [subject, body] = entry.split("\x1f");
        return { subject: subject.trim(), body };
      });
    if (commits.length === 0) return null;
    ensureOwnCommits(topLevel, "HEAD");
    const verification = skipChecks
      ? "landed with `--skip-checks`; the commits say what was tested."
      : `${checkCmdOverride ? "a custom check" : "`vp run check:changed`"} has to pass before this reaches \`main\`.`;
    const text = { ...describeCommits(commits, verification), ...newText };
    return { cwd: topLevel, repo, branch, draft, text, newText };
  };

  if (open) {
    if (branch === "main") throw new Error("--open needs a branch other than main.");
    const request = pullRequestFor(true);
    if (!request) throw new Error("--open needs a GitHub origin and a commit that is not on main.");
    if (dryRun) {
      console.log(`[dry-run] push ${branch} and open a draft: ${request.text.title}`);
      return;
    }
    const { url } = await syncPullRequest({ ...request, sha: read("git", ["rev-parse", "HEAD"]) });
    console.log(url);
    return;
  }

  step(`Pre-flight (${branch}${inMain ? " [main]" : ` -> ${mainCheckout}`})`);
  ensureClean(topLevel, "Current checkout", { includeUntracked: true });
  if (!inMain) {
    ensureClean(mainCheckout, "Main checkout", { includeUntracked: false });
    const mainBranch = read("git", ["branch", "--show-current"], { cwd: mainCheckout });
    if (mainBranch !== "main") {
      throw new Error(`Main checkout (${mainCheckout}) is on "${mainBranch}", expected "main".`);
    }
  }

  // Hidden from git (skip-worktree) while landing, so rebase, checks and merges see a clean tree.
  const hidden = [];
  const setHidden = (dir, path, on) =>
    readRaw("git", ["update-index", on ? "--skip-worktree" : "--no-skip-worktree", "--", path], {
      cwd: dir,
    });
  const mergeLocalEdit = (local, base, theirs) => {
    const tmp = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "matter-land-"));
    try {
      const files = { local, base, theirs };
      for (const [name, text] of Object.entries(files)) {
        NodeFS.writeFileSync(NodePath.join(tmp, name), text);
      }
      const merged = NodeChildProcess.spawnSync(
        "git",
        ["merge-file", "-p", ...Object.keys(files).map((name) => NodePath.join(tmp, name))],
        { encoding: "utf8" },
      );
      return merged.status === 0 ? merged.stdout : null;
    } finally {
      NodeFS.rmSync(tmp, { recursive: true, force: true });
    }
  };
  // Git refuses to update a hidden file it would change, so a local edit to a file the
  // incoming commits touch is set aside only for the operation and merged back after it.
  const carryLocalEdits = (dir, from, to, op) => {
    const touched = hidden.filter(
      (entry) =>
        entry.dir === dir &&
        NodeChildProcess.spawnSync("git", ["diff", "--quiet", from, to, "--", entry.path], {
          cwd: dir,
        }).status !== 0,
    );
    const saved = touched.map(({ path }) => {
      const file = NodePath.join(dir, path);
      const local = NodeFS.readFileSync(file, "utf8");
      const base = readRaw("git", ["show", `HEAD:${path}`], { cwd: dir });
      setHidden(dir, path, false);
      NodeFS.writeFileSync(file, base);
      return { path, file, local, base };
    });
    try {
      op();
    } finally {
      for (const { path, file, local, base } of saved) {
        const merged = mergeLocalEdit(local, base, NodeFS.readFileSync(file, "utf8"));
        NodeFS.writeFileSync(file, merged ?? local);
        if (merged === null) {
          console.warn(`\n! ${path} in ${dir}: kept your local edit; merge main's change by hand.`);
        }
        setHidden(dir, path, true);
      }
    }
  };
  const tryRead = (args) => {
    try {
      return read("git", args, { cwd: topLevel });
    } catch {
      return null;
    }
  };
  // Replay only branch-local commits across either main history rewrite.
  const rebaseOntoMain = () => {
    const archived = "refs/remotes/origin/archive/full-history-20261216";
    const fullHistory = "6e06978ccc05d2cab2291b392cbe275eead2f034";
    const oldFork =
      tryRead(["merge-base", "--is-ancestor", fullHistory, "HEAD"]) !== null
        ? read("git", ["merge-base", "HEAD", archived], { cwd: topLevel })
        : tryRead(["merge-base", "HEAD", "refs/matter/old-main"]);
    const legacy =
      oldFork !== null && tryRead(["merge-base", "--is-ancestor", oldFork, "main"]) === null;
    const base = legacy ? oldFork : read("git", ["merge-base", "HEAD", "main"], { cwd: topLevel });
    const args = legacy ? ["rebase", "--onto", "main", base] : ["rebase", "main"];
    carryLocalEdits(topLevel, base, "main", () => run("git", args, { cwd: topLevel }));
  };
  const fastForwardMain = () =>
    carryLocalEdits(mainCheckout, "HEAD", branch, () =>
      run("git", ["-C", mainCheckout, "merge", "--ff-only", branch]),
    );

  const wantsPullRequest = () => {
    if (inMain || !push || options.pr === false) return false;
    if (options.pr || hasRef(`refs/remotes/origin/${branch}`)) return true;
    const files = read("git", ["diff", "--name-only", "main...HEAD"], { cwd: topLevel });
    return files.split("\n").some((file) => file && !file.endsWith(".md"));
  };
  const pullRequestStop = new AbortController();
  let pullRequest = null;
  const syncToHead = () => {
    const sha = read("git", ["rev-parse", "HEAD"], { cwd: topLevel });
    const work = syncPullRequest({ ...pullRequest.request, sha, signal: pullRequestStop.signal });
    pullRequest.sha = sha;
    pullRequest.result = work.catch((error) => ({ error }));
  };
  // main never lands before its pull request has the same head, nor waits long for one.
  const settlePullRequest = async () => {
    const landing = read("git", ["rev-parse", "HEAD"], { cwd: topLevel });
    const timer = new AbortController();
    const late = NodeTimersPromises.setTimeout(
      pullRequestWaitMs,
      { error: new Error(`GitHub took over ${pullRequestWaitMs / 1000}s`) },
      { signal: timer.signal },
    ).catch(() => null);
    const settled = (async () => {
      const result = await pullRequest.result;
      if (result.error || pullRequest.sha === landing) return result;
      syncToHead();
      return pullRequest.result;
    })();
    const result = await Promise.race([settled, late]);
    timer.abort();
    if (result.error) {
      pullRequestStop.abort();
      console.warn(`\n! Landing without a pull request: ${errorText(result.error)}`);
      return null;
    }
    return result;
  };

  let reminder = null;
  try {
    if (!dryRun) {
      for (const dir of inMain ? [topLevel] : [topLevel, mainCheckout]) {
        const edited = readRaw("git", ["status", "--porcelain", "--", ...LOCAL_EDIT_PATHS], {
          cwd: dir,
        })
          .split("\n")
          .filter(isLocalEdit)
          .map((line) => line.slice(3));
        for (const path of edited) {
          setHidden(dir, path, true);
          hidden.push({ dir, path });
        }
      }
    }

    if (!inMain) {
      step("Rebase branch onto main");
      rebaseOntoMain();
    }

    if (wantsPullRequest()) {
      const request = pullRequestFor(false);
      if (request) {
        step("Push the branch and open its pull request, beside the rest");
        if (dryRun) {
          console.log(`[dry-run] pull request: ${request.text.title}`);
        } else {
          pullRequest = { request };
          syncToHead();
        }
      }
    }

    const lines = (args) => read("git", args, { cwd: topLevel }).split("\n").filter(Boolean);
    reminder = whatsNewReminder(
      lines(["log", "--format=%s", "main..HEAD"]),
      lines(["diff", "--name-only", "main...HEAD"]),
    );

    if (!skipChecks) {
      const checkCmd = checkCmdOverride ?? defaultCheckCommand(topLevel);
      step(`Verify (${checkCmd})`);
      if (dryRun) {
        console.log(`[dry-run] (${topLevel}) ${checkCmd}`);
      } else {
        await runShell(checkCmd, topLevel);
      }
    }

    if (!inMain) {
      step("Fast-forward main checkout");
      try {
        fastForwardMain();
      } catch {
        step("main moved during checks — rebasing and retrying ff-only merge");
        rebaseOntoMain();
        fastForwardMain();
      }
    }
  } catch (error) {
    pullRequestStop.abort();
    throw error;
  } finally {
    for (const { dir, path } of hidden) setHidden(dir, path, false);
  }

  if (push) {
    ensureOwnCommits(mainCheckout, "main");
    const landed = pullRequest && (await settlePullRequest());
    step("Push origin main");
    run("git", ["-C", mainCheckout, "push", "origin", "main"]);
    if (landed) {
      const { repo } = pullRequest.request;
      const { sha } = pullRequest;
      deleteBranchOnceMerged({ repo, branch, sha, number: landed.number, cwd: mainCheckout });
      console.log(`${landed.url} (its branch is deleted once GitHub shows it merged)`);
    }
  }

  if (install) {
    step("Build and install Matter.app (ship-local --install)");
    run("node", [NodePath.join(mainCheckout, "matter", "ship-local.mjs"), "--install"], {
      cwd: mainCheckout,
    });
  }

  step("Landed cleanly");
  if (reminder) console.log(reminder);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { values } = NodeUtil.parseArgs({
    allowNegative: true,
    options: {
      push: { type: "boolean", default: true },
      install: { type: "boolean", default: false },
      "skip-checks": { type: "boolean", default: false },
      "dry-run": { type: "boolean", default: false },
      "check-cmd": { type: "string" },
      open: { type: "boolean", default: false },
      pr: { type: "boolean" },
      title: { type: "string" },
      "body-file": { type: "string" },
    },
  });
  try {
    await runLand({
      push: values.push,
      install: values.install,
      skipChecks: values["skip-checks"],
      dryRun: values["dry-run"],
      checkCmd: values["check-cmd"],
      open: values.open,
      pr: values.pr,
      title: values.title,
      bodyFile: values["body-file"],
    });
  } catch (err) {
    console.error(`\nland failed: ${errorText(err)}`);
    process.exit(1);
  }
}
