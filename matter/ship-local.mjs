#!/usr/bin/env node
// Builds and signs Matter like the nightly workflow, without GitHub; --install swaps it into /Applications.
// Default: the unpacked .app, signed in place with a local Apple Developer identity when present (falling back to ~/.antimatter-signing).
// --dmg adds CI's DMG, zip and manifest; --no-upstream skips the merge; --self-signed forces ~/.antimatter-signing.
// Usage: node matter/ship-local.mjs [--install] [--ref main] [--no-upstream] [--dmg] [--no-reuse] [--self-signed] [--build-root <dir>]

import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";

import { BUILD_ENV, localConnectEnv, nodeSpec } from "./build-env.mjs";
import { nextNightlyVersion } from "./release-helpers.mjs";
import { lastUpstreamCommit, mergeUpstream, UPSTREAM_URL } from "./upstream-merge.mjs";

const { values } = NodeUtil.parseArgs({
  allowNegative: true,
  options: {
    install: { type: "boolean", default: false },
    ref: { type: "string", default: "main" },
    upstream: { type: "boolean", default: true },
    // --no-reuse rebuilds even when the last build had the same inputs.
    reuse: { type: "boolean", default: true },
    dmg: { type: "boolean", default: false },
    "self-signed": { type: "boolean", default: false },
    "build-root": { type: "string" },
    // Seconds between handing off and quitting the live app, so the caller can finish first.
    "quit-delay": { type: "string", default: "20" },
  },
});

const repoRoot = NodePath.resolve(import.meta.dirname, "..");
// Kept between runs so installs and builds stay incremental: git clean below leaves ignored
// files (dist, node_modules and their caches) in place.
const buildRoot = NodePath.resolve(
  values["build-root"] ?? NodePath.join(NodePath.dirname(repoRoot), "matter-ship"),
);
const signingDir = NodePath.join(NodeOS.homedir(), ".antimatter-signing");
const FORK_URL = "https://github.com/current/matter.git";
const BUNDLE_ID = "com.current.antimatter";
const LAUNCHD_LABEL = "com.current.antimatter.ship-install";
const VERIFY_URL = "http://127.0.0.1:3773/.well-known/t3/environment";
const CLEAN_PATH = "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin";

function escapeXml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

function buildLaunchdPlist({ label, programArguments, env, logPath }) {
  const argsXml = programArguments
    .map((arg) => `    <string>${escapeXml(arg)}</string>`)
    .join("\n");
  const envXml = Object.entries(env)
    .map(
      ([key, value]) =>
        `    <key>${escapeXml(key)}</key>\n    <string>${escapeXml(value)}</string>`,
    )
    .join("\n");
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
    '<plist version="1.0">',
    "<dict>",
    "  <key>Label</key>",
    `  <string>${escapeXml(label)}</string>`,
    "  <key>ProgramArguments</key>",
    "  <array>",
    argsXml,
    "  </array>",
    "  <key>RunAtLoad</key>",
    "  <true/>",
    "  <key>KeepAlive</key>",
    "  <false/>",
    "  <key>AbandonProcessGroup</key>",
    "  <true/>",
    "  <key>ProcessType</key>",
    "  <string>Interactive</string>",
    "  <key>StandardOutPath</key>",
    `  <string>${escapeXml(logPath)}</string>`,
    "  <key>StandardErrorPath</key>",
    `  <string>${escapeXml(logPath)}</string>`,
    "  <key>EnvironmentVariables</key>",
    "  <dict>",
    envXml,
    "  </dict>",
    "</dict>",
    "</plist>",
    "",
  ].join("\n");
}

const started = Date.now();
const step = (label) => console.log(`\n▸ ${label} (${Math.round((Date.now() - started) / 1000)}s)`);
const run = (cmd, args, options = {}) =>
  NodeChildProcess.execFileSync(cmd, args, { stdio: "inherit", ...options });
const read = (cmd, args, options = {}) =>
  NodeChildProcess.execFileSync(cmd, args, { encoding: "utf8", ...options }).trim();
const git = (args, options = {}) => run("git", args, { cwd: buildRoot, ...options });
const mise = (args, options = {}) =>
  run("mise", ["exec", nodeSpec(buildRoot), "--", ...args], options);

function nightlyTags(remote) {
  const commits = new Map();
  for (const line of read("git", ["ls-remote", "--tags", remote, "v*-nightly.*"], {
    cwd: repoRoot,
  }).split("\n")) {
    const [sha, ref] = line.split("\t");
    const tag = ref?.split("refs/tags/")[1];
    if (!tag) continue;
    const name = tag.replace(/\^\{\}$/, "");
    if (tag.endsWith("^{}") || !commits.has(name)) commits.set(name, sha);
  }
  return [...commits]
    .map(([tag, sha]) => ({ tag, sha, match: /^v(.+-nightly\.(\d{8}))\.(\d+)$/.exec(tag) }))
    .filter((entry) => entry.match !== null);
}

