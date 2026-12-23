#!/usr/bin/env node
// Shared release helpers for Matter's nightly and stable workflows.
// Commands: next-nightly-version | contained-upstream-tag | validate-stable-version | database-migration | release-notes

import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";

import { UPSTREAM_URL } from "./upstream-merge.mjs";

const DEFAULT_REPO_ROOT = NodePath.resolve(import.meta.dirname, "..");
const MAX_HIGHLIGHT_COMMITS = 8;
const MAX_UPSTREAM_FALLBACK_BULLETS = 6;
const NIGHTLY_TAG_PATTERN = /^v?(.+-nightly\.\d{8})\.(\d+)$/;
const STABLE_VERSION_PATTERN = /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const SUBJECT_UPSTREAM_TAG_PATTERN = /\b(v\d+\.\d+\.\d+-nightly\.\d{8}\.\d+)\b/;

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function tryGit(args, cwd) {
  const result = NodeChildProcess.spawnSync("git", args, { cwd, encoding: "utf8" });
  return {
    ok: result.status === 0,
    status: result.status,
    out: (result.stdout ?? "").trim(),
    err: (result.stderr ?? "").trim(),
  };
}

/**
 * Computes the next Matter nightly version for `upstreamTag` given existing release tags.
 * Appends a two-digit (or wider once >= 100) build suffix to upstream's run number.
 */
export function nextNightlyVersion(upstreamTag, existingTags) {
  const match = NIGHTLY_TAG_PATTERN.exec(upstreamTag.trim());
  if (!match) {
    throw new Error(`Invalid upstream nightly tag "${upstreamTag}".`);
  }
  const [, prefix, run] = match;
  const tagPattern = new RegExp(`^v?${escapeRegExp(prefix)}\\.${escapeRegExp(run)}(\\d{2,})$`);
  let highest = 0;
  for (const rawTag of existingTags) {
    const tag = rawTag.trim();
    if (!tag) continue;
    const found = tagPattern.exec(tag);
    if (!found) continue;
    const num = Number.parseInt(found[1], 10);
    if (Number.isInteger(num) && num > highest) {
      highest = num;
    }
  }
  const next = highest + 1;
  return `${prefix}.${run}${String(next).padStart(2, "0")}`;
}

/** Validates and normalizes a stable semver version (accepts an optional leading "v"). */
export function parseStableVersion(raw) {
  const trimmed = raw.trim();
  const match = STABLE_VERSION_PATTERN.exec(trimmed);
  if (!match) {
    throw new Error(
      `Invalid stable version "${raw}". Expected X.Y.Z without a prerelease or build suffix (for example 1.0.0).`,
    );
  }
  return `${match[1]}.${match[2]}.${match[3]}`;
}

export function parseUpstreamTagFromSubject(subject) {
  return SUBJECT_UPSTREAM_TAG_PATTERN.exec(subject)?.[1] ?? null;
}

function findRemoteNightlyTagForCommit(cwd, upstreamUrl, sha) {
  const listed = tryGit(["ls-remote", "--tags", upstreamUrl, "v*-nightly.*"], cwd);
  if (!listed.ok || !listed.out) return null;
  const commits = new Map();
  for (const line of listed.out.split("\n")) {
    const [commitSha, ref] = line.split("\t");
    const tag = ref?.split("refs/tags/")[1];
    if (!commitSha || !tag) continue;
    const name = tag.replace(/\^\{\}$/, "");
    if (tag.endsWith("^{}") || !commits.has(name)) {
      commits.set(name, commitSha);
    }
  }
  for (const [tag, commitSha] of commits) {
    if (commitSha === sha && NIGHTLY_TAG_PATTERN.test(tag)) {
      return tag;
    }
  }
  return null;
}

