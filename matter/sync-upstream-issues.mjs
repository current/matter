#!/usr/bin/env node
// Fetches all open issues and pull requests from pingdotgg/t3code and writes
// a read-only, paged GitHub Markdown index into an empty output directory.
// Usage: GITHUB_TOKEN=... node matter/sync-upstream-issues.mjs <output-dir>

import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import * as NodeUtil from "node:util";

export const UPSTREAM_REPO = "pingdotgg/t3code";
const API_BASE = `https://api.github.com/repos/${UPSTREAM_REPO}/issues`;
const WEB_BASE = `https://github.com/${UPSTREAM_REPO}`;
const PER_PAGE = 100;
const PAGE_SIZE = 100;
const MAX_PAGES = 250;
const MAX_ATTEMPTS = 4;
const REQUEST_TIMEOUT_MS = 30_000;

const ESCAPE_MAP = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
  "|": "&#124;",
  "[": "&#91;",
  "]": "&#93;",
  "`": "&#96;",
  "*": "&#42;",
  _: "&#95;",
  "~": "&#126;",
  "\\": "&#92;",
  "@": "&#64;",
};

const ESCAPE_RE = /[&<>"'|[\]`*_~\\@]/g;
const CONTROL_AND_SPACE_RE = /[\u0000-\u0020\u007F]+/g;
const VALID_LOGIN_RE = /^[a-zA-Z0-9](?:[a-zA-Z0-9-]*[a-zA-Z0-9])?$/;
const VALID_PROFILE_PATH_RE = /^\/(?:apps\/)?[a-zA-Z0-9-]+$/;
const VALID_AVATAR_PATH_RE = /^\/(?:u|in)\/\d+$/;
const VALID_API_ISSUES_PATH_RE = new RegExp(
  `^(?:/repos/${UPSTREAM_REPO}/issues|/repositories/\\d+/issues)$`,
);

export function escapeMarkdownText(value) {
  if (typeof value !== "string") return "";
  const normalized = value.replace(CONTROL_AND_SPACE_RE, " ").trim();
  return normalized.replace(ESCAPE_RE, (ch) => ESCAPE_MAP[ch]);
}

export function validateAvatarUrl(user) {
  if (user && Number.isSafeInteger(user.id) && user.id > 0) {
    return `https://avatars.githubusercontent.com/u/${user.id}?s=48`;
  }
  if (typeof user?.avatar_url === "string") {
    try {
      const url = new URL(user.avatar_url);
      if (
        url.origin === "https://avatars.githubusercontent.com" &&
        VALID_AVATAR_PATH_RE.test(url.pathname)
      ) {
        return `https://avatars.githubusercontent.com${url.pathname}?s=48`;
      }
    } catch {
      return null;
    }
  }
  return null;
}

export function validateProfileUrl(user, login) {
  if (typeof user?.html_url === "string") {
    try {
      const url = new URL(user.html_url);
      if (
        url.origin === "https://github.com" &&
        url.search === "" &&
        url.hash === "" &&
        VALID_PROFILE_PATH_RE.test(url.pathname)
      ) {
        return `https://github.com${url.pathname}`;
      }
    } catch {
      // fall through to login-derived URL
    }
  }
  if (VALID_LOGIN_RE.test(login)) {
    return `https://github.com/${login}`;
  }
  return null;
}

export function parseLinkHeader(header) {
  const links = {};
  if (!header) return links;
  for (const part of header.split(",")) {
    const match = part.match(/<([^>]+)>\s*;\s*rel="([^"]+)"/);
    if (match) links[match[2]] = match[1];
  }
  return links;
}

function validateNextApiUrl(rawUrl) {
  let url;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new Error(`Invalid pagination URL from GitHub Link header: ${rawUrl}`);
  }
  if (url.origin !== "https://api.github.com" || !VALID_API_ISSUES_PATH_RE.test(url.pathname)) {
    throw new Error(`Unexpected pagination URL from GitHub Link header: ${rawUrl}`);
  }
  return url.toString();
}