// One below the version the workflow would publish next, so that release is still an update.
function resolveVersion(upstreamTag) {
  const stable = read("git", ["ls-remote", "--tags", FORK_URL, "v*"], { cwd: repoRoot })
    .split("\n")
    .map((line) => /refs\/tags\/(v\d+\.\d+\.\d+)$/.exec(line)?.[1])
    .filter(Boolean)
    .sort((a, b) => a.localeCompare(b, "en", { numeric: true }))
    .at(-1);
  const latest = nightlyTags(FORK_URL)
    .map(({ tag }) => tag)
    .sort((a, b) => a.localeCompare(b, "en", { numeric: true }))
    .at(-1);
  return nextNightlyVersion(upstreamTag, { latest, stable }).replace(/\d+$/, (next) => next - 1);
}

const mainSha = read("git", ["rev-parse", values.ref], { cwd: repoRoot });
const byNightlyOrder = (a, b) =>
  a.match[2].localeCompare(b.match[2]) || Number(a.match[3]) - Number(b.match[3]);
let upstreamTag;
if (values.upstream) {
  step("Finding the newest upstream nightly");
  upstreamTag = nightlyTags(UPSTREAM_URL).sort(byNightlyOrder).at(-1)?.tag;
  if (!upstreamTag) throw new Error("No upstream nightly tag found.");
} else {
  step(`Finding the upstream nightly ${values.ref} already contains`);
  // The version follows the last upstream nightly merged into the ref, so the next CI
  // release (which merges a newer one) still shows up as an update.
  const merged = lastUpstreamCommit(repoRoot, mainSha);
  upstreamTag = nightlyTags(UPSTREAM_URL).find((entry) => entry.sha === merged)?.tag;
  if (!upstreamTag) {
    throw new Error(
      `${values.ref} last merged upstream ${merged}, which no upstream nightly tag names.`,
    );
  }
}
function findLocalAppleSigningIdentity() {
  let output;
  try {
    output = read("security", ["find-identity", "-v", "-p", "codesigning"]);
  } catch {
    return undefined;
  }
  const identities = [];
  const seen = new Set();
  for (const line of output.split("\n")) {
    const match = /^\s*\d+\)\s+([0-9A-F]{40})\s+"([^"]+)"/.exec(line);
    if (!match) continue;
    const [, sha1, name] = match;
    if (seen.has(sha1)) continue;
    seen.add(sha1);
    identities.push({ sha1, name });
  }
  return (
    identities.find(({ name }) => name.startsWith("Developer ID Application:")) ??
    identities.find(({ name }) => name.startsWith("Apple Development:"))
  );
}

// Local builds prefer an Apple-anchored login-keychain identity so macOS Keychain honors
// "Always Allow" across CDHash changes on rebuild; CI and --self-signed use ~/.antimatter-signing.
function resolveSigningTarget() {
  if (values["self-signed"]) {
    return {
      kind: "self-signed",
      reason: "forced by --self-signed",
    };
  }
  const appleIdentity = findLocalAppleSigningIdentity();
  if (appleIdentity) {
    return {
      kind: "apple",
      sha1: appleIdentity.sha1,
      name: appleIdentity.name,
    };
  }
  return {
    kind: "self-signed",
    reason:
      "no valid Developer ID Application or Apple Development identity found in login keychain",
  };
}

const version = resolveVersion(upstreamTag);
const signingTarget = resolveSigningTarget();
console.log(
  `${values.upstream ? `${upstreamTag} + ` : ""}${values.ref} ${mainSha.slice(0, 12)} → Matter ${version}${values.upstream ? "" : ` (no upstream merge; based on ${upstreamTag})`}`,
);
console.log(
  signingTarget.kind === "apple"
    ? `Signing identity: ${signingTarget.name} (${signingTarget.sha1}, login keychain)`
    : `Signing identity: ~/.antimatter-signing (self-signed; ${signingTarget.reason})`,
);

// The build checkout is reset and cleaned, so never point it at a checkout someone works in.
const mainCheckout = read("git", ["worktree", "list", "--porcelain"], { cwd: repoRoot })
  .split("\n")[0]
  .replace(/^worktree /, "");