/** Finds the last upstream nightly tag already contained in `ref`'s first-parent history. */
export function resolveContainedUpstreamTag({
  cwd = process.cwd(),
  ref = "HEAD",
  upstreamUrl = UPSTREAM_URL,
} = {}) {
  const logged = tryGit(
    [
      "log",
      "-1",
      "--first-parent",
      "--grep=^Upstream-Commit: ",
      "--format=%s%n%(trailers:key=Upstream-Commit,valueonly)",
      ref,
    ],
    cwd,
  );
  if (!logged.ok || !logged.out) {
    throw new Error(`No Upstream-Commit trailer found in ${ref}'s history.`);
  }
  const [subject = "", ...trailerLines] = logged.out.split("\n");
  const upstreamSha = trailerLines
    .map((line) => line.trim())
    .filter(Boolean)
    .at(-1);
  if (!upstreamSha) {
    throw new Error(`No Upstream-Commit trailer value found in ${ref}'s history.`);
  }
  const byRemoteTag = findRemoteNightlyTagForCommit(cwd, upstreamUrl, upstreamSha);
  if (byRemoteTag) return byRemoteTag;
  const fromSubject = parseUpstreamTagFromSubject(subject);
  if (fromSubject) return fromSubject;
  throw new Error(
    `${ref} last merged upstream ${upstreamSha}, which no upstream nightly tag names.`,
  );
}

/** Highest server SQLite migration id in apps/server/src/persistence/Migrations/. */
export function latestDatabaseMigrationId(repoRoot = DEFAULT_REPO_ROOT) {
  const dir = NodePath.join(repoRoot, "apps/server/src/persistence/Migrations");
  let highest = 0;
  for (const entry of NodeFS.readdirSync(dir)) {
    const match = /^(\d+)_\w+\.ts$/.exec(entry);
    if (!match) continue;
    const id = Number.parseInt(match[1], 10);
    if (Number.isInteger(id) && id > highest) {
      highest = id;
    }
  }
  return highest;
}

/** Collects Matter-only commits on the first-parent line since `prevSha` (or recent fallback). */
export function collectMatterCommits({
  cwd = process.cwd(),
  headRef = "HEAD",
  prevSha,
  maxCount = 50,
} = {}) {
  const hasPrev =
    Boolean(prevSha) &&
    tryGit(["cat-file", "-e", `${prevSha}^{commit}`], cwd).ok &&
    tryGit(["merge-base", "--is-ancestor", prevSha, headRef], cwd).ok;
  const args = hasPrev
    ? ["log", "--first-parent", "--no-merges", "--format=%H%x09%s", `${prevSha}..${headRef}`]
    : [
        "log",
        "--first-parent",
        "--no-merges",
        "-n",
        String(maxCount),
        "--format=%H%x09%s",
        headRef,
      ];
  const logged = tryGit(args, cwd);
  if (!logged.ok || !logged.out) return [];
  const commits = [];
  for (const line of logged.out.split("\n")) {
    const tab = line.indexOf("\t");
    if (tab <= 0) continue;
    const sha = line.slice(0, tab).trim();
    const subject = line.slice(tab + 1).trim();
    if (!subject || /^chore: merge upstream\b/i.test(subject)) continue;
    commits.push({ sha, shortSha: sha.slice(0, 10), subject });
  }
  return commits;
}

function flattenNestedDetails(markdown) {
  return markdown
    .replace(
      /<details>\s*<summary>([\s\S]*?)<\/summary>/gi,
      (_, title) => `\n#### ${title.trim()}\n`,
    )
    .replace(/<\/?details>/gi, "")
    .trim();
}

function extractUpstreamSummaryBullets(upstreamBody) {
  if (!upstreamBody) return [];
  const summaryEnd = upstreamBody.search(/<details>\s*<summary>\s*Full changelog\s*<\/summary>/i);
  const section = summaryEnd >= 0 ? upstreamBody.slice(0, summaryEnd) : upstreamBody;
  const bullets = [];
  for (const rawLine of section.split("\n")) {
    const line = rawLine.trim();
    if (/^[-*]\s+/.test(line)) {
      bullets.push(line.replace(/^\*\s+/, "- "));
      if (bullets.length >= MAX_UPSTREAM_FALLBACK_BULLETS) break;
    }
  }
  return bullets;
}

