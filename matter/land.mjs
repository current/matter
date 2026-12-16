#!/usr/bin/env node
// One-step landing script for Matter worktree branches (matter/CONTEXT.md):
//   rebase onto main -> vp run check:changed -> ff-only merge into main checkout -> push origin main (-> optional ship-local --install)
// Usage: node matter/land.mjs [--no-push] [--install] [--skip-checks] [--dry-run]

import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";

const NODE_SPEC = "node@26.13.1";
// Trajector writes a local proxy env into this tracked file in every checkout, and Claude
// sessions started there fail without it: landing carries the edit along, never stashes it.
const LOCAL_EDIT_PATHS = [".claude/settings.json"];

function defaultCheckCommand(repoDir) {
  try {
    NodeChildProcess.execFileSync("which", ["vp"], { stdio: "ignore" });
    return "vp run check:changed";
  } catch {
    const localVp = NodePath.join(repoDir, "node_modules", ".bin", "vp");
    return `mise exec ${NODE_SPEC} -- "${localVp}" run check:changed`;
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

export function runLand(options = {}) {
  const cwd = options.cwd ?? process.cwd();
  const push = options.push ?? true;
  const install = options.install ?? false;
  const skipChecks = options.skipChecks ?? false;
  const dryRun = options.dryRun ?? false;
  const checkCmdOverride = options.checkCmd;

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
  // main's history was rewritten on 2026-12-14 (same trees). A branch cut from the old main
  // (refs/matter/old-main) left it at a commit the new main lacks, though both share upstream's
  // commits, so only the branch's own commits are replayed, from that fork point.
  const rebaseOntoMain = () => {
    const oldFork = tryRead(["merge-base", "HEAD", "refs/matter/old-main"]);
    const legacy =
      oldFork !== null && tryRead(["merge-base", "--is-ancestor", oldFork, "main"]) === null;
    const base = legacy ? oldFork : read("git", ["merge-base", "HEAD", "main"], { cwd: topLevel });
    const args = legacy ? ["rebase", "--onto", "main", base] : ["rebase", "main"];
    carryLocalEdits(topLevel, base, "main", () => run("git", args, { cwd: topLevel }));
  };
  // Matter's own commits on main are the repo owner's alone (GitHub lists every author and
  // Co-authored-by trailer as a contributor); upstream's commits, which syncs bring in as merge
  // parents, keep their own authors and are left out of the check.
  const ensureOwnCommits = () => {
    const owner = read("git", ["config", "user.email"], { cwd: mainCheckout });
    let range = "origin/main..main";
    try {
      read("git", ["rev-parse", "--verify", "--quiet", "origin/main"], { cwd: mainCheckout });
    } catch {
      range = "main";
    }
    // Only a sync merge's own second parent, named by its trailer, is upstream's history.
    const upstream = read(
      "git",
      [
        "log",
        "--first-parent",
        "--merges",
        "--format=%P%x09%(trailers:key=Upstream-Commit,valueonly,separator=%x2C)",
        range,
      ],
      { cwd: mainCheckout },
    )
      .split("\n")
      .flatMap((line) => {
        const [parents = "", trailer = ""] = line.split("\t");
        const [, second, ...more] = parents.split(" ");
        return second && more.length === 0 && trailer.trim() === second ? [`^${second}`] : [];
      });
    const foreign = read(
      "git",
      [
        "log",
        "--format=%h %ae %(trailers:key=Co-authored-by,valueonly,separator=%x2C)",
        range,
        ...upstream,
      ],
      { cwd: mainCheckout },
    )
      .split("\n")
      .filter((line) => {
        const [, email, coAuthors] = line.split(" ");
        return line && (email !== owner || Boolean(coAuthors));
      });
    if (foreign.length > 0) {
      throw new Error(
        `main has commits not authored by ${owner} alone (author, co-authors):\n${foreign.join("\n")}\n` +
          "Rewrite them as your own commits without Co-authored-by trailers before pushing.",
      );
    }
  };
  const fastForwardMain = () =>
    carryLocalEdits(mainCheckout, "HEAD", branch, () =>
      run("git", ["-C", mainCheckout, "merge", "--ff-only", branch]),
    );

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

    if (!skipChecks) {
      const checkCmd = checkCmdOverride ?? defaultCheckCommand(topLevel);
      step(`Verify (${checkCmd})`);
      if (dryRun) {
        console.log(`[dry-run] (${topLevel}) ${checkCmd}`);
      } else {
        NodeChildProcess.execSync(checkCmd, { stdio: "inherit", cwd: topLevel });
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
  } finally {
    for (const { dir, path } of hidden) setHidden(dir, path, false);
  }

  if (push) {
    ensureOwnCommits();
    step("Push origin main");
    run("git", ["-C", mainCheckout, "push", "origin", "main"]);
  }

  if (install) {
    step("Build and install Matter.app (ship-local --install)");
    run("node", [NodePath.join(mainCheckout, "matter", "ship-local.mjs"), "--install"], {
      cwd: mainCheckout,
    });
  }

  step("Landed cleanly");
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
    },
  });
  try {
    runLand({
      push: values.push,
      install: values.install,
      skipChecks: values["skip-checks"],
      dryRun: values["dry-run"],
      checkCmd: values["check-cmd"],
    });
  } catch (err) {
    console.error(`\nland failed: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }
}