const realBuildRoot = NodeFS.existsSync(buildRoot) ? NodeFS.realpathSync(buildRoot) : buildRoot;
if ([repoRoot, mainCheckout].some((dir) => NodeFS.realpathSync(dir) === realBuildRoot)) {
  throw new Error(
    `--build-root ${buildRoot} is a working checkout; pick a dedicated build directory.`,
  );
}

step(`Preparing the build checkout at ${buildRoot}`);
if (!NodeFS.existsSync(NodePath.join(buildRoot, ".git"))) {
  run("git", ["worktree", "add", "--detach", buildRoot, mainSha], { cwd: repoRoot });
}
git(["reset", "--hard", "--quiet"]);
git(["clean", "-fdq", "-e", "node_modules", "-e", ".t3"]);
git(["checkout", "--quiet", "--detach", mainSha]);
if (values.upstream) {
  const merge = mergeUpstream({ cwd: buildRoot, tag: upstreamTag, url: UPSTREAM_URL });
  if (merge.status === "conflict") {
    throw new Error(
      `Merging ${upstreamTag} into ${values.ref} conflicts in:\n${merge.files.join("\n")}\n` +
        `Merge it on main first (node matter/upstream-merge.mjs ${upstreamTag} --resolve), ` +
        `or rerun with --no-upstream to ship ${values.ref} without the newest upstream nightly.`,
    );
  }
}

// pnpm takes several seconds even when nothing changed, so skip it while every input it
// reads (lockfile, workspace, manifests, patches) has the same git blob as the last install.
const installInputs = read(
  "git",
  [
    "ls-files",
    "-s",
    "--",
    "pnpm-lock.yaml",
    "pnpm-workspace.yaml",
    ".pnpmfile.cjs",
    "patches",
    "apps/mobile/deps",
    "apps/web/deps",
    ":(glob)**/package.json",
  ],
  { cwd: buildRoot },
);
const installKey = NodeCrypto.createHash("sha256")
  .update(`${nodeSpec(buildRoot)}\0${installInputs}`)
  .digest("hex");
const installStamp = NodePath.join(buildRoot, "node_modules/.matter-ship-install");
const installed =
  NodeFS.existsSync(NodePath.join(buildRoot, "node_modules/.modules.yaml")) &&
  NodeFS.existsSync(installStamp) &&
  NodeFS.readFileSync(installStamp, "utf8") === installKey;
if (installed) {
  step("Dependencies unchanged since the last install");
} else {
  step("Installing dependencies");
  NodeFS.rmSync(installStamp, { force: true });
  mise(["pnpm", "install", "--frozen-lockfile", "--prefer-offline"], { cwd: buildRoot });
  NodeFS.writeFileSync(installStamp, installKey);
}

const releaseDir = NodePath.join(buildRoot, "release-local");
const buildEnv = { ...BUILD_ENV, ...localConnectEnv() };
// The merged tree, dependencies, version, build config and certificate fully determine the
// signed app, so a build of unchanged inputs (`ship-local`, then `ship-local --install`)
// reuses the last one instead of making it again.
const buildKey = NodeCrypto.createHash("sha256")
  .update(
    JSON.stringify([
      version,
      values.dmg,
      installKey,
      read("git", ["rev-parse", "HEAD^{tree}"], { cwd: buildRoot }),
      buildEnv,
      signingTarget.kind === "apple" ? ["apple", signingTarget.sha1] : ["self-signed"],
      Object.entries(process.env)
        .filter(([key]) => /^(T3CODE_|VITE_|CSC_|APPLE_)/.test(key))
        .sort(),
      ...[
        NodePath.join(buildRoot, ".env"),
        NodePath.join(buildRoot, ".env.local"),
        import.meta.filename,
        ...(signingTarget.kind === "self-signed"
          ? [NodePath.join(signingDir, "antimatter-signing.p12")]
          : []),
      ].map((file) =>
        NodeFS.existsSync(file)
          ? NodeCrypto.createHash("sha256").update(NodeFS.readFileSync(file)).digest("hex")
          : null,
      ),
    ]),
  )
  .digest("hex");
const buildStamp = NodePath.join(releaseDir, ".matter-ship-build");

function findBuiltApp() {
  const appDir = NodePath.join(releaseDir, "mac-arm64");
  const appName = NodeFS.readdirSync(appDir).find((name) => name.endsWith(".app"));
  if (!appName) throw new Error(`No .app in ${appDir}`);
  return NodePath.join(appDir, appName);
}

function reusableBuild() {
  if (!values.reuse || !NodeFS.existsSync(buildStamp)) return undefined;
  if (NodeFS.readFileSync(buildStamp, "utf8") !== buildKey) return undefined;
  if (values.dmg) return { builtApp: undefined };
  try {
    const builtApp = findBuiltApp();
    run("codesign", ["--verify", "--deep", "--strict", builtApp]);
    return { builtApp };
  } catch {
    return undefined;
  }
}