/** Summary stays above `<details><summary>Full changelog</summary>` for releaseNotes.ts. */
export function buildReleaseNotes(options) {
  const {
    channel,
    version,
    mainSha,
    repo = "current/matter",
    upstreamRepo = "pingdotgg/t3code",
    prevTag,
    prevSha,
    upstreamTag,
    prevUpstreamTag,
    conflictedUpstreamTag,
    upstreamBody,
    databaseMigration,
    commits,
  } = options;
  const shortSha = mainSha.slice(0, 12);
  const lines = ["## What's new in Matter", ""];

  if (commits.length > 0) {
    for (const commit of commits.slice(0, MAX_HIGHLIGHT_COMMITS)) {
      lines.push(`- ${commit.subject}`);
    }
    if (commits.length > MAX_HIGHLIGHT_COMMITS) {
      const remaining = commits.length - MAX_HIGHLIGHT_COMMITS;
      lines.push(
        "",
        `### Plus ${remaining} more Matter ${remaining === 1 ? "change" : "changes"}.`,
      );
    }
  } else if (upstreamTag && upstreamTag !== prevUpstreamTag) {
    lines.push(
      `- Synced upstream T3 Code \`${upstreamTag}\` (no Matter-only changes since the previous build).`,
    );
    const upstreamBullets = extractUpstreamSummaryBullets(upstreamBody);
    for (const bullet of upstreamBullets) {
      lines.push(bullet);
    }
  } else {
    lines.push(`- Maintenance build of Matter \`${version}\`.`);
  }

  lines.push("", "<details>", "<summary>Full changelog</summary>", "");

  if (commits.length > 0) {
    lines.push(prevTag ? `### Matter changes since \`${prevTag}\`` : "### Matter changes", "");
    for (const commit of commits) {
      lines.push(`- ${commit.subject} (\`${commit.shortSha}\`)`);
    }
    if (prevSha && prevSha !== mainSha) {
      lines.push(
        "",
        `Compare: https://github.com/${repo}/compare/${prevSha.slice(0, 12)}...${shortSha}`,
      );
    }
    lines.push("");
  }

  if (upstreamTag) {
    const upstreamUrl = `https://github.com/${upstreamRepo}/releases/tag/${upstreamTag}`;
    lines.push(`### Upstream T3 Code ([${upstreamTag}](${upstreamUrl}))`, "");
    if (conflictedUpstreamTag) {
      const conflictedUrl = `https://github.com/${upstreamRepo}/releases/tag/${conflictedUpstreamTag}`;
      lines.push(
        `Merging [${conflictedUpstreamTag}](${conflictedUrl}) conflicted with \`main\`, so this build stays on [${upstreamTag}](${upstreamUrl}) until the conflict issue is resolved.`,
        "",
      );
    }
    const cleanUpstream = upstreamBody ? flattenNestedDetails(upstreamBody) : "";
    if (cleanUpstream && upstreamTag !== prevUpstreamTag) {
      lines.push(cleanUpstream, "");
    } else if (!conflictedUpstreamTag) {
      lines.push(`Based on upstream [${upstreamTag}](${upstreamUrl}).`, "");
    }
  }

  lines.push("</details>", "", "---");

  if (channel === "stable") {
    const upstreamPart = upstreamTag
      ? ` (upstream [${upstreamTag}](https://github.com/${upstreamRepo}/releases/tag/${upstreamTag}))`
      : "";
    lines.push(`Matter ${version} built from \`${shortSha}\`${upstreamPart}.`);
  } else if (conflictedUpstreamTag && upstreamTag) {
    lines.push(
      `Matter build of main at ${shortSha} on upstream [${upstreamTag}](https://github.com/${upstreamRepo}/releases/tag/${upstreamTag}) (upstream [${conflictedUpstreamTag}](https://github.com/${upstreamRepo}/releases/tag/${conflictedUpstreamTag}) had merge conflicts).`,
    );
  } else if (upstreamTag) {
    lines.push(
      `Matter build of upstream [${upstreamTag}](https://github.com/${upstreamRepo}/releases/tag/${upstreamTag}) with main at ${shortSha}.`,
    );
  } else {
    lines.push(`Matter build with main at ${shortSha}.`);
  }

  const markers = [];
  if (channel === "nightly" && upstreamTag) {
    markers.push(`<!-- antimatter-build: ${upstreamTag} ${mainSha} -->`);
  } else if (channel === "stable") {
    markers.push(`<!-- matter-release: ${version} ${mainSha} -->`);
  }
  if (databaseMigration !== undefined) {
    markers.push(`<!-- matter-database-migration: ${databaseMigration} -->`);
  }
  if (markers.length > 0) {
    lines.push("", ...markers);
  }
  lines.push("");

  return lines.join("\n");
}

