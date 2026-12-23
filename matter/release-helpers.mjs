#!/usr/bin/env node
// What matter-nightly.yml works out in code: version numbers, the upstream build to fall back to
// when a merge conflicts, and release notes.
// Usage: node matter/release-helpers.mjs next-nightly <base tag> [--latest <tag>] [--stable <tag>]
//        | fallback-base [previous tag] | database-migration | notes --version <v> --sha <sha> …
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";

const ROOT = NodePath.dirname(import.meta.dirname);
const MAX_HIGHLIGHTS = 8;
/** Commits a reader of release notes can feel, in the order they are listed. */
const HIGHLIGHT_TYPES = ["feat", "fix", "perf"];

const tryGit = (args) => {
  const result = NodeChildProcess.spawnSync("git", args, { cwd: ROOT, encoding: "utf8" });
  return { ok: result.status === 0, out: (result.stdout ?? "").trim() };
};

const NIGHTLY = /^v?(\d+)\.(\d+)\.(\d+)-nightly\.(\d{8})\.(\d+)$/;
const nightlyParts = (tag) => {
  const match = NIGHTLY.exec(tag);
  if (!match) throw new Error(`Not a nightly version: "${tag}".`);
  return match.slice(1).map(Number);
};

function compareParts(a, b) {
  const index = a.findIndex((part, i) => part !== b[i]);
  return index === -1 ? 0 : a[index] - b[index];
}

/**
 * The next nightly: `base`'s upstream version with two more digits on the run number, so 5209
 * becomes 520901. It always sorts after `latest`, also when that release had a newer base, and
 * its version is above `stable`'s, or an installed app would never be offered it.
 */
export function nextNightlyVersion(base, { latest, stable } = {}) {
  const [major, minor, patch, date, run] = nightlyParts(base);
  let core = [major, minor, patch];
  if (stable) {
    const released = stable.replace(/^v/, "").split(".").map(Number);
    if (compareParts(core, released) <= 0) core = [released[0], released[1], released[2] + 1];
  }
  let next = [...core, date, run * 100 + 1];
  if (latest) {
    const last = nightlyParts(latest);
    if (compareParts(next, last) <= 0) next = [...last.slice(0, 4), last[4] + 1];
  }
  return `${next.slice(0, 3).join(".")}-nightly.${next[3]}.${next[4]}`;
}

/**
 * The upstream nightly to build on when the newest one conflicts: the one the last release had,
 * unless main contains a newer one. Merging an older one would take upstream's changes back out.
 */
export const newerBase = (contained, previous) =>
  previous && compareParts(nightlyParts(previous), nightlyParts(contained)) > 0
    ? previous
    : contained;

/** The upstream nightly main last merged, which upstream-merge.mjs names in the subject. */
function containedUpstreamTag() {
  const { out } = tryGit([
    "log",
    "-1",
    "--first-parent",
    "--grep=^Upstream-Commit: ",
    "--format=%s",
  ]);
  const tag = /\bv\S+-nightly\.\d{8}\.\d+/.exec(out)?.[0];
  if (!tag) throw new Error("No upstream merge in main's history names a nightly.");
  return tag;
}

/** The highest database migration this checkout's server knows. */
export function databaseMigration() {
  const directory = NodePath.join(ROOT, "apps/server/src/persistence/Migrations");
  return Math.max(
    ...NodeFS.readdirSync(directory).map((name) => Number(/^(\d+)_\w+\.ts$/.exec(name)?.[1] ?? 0)),
  );
}

const WHATS_NEW = "matter/whats-new";
const WHATS_NEW_NAME = /^matter\/whats-new\/([a-z0-9]+(?:-[a-z0-9]+)*)\.md$/;

/**
 * One `matter/whats-new/<slug>.md`: `title`, `where` (mac, iphone) and `main` between `---` lines,
 * then an optional second line. The app applies the same limits (matterWhatsNew.ts in shared).
 */