function parsePageNumber(rawUrl) {
  try {
    const page = Number(new URL(rawUrl).searchParams.get("page"));
    return Number.isSafeInteger(page) && page > 0 ? page : null;
  } catch {
    return null;
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function retryDelayMs(response, attempt) {
  const retryAfter = Number(response?.headers.get("retry-after"));
  if (Number.isFinite(retryAfter) && retryAfter > 0 && retryAfter <= 60) {
    return retryAfter * 1000;
  }
  return Math.min(1000 * 2 ** (attempt - 1), 15_000);
}

async function fetchPage(url, token, pageIndex) {
  let lastError;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    try {
      const response = await fetch(url, {
        headers: {
          Accept: "application/vnd.github+json",
          Authorization: `Bearer ${token}`,
          "User-Agent": "current-matter-upstream-issues-sync",
          "X-GitHub-Api-Version": "2022-11-28",
        },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });

      if (response.ok) {
        const data = await response.json();
        if (!Array.isArray(data)) {
          throw new Error(`Expected array response on page ${pageIndex}.`);
        }
        return { data, linkHeader: response.headers.get("link") };
      }

      const retryable =
        response.status === 429 ||
        response.status === 500 ||
        response.status === 502 ||
        response.status === 503 ||
        response.status === 504;

      const bodySnippet = (await response.text()).slice(0, 300);
      lastError = new Error(
        `GitHub API returned HTTP ${response.status} on page ${pageIndex}: ${bodySnippet}`,
      );

      if (!retryable || attempt === MAX_ATTEMPTS) {
        throw lastError;
      }
      await sleep(retryDelayMs(response, attempt));
    } catch (error) {
      lastError = error;
      const isAbortOrNetwork =
        error?.name === "TimeoutError" ||
        error?.name === "AbortError" ||
        error instanceof TypeError;
      if (!isAbortOrNetwork || attempt === MAX_ATTEMPTS) {
        throw error;
      }
      await sleep(retryDelayMs(null, attempt));
    }
  }
  throw lastError;
}

export async function fetchAllOpenIssues(token) {
  const byNumber = new Map();
  const seenUrls = new Set();
  let nextUrl = `${API_BASE}?state=open&per_page=${PER_PAGE}&sort=created&direction=desc`;
  let pagesFetched = 0;
  let expectedLastPage = null;

  while (nextUrl) {
    if (pagesFetched >= MAX_PAGES) {
      throw new Error(
        `Incomplete fetch: reached ${MAX_PAGES} pages with additional pages still advertised.`,
      );
    }
    if (seenUrls.has(nextUrl)) {
      throw new Error(`Incomplete fetch: pagination loop detected at ${nextUrl}`);
    }
    seenUrls.add(nextUrl);
    pagesFetched += 1;

    const { data, linkHeader } = await fetchPage(nextUrl, token, pagesFetched);
    const links = parseLinkHeader(linkHeader);

    if (expectedLastPage === null && links.last) {
      expectedLastPage = parsePageNumber(links.last);
    }

    for (const item of data) {
      if (!item || !Number.isSafeInteger(item.number) || item.number <= 0) {
        throw new Error(`Malformed issue record on page ${pagesFetched}: missing valid number.`);
      }
      if (typeof item.title !== "string") {
        throw new Error(
          `Malformed issue record #${item.number} on page ${pagesFetched}: missing title.`,
        );
      }
      if (!byNumber.has(item.number)) {
        const login =
          typeof item.user?.login === "string" && item.user.login.trim().length > 0
            ? item.user.login.trim()
            : "ghost";
        const updatedAt =
          typeof item.updated_at === "string" && /^\d{4}-\d{2}-\d{2}/.test(item.updated_at)
            ? item.updated_at.slice(0, 10)
            : "";
        byNumber.set(item.number, {
          number: item.number,
          title: item.title,
          isPr: Boolean(item.pull_request),
          updatedAt,
          author: {
            login,
            profileUrl: validateProfileUrl(item.user, login),
            avatarUrl: validateAvatarUrl(item.user),
          },
        });
      }
    }

    nextUrl = links.next ? validateNextApiUrl(links.next) : null;
  }

  if (expectedLastPage !== null && expectedLastPage > 1 && pagesFetched < expectedLastPage - 2) {
    throw new Error(
      `Incomplete fetch: fetched ${pagesFetched} pages, expected ~${expectedLastPage} from Link rel="last".`,
    );
  }

  const issues = [];
  const prs = [];
  for (const record of byNumber.values()) {
    if (record.isPr) prs.push(record);
    else issues.push(record);
  }
  issues.sort((a, b) => b.number - a.number);
  prs.sort((a, b) => b.number - a.number);

  return { issues, prs, pagesFetched };
}

function pageFilename(pageNumber, totalPages) {
  const width = Math.max(3, String(totalPages).length);
  return `page-${String(pageNumber).padStart(width, "0")}.md`;
}

function formatNumber(n) {
  return n.toLocaleString("en-US");
}

function chunk(items, size) {
  const pages = [];
  for (let i = 0; i < items.length; i += size) {
    pages.push(items.slice(i, i + size));
  }
  return pages;
}

function renderAuthorCell(author) {
  const safeLogin = escapeMarkdownText(author.login) || "ghost";
  const namePart = author.profileUrl ? `[${safeLogin}](${author.profileUrl})` : safeLogin;
  if (!author.avatarUrl) return namePart;
  return `<img src="${author.avatarUrl}" width="20" height="20" alt=""> ${namePart}`;
}

function renderRow(record) {
  const url = record.isPr
    ? `${WEB_BASE}/pull/${record.number}`
    : `${WEB_BASE}/issues/${record.number}`;
  const safeTitle = escapeMarkdownText(record.title) || "(untitled)";
  const authorCell = renderAuthorCell(record.author);
  return `| [#${record.number}](${url}) | [${safeTitle}](${url}) | ${authorCell} | ${record.updatedAt} |`;
}

function renderNavBar(pageNumber, totalPages, searchUrl) {
  const parts = ["[Index](../README.md)"];
  if (pageNumber > 1) {
    parts.push(`[← Page ${pageNumber - 1}](./${pageFilename(pageNumber - 1, totalPages)})`);
  }
  if (pageNumber < totalPages) {
    parts.push(`[Page ${pageNumber + 1} →](./${pageFilename(pageNumber + 1, totalPages)})`);
  }
  if (searchUrl) {
    parts.push(`[Search on GitHub](${searchUrl})`);
  }
  return parts.join(" · ");
}

function renderPage({ kindLabel, pageNumber, totalPages, records, searchUrl }) {
  const topNav = renderNavBar(pageNumber, totalPages, searchUrl);
  const bottomNav = renderNavBar(pageNumber, totalPages, null);
  const lines = [
    `# ${kindLabel} — Page ${pageNumber} of ${totalPages}`,
    "",
    topNav,
    "",
    "| # | Title | Author | Updated |",
    "| --- | --- | --- | --- |",
    ...records.map(renderRow),
    "",
    bottomNav,
    "",
  ];
  return lines.join("\n");
}

function renderIndexSection(title, dirName, pages) {
  const lines = [`## ${title}`, ""];
  if (pages.length === 0) {
    lines.push("None open.", "");
    return lines.join("\n");
  }
  lines.push("| Page | Range | Count |", "| --- | --- | --- |");
  for (let i = 0; i < pages.length; i += 1) {
    const pageNumber = i + 1;
    const records = pages[i];
    const first = records[0].number;
    const last = records[records.length - 1].number;
    const range = first === last ? `#${first}` : `#${first} – #${last}`;
    const file = `./${dirName}/${pageFilename(pageNumber, pages.length)}`;
    lines.push(`| [Page ${pageNumber}](${file}) | ${range} | ${records.length} |`);
  }
  lines.push("");
  return lines.join("\n");
}

export function renderSnapshot({ issues, prs, syncedAt = new Date() }) {
  const issuePages = chunk(issues, PAGE_SIZE);
  const prPages = chunk(prs, PAGE_SIZE);
  const syncedLabel = syncedAt.toISOString().replace("T", " ").slice(0, 16) + " UTC";

  const issuesSearchUrl = `${WEB_BASE}/issues?q=is%3Aissue+is%3Aopen`;
  const prsSearchUrl = `${WEB_BASE}/pulls?q=is%3Apr+is%3Aopen`;

  const readme = [
    `# Upstream Issues & Pull Requests (${UPSTREAM_REPO})`,
    "",
    `Read-only, automatically refreshed index of open issues and pull requests from [${UPSTREAM_REPO}](${WEB_BASE}).`,
    "",
    `- **Last synced:** ${syncedLabel}`,
    `- **Open issues:** ${formatNumber(issues.length)} (${issuePages.length} ${issuePages.length === 1 ? "page" : "pages"})`,
    `- **Open pull requests:** ${formatNumber(prs.length)} (${prPages.length} ${prPages.length === 1 ? "page" : "pages"})`,
    "",
    "## Search on GitHub",
    "",
    `- [Search open issues](${issuesSearchUrl})`,
    `- [Search open pull requests](${prsSearchUrl})`,
    `- [Search all open issues & pull requests](${WEB_BASE}/issues?q=is%3Aopen)`,
    `- [Recently updated issues](${WEB_BASE}/issues?q=is%3Aissue+is%3Aopen+sort%3Aupdated-desc)`,
    `- [Recently updated pull requests](${WEB_BASE}/pulls?q=is%3Apr+is%3Aopen+sort%3Aupdated-desc)`,
    "",
    renderIndexSection("Open Issues", "issues", issuePages),
    renderIndexSection("Open Pull Requests", "prs", prPages),
  ].join("\n");

  const files = new Map();
  files.set("README.md", readme);

  for (let i = 0; i < issuePages.length; i += 1) {
    const pageNumber = i + 1;
    files.set(
      NodePath.join("issues", pageFilename(pageNumber, issuePages.length)),
      renderPage({
        kindLabel: "Open Issues",
        pageNumber,
        totalPages: issuePages.length,
        records: issuePages[i],
        searchUrl: issuesSearchUrl,
      }),
    );
  }

  for (let i = 0; i < prPages.length; i += 1) {
    const pageNumber = i + 1;
    files.set(
      NodePath.join("prs", pageFilename(pageNumber, prPages.length)),
      renderPage({
        kindLabel: "Open Pull Requests",
        pageNumber,
        totalPages: prPages.length,
        records: prPages[i],
        searchUrl: prsSearchUrl,
      }),
    );
  }

  return files;
}

function assertEmptyOrMissingDir(outDir) {
  if (!NodeFS.existsSync(outDir)) return;
  const stat = NodeFS.statSync(outDir);
  if (!stat.isDirectory()) {
    throw new Error(`Output path exists and is not a directory: ${outDir}`);
  }
  if (NodeFS.readdirSync(outDir).length > 0) {
    throw new Error(`Output directory must be empty: ${outDir}`);
  }
}

export function writeSnapshot(outDir, files) {
  assertEmptyOrMissingDir(outDir);
  NodeFS.mkdirSync(outDir, { recursive: true });
  for (const [relativePath, content] of files) {
    const fullPath = NodePath.join(outDir, relativePath);
    NodeFS.mkdirSync(NodePath.dirname(fullPath), { recursive: true });
    NodeFS.writeFileSync(fullPath, content, "utf8");
  }
}

async function main() {
  const { values, positionals } = NodeUtil.parseArgs({
    allowPositionals: true,
    options: {
      out: { type: "string", short: "o" },
    },
  });

  const outArg = values.out ?? positionals[0];
  if (!outArg) {
    throw new Error("Usage: GITHUB_TOKEN=... node matter/sync-upstream-issues.mjs <empty-out-dir>");
  }

  const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN;
  if (!token) {
    throw new Error("GITHUB_TOKEN environment variable is required.");
  }

  const outDir = NodePath.resolve(outArg);
  assertEmptyOrMissingDir(outDir);

  const { issues, prs, pagesFetched } = await fetchAllOpenIssues(token);
  const files = renderSnapshot({ issues, prs });
  writeSnapshot(outDir, files);

  console.log(
    `Synced ${issues.length} open issues and ${prs.length} open pull requests across ${pagesFetched} API pages into ${outDir} (${files.size} files).`,
  );
}

if (
  process.argv[1] &&
  import.meta.url === NodeURL.pathToFileURL(NodePath.resolve(process.argv[1])).href
) {
  main().catch((error) => {
    console.error(error?.message || error);
    process.exit(1);
  });
}