function runCli() {
  const [command, ...rest] = process.argv.slice(2);
  if (command === "next-nightly-version") {
    const upstreamTag = rest[0];
    if (!upstreamTag) {
      throw new Error("Usage: next-nightly-version <upstream-tag>");
    }
    const stdin = NodeFS.readFileSync(0, "utf8");
    const tags = stdin.split(/\r?\n/).filter(Boolean);
    console.log(nextNightlyVersion(upstreamTag, tags));
    return;
  }

  if (command === "contained-upstream-tag") {
    const { values } = NodeUtil.parseArgs({
      args: rest,
      options: { ref: { type: "string", default: "HEAD" } },
    });
    console.log(resolveContainedUpstreamTag({ ref: values.ref }));
    return;
  }

  if (command === "validate-stable-version") {
    const raw = rest[0];
    if (!raw) {
      throw new Error("Usage: validate-stable-version <version>");
    }
    console.log(parseStableVersion(raw));
    return;
  }

  if (command === "database-migration") {
    console.log(String(latestDatabaseMigrationId()));
    return;
  }

  if (command === "release-notes") {
    const { values } = NodeUtil.parseArgs({
      args: rest,
      options: {
        channel: { type: "string" },
        version: { type: "string" },
        "main-sha": { type: "string" },
        repo: { type: "string", default: "current/matter" },
        "upstream-repo": { type: "string", default: "pingdotgg/t3code" },
        "prev-tag": { type: "string" },
        "prev-sha": { type: "string" },
        "upstream-tag": { type: "string" },
        "prev-upstream-tag": { type: "string" },
        "conflicted-upstream-tag": { type: "string" },
        "upstream-body-file": { type: "string" },
        "database-migration": { type: "string" },
        "head-ref": { type: "string", default: "HEAD" },
        output: { type: "string" },
      },
    });
    if (values.channel !== "nightly" && values.channel !== "stable") {
      throw new Error('--channel must be "nightly" or "stable"');
    }
    if (!values.version || !values["main-sha"]) {
      throw new Error("--version and --main-sha are required");
    }
    const upstreamBody =
      values["upstream-body-file"] && NodeFS.existsSync(values["upstream-body-file"])
        ? NodeFS.readFileSync(values["upstream-body-file"], "utf8")
        : undefined;
    const databaseMigration = values["database-migration"]
      ? Number.parseInt(values["database-migration"], 10)
      : latestDatabaseMigrationId();
    const commits = collectMatterCommits({
      headRef: values["head-ref"],
      prevSha: values["prev-sha"] || undefined,
    });
    const notes = buildReleaseNotes({
      channel: values.channel,
      version: values.version,
      mainSha: values["main-sha"],
      repo: values.repo,
      upstreamRepo: values["upstream-repo"],
      prevTag: values["prev-tag"] || undefined,
      prevSha: values["prev-sha"] || undefined,
      upstreamTag: values["upstream-tag"] || undefined,
      prevUpstreamTag: values["prev-upstream-tag"] || undefined,
      conflictedUpstreamTag: values["conflicted-upstream-tag"] || undefined,
      upstreamBody,
      databaseMigration: Number.isInteger(databaseMigration) ? databaseMigration : undefined,
      commits,
    });
    if (values.output) {
      NodeFS.writeFileSync(values.output, notes, "utf8");
    } else {
      process.stdout.write(notes);
    }
    return;
  }

  throw new Error(
    `Unknown command "${command ?? ""}". Expected next-nightly-version | contained-upstream-tag | validate-stable-version | database-migration | release-notes.`,
  );
}

if (import.meta.url === `file://${process.argv[1]}`) {
  try {
    runCli();
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}