export function parseWhatsNew(slug, source, hasPicture) {
  const [, head, body] = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/.exec(source) ?? [];
  if (head === undefined) throw new Error(`${slug}: starts without a --- block.`);
  const fields = Object.fromEntries(
    head.split("\n").map((line) => {
      const at = line.indexOf(":");
      return [line.slice(0, at).trim(), line.slice(at + 1).trim()];
    }),
  );
  const line = body.trim().replace(/\s+/g, " ");
  const where = (fields.where ?? "").split(",").map((place) => place.trim());
  if (!fields.title || fields.title.length > 90) throw new Error(`${slug}: needs a short title.`);
  if (line.length > 200) throw new Error(`${slug}: its second line is over 200 characters.`);
  if (where.some((place) => place !== "mac" && place !== "iphone")) {
    throw new Error(`${slug}: where is mac, iphone or both.`);
  }
  return {
    slug,
    title: fields.title,
    ...(line ? { line } : {}),
    where,
    ...(fields.main === "true" ? { main: true } : {}),
    ...(hasPicture ? { picture: true } : {}),
  };
}

/** The entries added after `since`, newest first. A bad one is left out: it never stops a release. */
function whatsNewSince(since, head) {
  if (!since || !tryGit(["merge-base", "--is-ancestor", since, head]).ok) return [];
  const range = `${since}..${head}`;
  const { ok, out } = tryGit(
    ["log", "--first-parent", "-m", "--diff-filter=A", "--name-only", "--format=", range].concat(
      "--",
      WHATS_NEW,
    ),
  );
  if (!ok) throw new Error(`Could not read what is new up to ${head}.`);
  const has = (path) => tryGit(["cat-file", "-e", `${head}:${path}`]).ok;
  return [...new Set(out.split("\n"))].flatMap((path) => {
    const slug = WHATS_NEW_NAME.exec(path)?.[1];
    if (slug === undefined || !has(path)) return [];
    try {
      const source = tryGit(["show", `${head}:${path}`]).out;
      const picture = ["light", "dark"].every((theme) => has(`${WHATS_NEW}/${slug}-${theme}.webp`));
      return [parseWhatsNew(slug, source, picture)];
    } catch (error) {
      console.error(`::warning::${error.message}`);
      return [];
    }
  });
}

/** Main's own commits after `since`; none when nothing was released before `head`. */
function commitsSince(since, head) {
  if (!since || !tryGit(["merge-base", "--is-ancestor", since, head]).ok) return [];
  const range = `${since}..${head}`;
  const { ok, out } = tryGit(["log", "--first-parent", "--no-merges", "--format=%h %s", range]);
  if (!ok) throw new Error(`Could not read the commits up to ${head}.`);
  return out
    .split("\n")
    .filter((line) => line && !line.includes(" chore: merge upstream "))
    .map((line) => ({
      sha: line.slice(0, line.indexOf(" ")),
      subject: line.slice(line.indexOf(" ") + 1),
    }));
}

/** "fix(web): new threads open" reads as "New threads open". */
const plainSubject = (subject) => {
  const words = subject.replace(/^\w+(?:\([^)]*\))?!?: /, "");
  return words.charAt(0).toUpperCase() + words.slice(1);
};

/**
 * Notes that lead with what Matter changed, which the desktop app shows (releaseNotes.ts). The
 * workflow and matterRelease.ts read the comments at the end back.
 */