function buildAndSign() {
  NodeFS.rmSync(releaseDir, { recursive: true, force: true });

  step(values.dmg ? "Building the macOS app, DMG and zip" : "Building the macOS app");
  mise(
    [
      "pnpm",
      "run",
      "dist:desktop:artifact",
      "--platform",
      "mac",
      "--target",
      // electron-builder spends minutes compressing a DMG and zip that a local install throws away.
      values.dmg ? "dmg" : "dir",
      "--arch",
      "arm64",
      "--build-version",
      version,
      "--output-dir",
      releaseDir,
    ],
    { cwd: buildRoot, env: { ...process.env, ...buildEnv } },
  );

  let builtApp;
  if (!values.dmg) {
    builtApp = findBuiltApp();
    // electron-builder writes the updater's feed only for dmg and zip targets, so write the
    // same file (as createBuildConfig's publish config) before signing seals Resources.
    const [owner, repo] = BUILD_ENV.T3CODE_DESKTOP_UPDATE_REPOSITORY.split("/");
    NodeFS.writeFileSync(
      NodePath.join(builtApp, "Contents/Resources/app-update.yml"),
      [
        `owner: ${owner}`,
        `repo: ${repo}`,
        "provider: github",
        "releaseType: prerelease",
        "channel: nightly",
        "updaterCacheDirName: t3code-updater",
        "",
      ].join("\n"),
    );
  }

  if (signingTarget.kind === "apple") {
    step(`Signing with ${signingTarget.name} (${signingTarget.sha1})`);
    run(
      "node",
      [
        NodePath.join(buildRoot, "matter/sign-mac-release.mjs"),
        ...(builtApp ? ["--app-path", builtApp] : ["--release-dir", releaseDir]),
        "--identity",
        signingTarget.sha1,
      ],
      { cwd: buildRoot },
    );
    return builtApp;
  }

  step("Signing with the Matter self-signed certificate (~/.antimatter-signing)");
  const keychain = NodePath.join(NodeOS.tmpdir(), `matter-ship-${process.pid}.keychain-db`);
  const keychainPassword = NodeCrypto.randomBytes(16).toString("hex");
  const searchList = read("security", ["list-keychains", "-d", "user"])
    .split("\n")
    .map((line) => line.trim().replaceAll('"', ""))
    .filter(Boolean);
  try {
    run("security", ["create-keychain", "-p", keychainPassword, keychain]);
    run("security", ["set-keychain-settings", "-lut", "21600", keychain]);
    run("security", ["unlock-keychain", "-p", keychainPassword, keychain]);
    const p12Password = NodeFS.readFileSync(
      NodePath.join(signingDir, "p12-password.txt"),
      "utf8",
    ).trim();
    run(
      "security",
      [
        "import",
        NodePath.join(signingDir, "antimatter-signing.p12"),
        "-k",
        keychain,
        "-P",
        p12Password,
        "-T",
        "/usr/bin/codesign",
      ],
      { stdio: "ignore" },
    );
    run(
      "security",
      [
        "set-key-partition-list",
        "-S",
        "apple-tool:,apple:,codesign:",
        "-s",
        "-k",
        keychainPassword,
        keychain,
      ],
      { stdio: "ignore" },
    );
    // codesign finds identities only in keychains on the user search list.
    run("security", ["list-keychains", "-d", "user", "-s", keychain, ...searchList]);
    const identity = /\b([0-9A-F]{40})\b.*Antimatter/.exec(
      read("security", ["find-identity", "-p", "codesigning", keychain]),
    )?.[1];
    if (!identity) throw new Error("The Matter signing identity did not import.");
    run(
      "node",
      [
        NodePath.join(buildRoot, "matter/sign-mac-release.mjs"),
        ...(builtApp ? ["--app-path", builtApp] : ["--release-dir", releaseDir]),
        "--identity",
        identity,
        "--keychain",
        keychain,
      ],
      { cwd: buildRoot },
    );
  } finally {
    run("security", ["list-keychains", "-d", "user", "-s", ...searchList]);
    NodeChildProcess.spawnSync("security", ["delete-keychain", keychain]);
  }
  return builtApp;
}

const reused = reusableBuild();
if (reused) step("Reusing the app last built and signed from these same inputs");
const builtApp = reused ? reused.builtApp : buildAndSign();

