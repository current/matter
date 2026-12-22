// Clones a checkout's node_modules into a fresh checkout with APFS clonefile, sharing disk blocks.
// Used by setup-worktree.mjs and live-main.mjs. Node built-ins only: it runs before any install.

import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

// pnpm's own state; every other dot entry is a per-checkout cache (vite, vitest, check:changed).
const KEEP_DOT_ENTRIES = new Set([".bin", ".modules.yaml", ".pnpm"]);

function clonePlan(projectRoot, worktree) {
  // oxlint-disable-next-line t3code/no-global-process-runtime -- Standalone Node script with no Effect runtime.
  if (process.platform !== "darwin" || !projectRoot) return { skip: "not macOS" };
  const source = NodeFS.realpathSync(projectRoot);
  if (source === NodeFS.realpathSync(worktree)) return { skip: "this is the main checkout" };
  if (NodeFS.existsSync(NodePath.join(worktree, "node_modules"))) {
    return { skip: "node_modules already exists" };
  }
  const sourceModules = NodePath.join(source, "node_modules");
  let modules;
  let state;
  try {
    // pnpm writes both as JSON despite the .yaml name.
    modules = JSON.parse(
      NodeFS.readFileSync(NodePath.join(sourceModules, ".modules.yaml"), "utf8"),
    );
    state = JSON.parse(
      NodeFS.readFileSync(NodePath.join(sourceModules, ".pnpm-workspace-state-v1.json"), "utf8"),
    );
  } catch {
    return { skip: `${source} has no complete install` };
  }
  // Another pnpm would purge the clone and reinstall, which is slower than not cloning.
  const { packageManager } = JSON.parse(
    NodeFS.readFileSync(NodePath.join(worktree, "package.json"), "utf8"),
  );
  if (modules.packageManager !== packageManager) {
    return {
      skip: `main checkout was installed by ${modules.packageManager}, not ${packageManager}`,
    };
  }
  // clonefile cannot cross volumes.
  if (NodeFS.statSync(sourceModules).dev !== NodeFS.statSync(worktree).dev) {
    return { skip: "main checkout is on another volume" };
  }
  const pairs = [];
  for (const projectDir of Object.keys(state.projects ?? {})) {
    const relative = NodePath.relative(source, projectDir);
    if (relative.startsWith("..") || NodePath.isAbsolute(relative)) continue;
    const from = NodePath.join(source, relative, "node_modules");
    const to = NodePath.join(worktree, relative, "node_modules");
    if (!NodeFS.existsSync(NodePath.join(worktree, relative, "package.json"))) continue;
    let entries;
    try {
      entries = NodeFS.readdirSync(from);
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (entry.startsWith(".") && !KEEP_DOT_ENTRIES.has(entry)) continue;
      pairs.push([NodePath.join(from, entry), NodePath.join(to, entry)]);
    }
  }
  return pairs.length > 0 ? { source, pairs } : { skip: "nothing to clone" };
}

// clonefile(2) clones a whole directory tree in one call; `cp -c -R` clones file by file and
// is slower than pnpm itself. Node has no binding for it, so python3's ctypes makes the call.
const CLONE_SCRIPT = `
import ctypes, json, os, sys
from concurrent.futures import ThreadPoolExecutor
libc = ctypes.CDLL("/usr/lib/libSystem.B.dylib", use_errno=True)
def clone(pair):
    src, dst = pair
    os.makedirs(os.path.dirname(dst), exist_ok=True)
    if libc.clonefile(src.encode(), dst.encode(), ctypes.c_uint32(1)) != 0:  # CLONE_NOFOLLOW
        raise OSError(ctypes.get_errno(), os.strerror(ctypes.get_errno()), dst)
with ThreadPoolExecutor(8) as pool:
    list(pool.map(clone, json.load(sys.stdin)))
`;

/** Returns whether node_modules was cloned; the caller's install reconciles or replaces it. */
export function cloneNodeModules(projectRoot, worktree) {
  const plan = clonePlan(projectRoot, worktree);
  if (plan.skip) {
    console.log(`[matter-setup] Skipping the node_modules clone: ${plan.skip}.`);
    return false;
  }
  const started = Date.now();
  const result = NodeChildProcess.spawnSync("/usr/bin/python3", ["-I", "-c", CLONE_SCRIPT], {
    input: JSON.stringify(plan.pairs),
    stdio: ["pipe", "inherit", "inherit"],
  });
  if (result.status === 0) {
    console.log(
      `[matter-setup] Cloned node_modules from ${plan.source} in ${((Date.now() - started) / 1000).toFixed(1)}s; the install reconciles the rest.`,
    );
    return true;
  }
  // A partial clone would leave packages pnpm believes are installed, so start clean.
  console.log("[matter-setup] Cloning node_modules failed; falling back to a full install.");
  for (const [, to] of plan.pairs) NodeFS.rmSync(to, { recursive: true, force: true });
  return false;
}
