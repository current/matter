#!/usr/bin/env node
// Each sync is a merge commit whose second parent is the upstream commit it took, named again
// in an Upstream-Commit trailer on main's first-parent line; the next sync merges from that base.
// Usage: node matter/upstream-merge.mjs <tag> [--resolve] | --continue
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";

export const UPSTREAM_URL = "https://github.com/pingdotgg/t3code.git";
const TRAILER = "Upstream-Commit";

const git = (args, opts = {}) =>
  NodeChildProcess.execFileSync("git", args, { encoding: "utf8", ...opts }).trim();
const tryGit = (args, opts = {}) => {
  const result = NodeChildProcess.spawnSync("git", args, { encoding: "utf8", ...opts });
  return { ok: result.status === 0, status: result.status, out: result.stdout.trim() };
};

export function lastUpstreamCommit(cwd, ref = "HEAD") {
  const values = git(
    [
      "log",
      "-1",
      "--first-parent",
      `--grep=^${TRAILER}: `,
      `--format=%(trailers:key=${TRAILER},valueonly)`,
      ref,
    ],
    { cwd },
  ).split("\n");
  const sha = values.filter(Boolean).at(-1);
  if (!sha) throw new Error(`No ${TRAILER} trailer in ${ref}'s history.`);
  return sha;
}

const fetchCommit = (cwd, url, sha, ref, depth) =>
  git(["fetch", "--quiet", "--no-tags", `--depth=${depth}`, url, ref ? `${ref}:${ref}` : sha], {
    cwd,
  });

function ensureCommit(cwd, url, sha, ref) {
  if (tryGit(["cat-file", "-e", `${sha}^{commit}`], { cwd }).ok) return;
  fetchCommit(cwd, url, sha, ref, 1);
}

// A shallow clone (CI) fetches the tag at depth 1; deepen it until it reaches the base, so the
// merge's upstream parent carries its history back to commits main already holds.
function ensureUpstreamHistory(cwd, url, tag, base, target) {
  const connected = () => tryGit(["merge-base", "--is-ancestor", base, target], { cwd }).ok;
  const shallow = () => git(["rev-parse", "--is-shallow-repository"], { cwd }) === "true";
  for (const depth of [64, 512, 4096]) {
    if (connected() || !shallow()) return;
    fetchCommit(cwd, url, target, `refs/tags/${tag}`, depth);
  }
  if (!connected() && shallow())
    throw new Error(
      `Upstream ${tag} doesn't reach ${base} within 4096 commits of this shallow clone.`,
    );
}

const statePath = (cwd) =>
  NodePath.join(git(["rev-parse", "--git-dir"], { cwd }), "MATTER_UPSTREAM_MERGE");
const message = (tag, target) => `chore: merge upstream ${tag}\n\n${TRAILER}: ${target}\n`;

function commit(cwd, tree, target, tag) {
  return git(["commit-tree", tree, "-p", "HEAD", "-p", target, "-F", "-"], {
    cwd,
    input: message(tag, target),
  });
}

export function mergeUpstream({ cwd = process.cwd(), tag, url = UPSTREAM_URL, resolve = false }) {
  const base = lastUpstreamCommit(cwd);
  ensureCommit(cwd, url, base);
  ensureCommit(cwd, url, `refs/tags/${tag}`, `refs/tags/${tag}`);
  const target = git(["rev-parse", `refs/tags/${tag}^{commit}`], { cwd });
  if (target === base) return { status: "up-to-date", target };
  ensureUpstreamHistory(cwd, url, tag, base, target);

  const merged = tryGit(["merge-tree", "--write-tree", `--merge-base=${base}`, "HEAD", target], {
    cwd,
  });
  const [tree, ...rest] = merged.out.split("\n");
  if (merged.ok) {
    git(["merge", "--ff-only", "--quiet", commit(cwd, tree, target, tag)], { cwd });
    return { status: "merged", target };
  }
  if (merged.status !== 1) throw new Error(`git merge-tree failed:\n${merged.out}`);
  const stages = rest.slice(0, rest.indexOf("") === -1 ? undefined : rest.indexOf(""));
  const files = [...new Set(stages.map((line) => line.split("\t")[1]))];
  if (!resolve) return { status: "conflict", target, files };

  // merge-tree's tree follows renames and holds the conflict markers; read-tree with a base doesn't.
  git(["read-tree", "-m", "-u", "HEAD", tree], { cwd });
  const unstage = files.map((file) => `0 ${"0".repeat(40)}\t${file}\n`).join("");
  git(["update-index", "--index-info"], { cwd, input: unstage + stages.join("\n") + "\n" });
  NodeFS.writeFileSync(statePath(cwd), JSON.stringify({ tag, target }));
  return { status: "resolving", target, files };
}

export function continueMerge({ cwd = process.cwd() }) {
  const path = statePath(cwd);
  if (!NodeFS.existsSync(path)) throw new Error("No upstream merge in progress.");
  if (git(["ls-files", "-u"], { cwd }))
    throw new Error("Resolve and `git add` every conflicted file first.");
  const { tag, target } = JSON.parse(NodeFS.readFileSync(path, "utf8"));
  const sha = commit(cwd, git(["write-tree"], { cwd }), target, tag);
  git(["update-ref", "-m", `upstream merge ${tag}`, "HEAD", sha], { cwd });
  NodeFS.rmSync(path);
  return { status: "merged", target };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { values, positionals } = NodeUtil.parseArgs({
    allowPositionals: true,
    options: { resolve: { type: "boolean" }, continue: { type: "boolean" } },
  });
  try {
    if (values.continue) {
      continueMerge({});
      console.log("Committed the upstream merge.");
    } else {
      const tag = positionals[0];
      if (!tag)
        throw new Error("Usage: node matter/upstream-merge.mjs <tag> [--resolve] | --continue");
      const result = mergeUpstream({ tag, resolve: values.resolve });
      if (result.status === "conflict") {
        console.error(
          `Merging ${tag} conflicts in:\n${result.files.join("\n")}\nRerun with --resolve to fix them by hand.`,
        );
        process.exit(2);
      }
      if (result.status === "resolving") {
        console.error(
          `Conflicts left in:\n${result.files.join("\n")}\nFix them, git add them, then run node matter/upstream-merge.mjs --continue.`,
        );
        process.exit(2);
      }
      console.log(result.status === "merged" ? `Merged ${tag}.` : `Already on ${tag}.`);
    }
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