step("Checking the signed app");
const stageDir = NodePath.join(buildRoot, "release-local-app");
NodeFS.rmSync(stageDir, { recursive: true, force: true });
let stagedApp = builtApp;
if (!stagedApp) {
  // The zip is what the update button downloads, so check the app it unpacks to.
  const zip = NodeFS.readdirSync(releaseDir).find((name) => name.endsWith(".zip"));
  if (!zip) throw new Error(`No zip in ${releaseDir}`);
  run("ditto", ["-x", "-k", NodePath.join(releaseDir, zip), stageDir]);
  const appName = NodeFS.readdirSync(stageDir).find((name) => name.endsWith(".app"));
  stagedApp = NodePath.join(stageDir, appName);
  run("codesign", ["--verify", "--deep", "--strict", stagedApp]);
}
const plist = (key) =>
  read("/usr/libexec/PlistBuddy", [
    "-c",
    `Print :${key}`,
    NodePath.join(stagedApp, "Contents/Info.plist"),
  ]);
if (plist("CFBundleIdentifier") !== BUNDLE_ID)
  throw new Error(`Unexpected bundle id ${plist("CFBundleIdentifier")}`);
if (!reused) NodeFS.writeFileSync(buildStamp, buildKey);
console.log(
  `${stagedApp}\n${plist("CFBundleName")} ${plist("CFBundleShortVersionString")}, built in ${Math.round((Date.now() - started) / 1000)}s`,
);

if (!values.install) process.exit(0);

step("Handing off the install");
// Copy into buildRoot and launch in a clean gui/<uid> launchd job so quitting the live app
// does not tear down the installer or leak ELECTRON_RUN_AS_NODE / agent env vars into Matter.
const log = NodePath.join(buildRoot, "ship-local-install.log");
const runScriptPath = NodePath.join(buildRoot, "ship-local-install-run.sh");
NodeFS.copyFileSync(NodePath.join(repoRoot, "matter/ship-local-install.sh"), runScriptPath);
NodeFS.chmodSync(runScriptPath, 0o755);

const plistPath = NodePath.join(buildRoot, `${LAUNCHD_LABEL}.plist`);
const baseInstallEnv = {
  HOME: NodeOS.homedir(),
  USER: NodeOS.userInfo().username,
  PATH: CLEAN_PATH,
  QUIT_DELAY: String(values["quit-delay"]),
  LOG_FILE: log,
  VERIFY_URL,
};

let launchedViaLaunchd = false;
// oxlint-disable-next-line t3code/no-global-process-runtime -- Standalone Node script with no Effect runtime.
if (process.platform === "darwin") {
  const uid = process.getuid();
  const domain = `gui/${uid}`;
  const launchdEnv = {
    ...baseInstallEnv,
    PLIST_PATH: plistPath,
    LAUNCHD_LABEL,
  };
  NodeFS.writeFileSync(
    plistPath,
    buildLaunchdPlist({
      label: LAUNCHD_LABEL,
      programArguments: ["/bin/bash", runScriptPath, stagedApp, BUNDLE_ID],
      env: launchdEnv,
      logPath: log,
    }),
    "utf8",
  );
  NodeChildProcess.spawnSync("launchctl", ["bootout", `${domain}/${LAUNCHD_LABEL}`], {
    stdio: "ignore",
  });
  const bootstrap = NodeChildProcess.spawnSync("launchctl", ["bootstrap", domain, plistPath], {
    encoding: "utf8",
  });
  if (bootstrap.status === 0) {
    launchedViaLaunchd = true;
    console.log(
      `Scheduled via launchd (${domain}/${LAUNCHD_LABEL}): Matter quits in ${values["quit-delay"]}s, then reopens as /Applications/Matter.app. Log: ${log}`,
    );
  } else {
    const detail =
      bootstrap.error?.message ||
      bootstrap.stderr?.trim() ||
      bootstrap.stdout?.trim() ||
      `exit status ${bootstrap.status}`;
    console.error(`launchctl bootstrap failed (${detail}); falling back to detached spawn.`);
    NodeFS.rmSync(plistPath, { force: true });
  }
}

if (!launchedViaLaunchd) {
  const logFd = NodeFS.openSync(log, "a");
  try {
    const child = NodeChildProcess.spawn("/bin/bash", [runScriptPath, stagedApp, BUNDLE_ID], {
      detached: true,
      stdio: ["ignore", logFd, logFd],
      env: baseInstallEnv,
    });
    child.unref();
  } finally {
    NodeFS.closeSync(logFd);
  }
  console.log(
    `Scheduled via detached spawn: Matter quits in ${values["quit-delay"]}s, then reopens as /Applications/Matter.app. Log: ${log}`,
  );
}
