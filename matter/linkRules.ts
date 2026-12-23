import {
  MATTER_BUILD_GUIDE_URL,
  MATTER_LICENSE_PAGE_URL,
  MATTER_LINUX_INSTALL_GUIDE_URL,
  MATTER_PRIVACY_PAGE_URL,
  MATTER_REPOSITORY,
  MATTER_REPOSITORY_URL,
  MATTER_SECURITY_PAGE_URL,
} from "../packages/shared/src/matterLinks.ts";

/**
 * Upstream links and commands that would send a Matter user to T3 Code, rewritten at build time by
 * `rebrandCopy` for every client and the server. `npx t3` and the t3.codes install scripts fetch
 * T3 Code, and Matter publishes no separate `t3` download, so that advice changes with them.
 * A backtick may be escaped: the same rule reads source text and translation catalogs.
 */
const LINK_RULES: ReadonlyArray<readonly [RegExp, string]> = [
  [
    /https:\/\/github\.com\/pingdotgg\/t3code\/blob\/main\/docs\//g,
    `${MATTER_REPOSITORY_URL}/blob/main/docs/`,
  ],
  [
    /https:\/\/t3\.codes\/docs\/custom-frontends/g,
    `${MATTER_REPOSITORY_URL}/blob/main/docs/user/custom-frontends.md`,
  ],
  [
    /https:\/\/t3\.codes\/terms-of-service#liability/g,
    `${MATTER_REPOSITORY_URL}/blob/main/LICENSE`,
  ],
  [/https:\/\/t3\.codes\/(?:legal|privacy-policy)\b/g, MATTER_PRIVACY_PAGE_URL],
  [/https:\/\/t3\.codes\/security-policy\b/g, MATTER_SECURITY_PAGE_URL],
  [/https:\/\/t3\.codes\/terms-of-service\b/g, MATTER_LICENSE_PAGE_URL],
  [/\bnoreply@t3\.codes\b/g, "noreply@matter.invalid"],
  [/\baccess to pingdotgg\/t3code\b/g, `access to ${MATTER_REPOSITORY}`],
  [
    /install this exact CLI: (\\?`)curl -fsSL https:\/\/t3\.codes\/install\.sh \| T3CODE_VERSION=(\$\{version\}) sh\1\./g,
    `install Matter $2 (on Linux: ${MATTER_LINUX_INSTALL_GUIDE_URL}).`,
  ],
  [/ \(the installer's default path\)/g, ""],
  [
    / Use (\\?`)\$\{script\}\1, or Settings in the desktop app\./g,
    " Use Settings in the desktop app.",
  ],
  [/\bKeep using npx t3\./g, "Move Matter to a path without them."],
  [
    /\bIf this host cannot reach it, install t3 %s on it with https:\/\/t3\.codes\/install\.sh \(T3CODE_VERSION=%s; T3CODE_RELEASE_BASE_URL selects a mirror\)\./g,
    `Matter publishes no t3 download for remote hosts. Build Matter %s on this host (${MATTER_BUILD_GUIDE_URL}) and pair with it, or serve t3 %s from a mirror with T3CODE_RELEASE_BASE_URL.`,
  ],
  [
    /\bNo release archive was found for t3@(\$\{targetVersion\})\. If it's behind auth, run (\\?`)\$\{retryCommand\}\2\./g,
    "Matter publishes no separate t3@$1 download. Update the Matter app, or update the checkout this server was built from and build it again.",
  ],
  [
    /\b([Uu])se (\\?`)npx t3@latest\2 if (\\?`)t3\3 is (?:missing or outdated|not installed or is outdated)/g,
    "$1se the $2t3$2 that comes with Matter",
  ],
  [/ \(\\?`npm uninstall -g t3\\?`, or delete the checkout\)/g, ""],
  [
    /\bit was installed by npm or built from source\. Remove it the same way\b/g,
    "it was built from source. To remove it, delete the checkout",
  ],
  [/\bnpx t3(?:@(?:latest|\$\{[\w.]+\}))?(?= )/g, "t3"],
];

export const rebrandLinks = (text: string): string =>
  LINK_RULES.reduce((result, [pattern, replacement]) => result.replace(pattern, replacement), text);
