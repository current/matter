// The GitHub side of matter/land.mjs: a branch's pull request, opened beside the checks.
// GitHub marks it merged by itself once its head commit is on main, so nothing here merges.
// Run as a script, it deletes a landed branch once GitHub shows its pull request as merged.

import * as NodeChildProcess from "node:child_process";
import * as NodeTimersPromises from "node:timers/promises";
import * as NodeURL from "node:url";

const COMMAND_LIMIT_MS = 30_000;
const CLEANUP_LIMIT_MS = 90_000;

/** Owner and name from a GitHub remote URL, or null for any other remote. */
export function parseGitHubRepo(url) {
  const match = /github\.com[:/]([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/.exec(url);
  return match ? { owner: match[1], slug: `${match[1]}/${match[2]}` } : null;
}

/** Title and body from the branch's commits, oldest first. */
export function describeCommits(commits, verification) {
  const sections = commits.map(({ subject, body }) => {
    const text = body
      .split("\n")
      .filter((line) => !/^(co-authored-by|claude-session):|generated with .*claude/i.test(line))
      .join("\n")
      .trim();
    return commits.length === 1 ? text : `**${subject}**\n\n${text}`.trim();
  });
  return {
    title: commits[0].subject,
    body: [...sections, `Verification: ${verification}`].filter(Boolean).join("\n\n"),
  };
}

// Its own process group, so stopping a slow push also stops the helpers git started.
function exec(cmd, args, { cwd, signal }) {
  return new Promise((resolve, reject) => {
    const limit = AbortSignal.any([
      AbortSignal.timeout(COMMAND_LIMIT_MS),
      ...(signal ? [signal] : []),
    ]);
    const name = `${cmd} ${args[0]}`;
    if (limit.aborted) return reject(new Error(`${name} was not started in time`));
    const child = NodeChildProcess.spawn(cmd, args, {
      cwd,
      detached: true,
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GH_PROMPT_DISABLED: "1" },
    });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8").on("data", (chunk) => (stdout += chunk));
    child.stderr.setEncoding("utf8").on("data", (chunk) => (stderr += chunk));
    const stop = () => {
      try {
        if (child.pid) process.kill(-child.pid, "SIGKILL");
      } catch {
        // Already gone.
      }
      reject(new Error(`${name} took too long`));
    };
    limit.addEventListener("abort", stop, { once: true });
    child.on("error", (error) => {
      limit.removeEventListener("abort", stop);
      reject(error);
    });
    child.on("close", (code) => {
      limit.removeEventListener("abort", stop);
      if (code === 0) resolve(stdout);
      else reject(new Error(`${name} failed: ${(stderr || stdout).trim()}`));
    });
  });
}

const ghJson = async (args, context) => JSON.parse(await exec("gh", ["api", ...args], context));

/** Pushes `sha` to the branch and leaves it with an open pull request whose head is `sha`. */
export async function syncPullRequest({ repo, branch, sha, draft, text, newText, ...context }) {
  const ref = `refs/heads/${branch}`;
  const query = `state=open&base=main&head=${encodeURIComponent(`${repo.owner}:${branch}`)}`;
  const [, [existing]] = await Promise.all([
    exec(
      "git",
      ["push", `--force-with-lease=${ref}`, "--force-if-includes", "origin", `${sha}:${ref}`],
      context,
    ),
    ghJson([`repos/${repo.slug}/pulls?${query}`], context),
  ]);
  if (!existing) {
    const fields = ["-f", `title=${text.title}`, "-f", `body=${text.body}`];
    const created = await ghJson(
      [
        `repos/${repo.slug}/pulls`,
        ...fields,
        "-f",
        "base=main",
        "-f",
        `head=${branch}`,
        "-F",
        `draft=${draft}`,
      ],
      context,
    );
    return { number: created.number, url: created.html_url };
  }

  const path = `repos/${repo.slug}/pulls/${existing.number}`;
  const fields = Object.entries(newText).flatMap(([key, value]) => ["-f", `${key}=${value}`]);
  const waitForHead = async () => {
    let head = existing.head.sha;
    while (head !== sha) {
      head = (await ghJson([path], context)).head.sha;
      if (head !== sha)
        await NodeTimersPromises.setTimeout(300, undefined, { signal: context.signal });
    }
  };
  await Promise.all([
    waitForHead(),
    fields.length > 0 && ghJson(["--method", "PATCH", path, ...fields], context),
    existing.draft &&
      !draft &&
      exec("gh", ["pr", "ready", String(existing.number), "--repo", repo.slug], context),
  ]);
  return { number: existing.number, url: existing.html_url };
}

/** Leaves a short-lived process behind, so the landing itself never waits for GitHub. */
export function deleteBranchOnceMerged({ repo, branch, sha, number, cwd }) {
  NodeChildProcess.spawn(
    process.execPath,
    [NodeURL.fileURLToPath(import.meta.url), repo.slug, String(number), branch, sha],
    { cwd, detached: true, stdio: "ignore" },
  ).unref();
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [slug, number, branch, sha] = process.argv.slice(2);
  const signal = AbortSignal.timeout(CLEANUP_LIMIT_MS);
  const context = { cwd: process.cwd(), signal };
  while (!signal.aborted) {
    const pull = await ghJson([`repos/${slug}/pulls/${number}`], context).catch(() => null);
    if (pull?.merged) {
      const ref = `refs/heads/${branch}`;
      await exec("git", ["push", `--force-with-lease=${ref}:${sha}`, "origin", `:${ref}`], context);
      break;
    }
    await NodeTimersPromises.setTimeout(2_000);
  }
}