/** @param {{ version: string, sha: string, commits: { sha: string, subject: string }[], base: string, previousBase?: string, conflict?: string, upstreamNotes?: string, written?: string, whatsNew?: object[], migration: number }} release */
export function releaseNotes({
  version,
  sha,
  commits,
  base,
  previousBase,
  conflict,
  upstreamNotes,
  written,
  whatsNew = [],
  migration,
}) {
  const link = (tag) => `[${tag}](https://github.com/pingdotgg/t3code/releases/tag/${tag})`;
  const stable = !NIGHTLY.test(version);
  const felt = HIGHLIGHT_TYPES.flatMap((type) =>
    commits.filter(({ subject }) => new RegExp(`^${type}\\b`).test(subject)),
  );
  const more = felt.length - MAX_HIGHLIGHTS;
  const highlights = written
    ? [written.trim()]
    : felt.length > 0
      ? [
          ...felt.slice(0, MAX_HIGHLIGHTS).map(({ subject }) => `- ${plainSubject(subject)}`),
          ...(more > 0 ? ["", `### Plus ${more} more ${more === 1 ? "change" : "changes"}.`] : []),
        ]
      : base && base !== previousBase
        ? [`- Brings in T3 Code ${base.slice(1)}.`]
        : ["- Small changes under the hood."];
  // One outer block: GitHub does not fold a <details> inside another.
  const upstream = upstreamNotes?.replace(
    /<details>\s*<summary>([\s\S]*?)<\/summary>|<\/details>/gi,
    (_, title) => (title === undefined ? "" : `\n#### ${title.trim()}\n`),
  );
  return [
    `## What's new in Matter${stable ? ` ${version.replace(/\.0$/, "")}` : ""}`,
    "",
    ...highlights,
    "",
    "<details>",
    "<summary>Full changelog</summary>",
    "",
    // For the app. Inside the fold, where older apps stop reading, and a code block rather than a
    // comment, which GitHub's release feed drops.
    ...(whatsNew.length > 0
      ? ["```matter-whats-new", JSON.stringify(whatsNew).replaceAll("`", "\\u0060"), "```", ""]
      : []),
    ...commits.map((commit) => `- ${commit.subject} (${commit.sha})`),
    ...(commits.length > 0 ? [""] : []),
    `[Every commit](https://github.com/current/matter/commits/${sha})`,
    ...(upstream && base !== previousBase
      ? ["", `### From T3 Code ${link(base)}`, "", upstream.trim()]
      : []),
    "",
    "</details>",
    "",
    `Built from ${sha.slice(0, 12)} on T3 Code ${link(base)}.${
      conflict
        ? ` T3 Code ${link(conflict)} is not in yet: it conflicts with Matter's changes.`
        : ""
    }`,
    "",
    stable
      ? `<!-- matter-release: ${version} ${sha} -->`
      : `<!-- antimatter-build: ${base} ${sha} -->`,
    `<!-- matter-database-migration: ${migration} -->`,
    "",
  ].join("\n");
}

const readIfPresent = (path) =>
  path && NodeFS.existsSync(path) ? NodeFS.readFileSync(path, "utf8") : undefined;

function run([command, ...args]) {
  const { values, positionals } = NodeUtil.parseArgs({
    args,
    allowPositionals: true,
    options: Object.fromEntries(
      ["latest", "stable", "version", "sha", "since", "previous-base", "base", "conflict"]
        .concat("upstream-notes")
        .map((name) => [name, { type: "string" }]),
    ),
  });
  switch (command) {
    case "next-nightly":
      return nextNightlyVersion(positionals[0], values);
    case "fallback-base":
      return newerBase(containedUpstreamTag(), positionals[0]);
    case "database-migration":
      return String(databaseMigration());
    case "notes":
      return releaseNotes({
        version: values.version,
        sha: values.sha,
        commits: commitsSince(values.since, values.sha),
        base: values.base || containedUpstreamTag(),
        previousBase: values["previous-base"],
        conflict: values.conflict,
        upstreamNotes: readIfPresent(values["upstream-notes"]),
        written: readIfPresent(NodePath.join(ROOT, `matter/release-notes/${values.version}.md`)),
        whatsNew: whatsNewSince(values.since, values.sha),
        migration: databaseMigration(),
      });
    default:
      throw new Error(`Unknown command "${command ?? ""}".`);
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  try {
    console.log(run(process.argv.slice(2)));
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
