#!/usr/bin/env node
// Keeps the installed Matter's web UI on origin/main: a launchd job builds each new web commit,
// checks it in a headless browser and serves it, so Cmd+R shows what landed (matter/liveUi.ts).
// matter/live-ui.mjs prototypes take over while they run.
// Usage: node matter/live-main.mjs start | stop | status | rollback | check <dist>

import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeHttp from "node:http";
import * as NodeModule from "node:module";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeTimersPromises from "node:timers/promises";
import * as NodeURL from "node:url";
import * as NodeUtil from "node:util";

const LABEL = "current.matter.live-main";
// Not live-ui.mjs's 5799, so a prototype can start while this runs.
const PORT = 5798;
const url = `http://127.0.0.1:${PORT}/`;
const POLL_MS = 30_000;
const OWNERSHIP_MS = 2_000;
const RETRY_MS = 5 * 60_000;

const home = NodeOS.homedir();
const checkout = NodePath.join(home, "Developer", "matter-live");
const stateDir = NodePath.join(home, ".antimatter", "live-main");
const buildsDir = NodePath.join(stateDir, "builds");
const stateFile = NodePath.join(stateDir, "state.json");
const rollbackFile = NodePath.join(stateDir, "rollback-request");
const logFile = NodePath.join(stateDir, "live-main.log");
const plistFile = NodePath.join(home, "Library", "LaunchAgents", `${LABEL}.plist`);
// Keep in sync with MATTER_LIVE_UI_FILE in liveUi.ts.
const liveUiFile = NodePath.join(home, ".antimatter", "live-ui.json");
const service = `gui/${process.getuid()}/${LABEL}`;

// Nothing here reaches the web bundle; everything else might (the license list reads the manifests).
const NOT_WEB = [
  ":(exclude,glob)**/*.md",
  ":(exclude,glob)**/*.test.*",
  ":(exclude).claude",
  ":(exclude).github",
  ":(exclude)apps/marketing",
  ":(exclude)apps/mobile",
  ":(exclude)apps/mobile-nitro",
  ":(exclude,glob)apps/desktop/src/**",
  ":(exclude,glob)apps/server/src/**",
  ":(exclude)docs",
  ":(exclude)evals",
  ":(exclude)infra",
  ":(exclude)matter/bot-computer",
  ":(exclude)matter/hooks",
  ":(exclude)matter/voice-native",
  ":(exclude)matter/permission-guide",
  ":(exclude,glob)matter/*.mjs",
  "matter/build-env.mjs",
];
const NEEDS_INSTALL = ["apps/server", "apps/desktop", "matter/island"];

const execFile = NodeUtil.promisify(NodeChildProcess.execFile);
const git = async (args, options) =>
  (
    await execFile("git", ["-C", checkout, ...args], { encoding: "utf8", ...options })
  ).stdout.trim();
const log = (message) => console.log(`${new Date().toISOString()} ${message}`);

/** package.json is the one place that names the Node version; CI and Vite+ read it too. */
const nodeSpec = () =>
  `node@${JSON.parse(NodeFS.readFileSync(NodePath.join(checkout, "package.json"), "utf8")).engines.node}`;

const readJson = (file) => {
  try {
    return JSON.parse(NodeFS.readFileSync(file, "utf8"));
  } catch {
    return undefined;
  }
};

const readState = () => readJson(stateFile) ?? { current: null, previous: null };

function installedApp() {
  // Installs updated through the update button keep the bundle's old file name.
  const contents = ["/Applications/Matter.app", "/Applications/mattr.app"]
    .map((app) => `${app}/Contents`)
    .find((path) => NodeFS.existsSync(`${path}/Info.plist`));
  if (!contents) return undefined;
  try {
    const version = NodeChildProcess.execFileSync(
      "plutil",
      ["-extract", "CFBundleShortVersionString", "raw", `${contents}/Info.plist`],
      { encoding: "utf8" },
    ).trim();
    return { contents, version };
  } catch {
    return undefined;
  }
}

/** The commit the installed app was built from, read out of app.asar's package.json. */
function installedCommit(contents) {
  const file = NodeFS.openSync(`${contents}/Resources/app.asar`, "r");
  try {
    const sizes = Buffer.alloc(16);
    NodeFS.readSync(file, sizes, 0, 16, 0);
    const header = Buffer.alloc(sizes.readUInt32LE(12));
    NodeFS.readSync(file, header, 0, header.length, 16);
    const entry = JSON.parse(header.toString("utf8")).files["package.json"];
    const manifest = Buffer.alloc(entry.size);
    const start = 8 + sizes.readUInt32LE(4) + Number(entry.offset);
    NodeFS.readSync(file, manifest, 0, manifest.length, start);
    return JSON.parse(manifest.toString("utf8")).t3codeCommitHash;
  } finally {
    NodeFS.closeSync(file);
  }
}

// ── The launchd job ─────────────────────────────────────────────────────────────────────────

const MIME = {
  ".avif": "image/avif",
  ".css": "text/css; charset=utf-8",
  ".gif": "image/gif",
  ".html": "text/html; charset=utf-8",
  ".ico": "image/x-icon",
  ".jpeg": "image/jpeg",
  ".jpg": "image/jpeg",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".mp3": "audio/mpeg",
  ".mp4": "video/mp4",
  ".otf": "font/otf",
  ".pdf": "application/pdf",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".ttf": "font/ttf",
  ".txt": "text/plain; charset=utf-8",
  ".wasm": "application/wasm",
  ".wav": "audio/wav",
  ".webm": "video/webm",
  ".webmanifest": "application/manifest+json",
  ".webp": "image/webp",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
};

/** Serves the first root as the app and every root's hashed assets, so older pages keep loading. */
function createUiServer(getRoots, onDocument) {
  return NodeHttp.createServer((request, response) => {
    const end = (status) => response.writeHead(status, { "Cache-Control": "no-store" }).end();
    if (request.method !== "GET" && request.method !== "HEAD") return end(405);
    let pathname;
    try {
      pathname = decodeURIComponent(new URL(request.url, url).pathname);
    } catch {
      return end(400);
    }
    if (pathname.includes("\0")) return end(400);
    const roots = getRoots();
    if (roots.length === 0) return end(503);
    // The installed app's probe for a live UI (liveUi.ts).
    if (pathname === "/@vite/client") return end(200);

    const hashed = pathname.startsWith("/assets/");
    for (const root of hashed ? roots : roots.slice(0, 1)) {
      const file = NodePath.join(root, pathname);
      if (file.startsWith(root + NodePath.sep) && send(file, hashed)) return;
    }
    // Only app routes fall back, so a missing chunk fails instead of parsing as HTML.
    if (NodePath.extname(pathname) !== "") return end(404);
    if (send(NodePath.join(roots[0], "index.html"), false)) onDocument?.(request);
    else end(503);

    function send(file, immutable) {
      const stat = NodeFS.statSync(file, { throwIfNoEntry: false });
      if (!stat?.isFile()) return false;
      response.writeHead(200, {
        "Content-Type": MIME[NodePath.extname(file).toLowerCase()] ?? "application/octet-stream",
        "Content-Length": stat.size,
        "Cache-Control": immutable ? "public, max-age=31536000, immutable" : "no-store",
        "X-Content-Type-Options": "nosniff",
      });
      if (request.method === "HEAD") response.end();
      else
        NodeFS.createReadStream(file)
          .on("error", () => response.destroy())
          .pipe(response);
      return true;
    }
  });
}

const listen = (server, port) =>
  new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => resolve(server.address().port));
  });

// The app runs without a backend only on the hosted origin (DEFAULT_HOSTED_APP_URL), so the check
// loads it there with every request answered from the build; nothing reaches the network.
const HOSTED_ORIGIN = "https://app.t3.codes";

/** Loads a build in a headless browser; throws unless the app and its lazy chunks come up clean. */
async function checkBuild(root) {
  const require = NodeModule.createRequire(NodePath.join(checkout, "apps/web/package.json"));
  const { chromium } = require("playwright");
  const server = createUiServer(() => [root]);
  const port = await listen(server, 0);
  let browser;
  try {
    // The installed Chrome when Playwright's own revision for this checkout is missing.
    browser = await chromium.launch(
      NodeFS.existsSync(chromium.executablePath()) ? {} : { channel: "chrome" },
    );
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    page.setDefaultTimeout(30_000);
    const problems = [];
    page.on("pageerror", (error) => problems.push(`page error: ${error.stack ?? error}`));
    page.on("response", (response) => {
      if (response.url().startsWith(`${HOSTED_ORIGIN}/assets/`) && !response.ok()) {
        problems.push(`${response.status()} ${response.url()}`);
      }
    });
    await page.route("**/*", async (route) => {
      const { origin, pathname } = new URL(route.request().url());
      if (origin !== HOSTED_ORIGIN) return route.abort();
      const response = await route.fetch({ url: `http://127.0.0.1:${port}${pathname}` });
      return route.fulfill({ response });
    });
    for (const path of ["/", "/settings/general"]) {
      await page.goto(`${HOSTED_ORIGIN}${path}`);
      // Error screens render text too, so wait for the app's own frame.
      try {
        await page.waitForSelector('[data-slot="sidebar-wrapper"]');
      } catch {
        const shown = (await page.innerText("body")).trim().slice(0, 600);
        throw new Error([`${path} did not render; it shows: ${shown}`, ...problems].join("\n"));
      }
    }
    // Threads, diffs and the rest need a backend to show, so at least evaluate their code.
    const manifest = readJson(NodePath.join(root, ".vite", "manifest.json")) ?? {};
    const chunks = Object.values(manifest)
      .filter((entry) => entry.isDynamicEntry && entry.src?.startsWith("src/"))
      .map((entry) => `/${entry.file}`);
    if (chunks.length === 0) throw new Error("the build manifest lists no lazy chunks");
    const failures = await page.evaluate(
      (files) =>
        Promise.all(
          files.map((file) =>
            import(file).then(
              () => null,
              (error) => `${file}: ${error?.stack ?? error}`,
            ),
          ),
        ),
      chunks,
    );
    problems.push(...failures.filter(Boolean));
    if (problems.length > 0) throw new Error(problems.slice(0, 5).join("\n"));
  } finally {
    await browser?.close();
    server.closeAllConnections();
    server.close();
  }
}

/** Runs a build step, keeping the end of its output for the error `status` shows. */
function runStep(name, args, options) {
  return new Promise((resolve, reject) => {
    const child = NodeChildProcess.spawn("nice", ["-n", "5", ...args], {
      stdio: ["ignore", "pipe", "pipe"],
      ...options,
    });
    let tail = "";
    for (const stream of [child.stdout, child.stderr]) {
      stream.setEncoding("utf8");
      stream.on("data", (chunk) => {
        tail = (tail + chunk).slice(-3_000);
      });
    }
    child.on("error", reject);
    child.on("close", (code) =>
      code === 0 ? resolve() : reject(new Error(`${name} exited with ${code}\n${tail.trim()}`)),
    );
  });
}

function buildEnv(BUILD_ENV, version) {
  const env = {
    ...process.env,
    ...BUILD_ENV,
    APP_VERSION: version,
    // Nobody debugs these builds, and maps are most of their size.
    T3CODE_WEB_SOURCEMAP: "false",
  };
  // Same as live-ui.mjs: the installed app finds its backend through the desktop bridge.
  for (const key of [
    "VITE_HTTP_URL",
    "VITE_WS_URL",
    "VITE_DEV_SERVER_URL",
    "T3CODE_PORT",
    "T3CODE_SINGLE_ORIGIN_DEV",
  ]) {
    delete env[key];
  }
  return env;
}

async function installDependencies() {
  const inputs = await git([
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
  ]);
  const key = NodeCrypto.createHash("sha256").update(`${nodeSpec()}\0${inputs}`).digest("hex");
  const stamp = NodePath.join(checkout, "node_modules", ".matter-live-install");
  if (NodeFS.existsSync(stamp) && NodeFS.readFileSync(stamp, "utf8") === key) return;
  NodeFS.rmSync(stamp, { force: true });
  await runStep(
    "pnpm install",
    ["mise", "exec", nodeSpec(), "--", "pnpm", "install", "--frozen-lockfile", "--prefer-offline"],
    { cwd: checkout, env: { ...process.env, CI: "1" } },
  );
  NodeFS.writeFileSync(stamp, key);
}

async function runDaemon() {
  NodeFS.mkdirSync(buildsDir, { recursive: true });
  const state = { ...readState(), pid: process.pid, building: null };
  const save = () => {
    NodeFS.writeFileSync(`${stateFile}.tmp`, JSON.stringify(state, null, 2));
    NodeFS.renameSync(`${stateFile}.tmp`, stateFile);
  };
  const rootOf = (build) => NodePath.join(buildsDir, build.name);
  for (const slot of ["current", "previous"]) {
    if (state[slot] && !NodeFS.existsSync(NodePath.join(rootOf(state[slot]), "index.html"))) {
      state[slot] = null;
    }
  }
  if (!state.current && state.previous) {
    state.current = state.previous;
    state.previous = null;
  }
  save();

  let app = installedApp();
  const server = createUiServer(
    () => [state.current, state.previous].filter(Boolean).map(rootOf),
    (request) => {
      // The build the app's open page came from is the one to keep across later swaps.
      if (!/\bElectron\//.test(request.headers["user-agent"] ?? "")) return;
      if (state.loaded === state.current.name) return;
      state.loaded = state.current.name;
      save();
    },
  );
  await listen(server, PORT);
  log(`serving ${url}`);

  const contents = JSON.stringify({ url, pid: process.pid, source: "live-main" });
  const release = () => {
    try {
      if (NodeFS.readFileSync(liveUiFile, "utf8") === contents) NodeFS.rmSync(liveUiFile);
    } catch {}
  };
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) {
    process.on(signal, () => {
      release();
      process.exit(0);
    });
  }

  // Another live UI owns the file while its process lives and it serves (or is still starting).
  async function heldByAnother() {
    const owner = readJson(liveUiFile);
    const age = Date.now() - (NodeFS.statSync(liveUiFile, { throwIfNoEntry: false })?.mtimeMs ?? 0);
    if (!owner || typeof owner.url !== "string") return age < 5_000;
    if (owner.url === url) return false;
    try {
      process.kill(owner.pid, 0);
    } catch {
      return false;
    }
    if (age < 60_000) return true;
    try {
      const probe = new URL("/@vite/client", owner.url);
      return (await fetch(probe, { signal: AbortSignal.timeout(2_000) })).ok;
    } catch {
      return false;
    }
  }

  async function claim() {
    // After an install the bundled UI is the one that matches, until main is rebuilt for it.
    if (!state.current || state.current.version !== app?.version) return release();
    if (NodeFS.existsSync(liveUiFile)) {
      if (NodeFS.readFileSync(liveUiFile, "utf8") === contents) return;
      if (await heldByAnother()) return;
      NodeFS.rmSync(liveUiFile, { force: true });
    }
    // link() fails when the file exists, so a prototype that starts right now keeps it.
    const temporary = `${liveUiFile}.${process.pid}`;
    NodeFS.writeFileSync(temporary, contents);
    try {
      NodeFS.linkSync(temporary, liveUiFile);
      log("took live-ui.json");
    } catch {
    } finally {
      NodeFS.rmSync(temporary, { force: true });
    }
  }

  function rollBackIfAsked() {
    if (!NodeFS.existsSync(rollbackFile)) return;
    NodeFS.rmSync(rollbackFile);
    if (!state.previous) return;
    [state.current, state.previous] = [state.previous, state.current];
    // Main's builds resume with the next web commit after the one rolled back.
    state.rolledBack = { from: state.previous.commit, main: state.main };
    save();
    log(`rolled back to ${state.current.commit}`);
  }

  const webChanged = async (from, to) => {
    try {
      await git(["diff", "--quiet", from, to, "--", ".", ...NOT_WEB]);
      return false;
    } catch (error) {
      if (error.code === 1) return true;
      throw error;
    }
  };

  async function update() {
    const remote = await git(["ls-remote", "origin", "refs/heads/main"], { timeout: 20_000 });
    const main = /^[0-9a-f]{40}/.exec(remote)?.[0];
    if (!main) throw new Error("origin has no main branch");
    if (state.main !== main) {
      // Its own ref, so other checkouts' origin/main never moves under them.
      const refspec = "+refs/heads/main:refs/matter/live-main";
      await git([
        "fetch",
        "--quiet",
        "--no-tags",
        "--no-auto-maintenance",
        "--refmap=",
        "origin",
        refspec,
      ]);
      state.main = main;
      state.mainSeenAt = Date.now();
      save();
    }
    const failed = state.lastError;
    if (failed?.commit === main && failed.version === app?.version) {
      if (!failed.retry || Date.now() - failed.at < RETRY_MS) return;
    }
    if (!app) throw new Error("Matter is not installed");
    if (state.current?.version === app.version) {
      const base = state.rolledBack?.main ?? state.current.commit;
      if (!(await webChanged(base, main))) return;
    }
    await build(main, app.version);
  }

  async function build(commit, version) {
    const started = Date.now();
    state.building = { commit, startedAt: started };
    save();
    log(`building ${commit} for Matter ${version}`);
    let step = "checkout";
    try {
      await git(["reset", "--hard", "--quiet"]);
      await git(["checkout", "--quiet", "--detach", commit]);
      step = "install";
      await installDependencies();
      step = "build";
      const buildEnvModule = NodeURL.pathToFileURL(NodePath.join(checkout, "matter/build-env.mjs"));
      buildEnvModule.search = commit;
      // Absent in a commit from before the file was read.
      const { BUILD_ENV, localConnectEnv } = await import(buildEnvModule.href);
      await runStep(
        "vp build",
        [
          "mise",
          "exec",
          nodeSpec(),
          "--",
          NodePath.join(checkout, "node_modules/.bin/vp"),
          "build",
        ],
        {
          cwd: NodePath.join(checkout, "apps/web"),
          env: buildEnv({ ...BUILD_ENV, ...localConnectEnv?.() }, version),
        },
      );
      const built = Date.now();
      step = "headless check";
      const dist = NodePath.join(checkout, "apps/web/dist");
      await checkBuild(dist);
      const name = `${commit.slice(0, 12)}-${started}`;
      NodeFS.renameSync(dist, NodePath.join(buildsDir, name));

      const inUse = [state.current, state.previous].find(
        (kept) => kept && kept.name === state.loaded,
      );
      state.previous = inUse ?? state.current;
      state.current = {
        name,
        commit,
        version,
        buildSeconds: Math.round((built - started) / 1000),
        readySeconds: Math.round((Date.now() - started) / 1000),
        readyAt: Date.now(),
      };
      state.lastError = null;
      state.rolledBack = null;
      log(`now serving ${commit} after ${state.current.readySeconds}s`);
    } catch (error) {
      state.lastError = {
        commit,
        version,
        step,
        message: String(error?.message ?? error).slice(-3_000),
        at: Date.now(),
        // A failed build fails again; the network might not.
        retry: step === "checkout" || step === "install",
      };
      log(`${step} failed for ${commit}: ${state.lastError.message}`);
    } finally {
      state.building = null;
      save();
    }
    const kept = new Set([state.current?.name, state.previous?.name]);
    for (const name of NodeFS.readdirSync(buildsDir)) {
      if (!kept.has(name)) NodeFS.rmSync(NodePath.join(buildsDir, name), { recursive: true });
    }
  }

  void (async () => {
    for (;;) {
      try {
        app = installedApp();
        rollBackIfAsked();
        await claim();
      } catch (error) {
        log(`live-ui.json: ${error}`);
      }
      await NodeTimersPromises.setTimeout(OWNERSHIP_MS);
    }
  })();
  for (;;) {
    const commit = state.current?.commit;
    try {
      await update();
      state.pollError = null;
    } catch (error) {
      const message = String(error?.message ?? error).slice(-500);
      if (state.pollError !== message) log(`checking main failed: ${message}`);
      state.pollError = message;
    }
    state.checkedAt = Date.now();
    save();
    // A push that landed during a build is picked up at once.
    if (state.current?.commit === commit) await NodeTimersPromises.setTimeout(POLL_MS);
  }
}

// ── Commands ────────────────────────────────────────────────────────────────────────────────

const launchctl = (...args) =>
  NodeChildProcess.spawnSync("launchctl", args, { encoding: "utf8", stdio: "pipe" });
const isLoaded = () => launchctl("print", service).status === 0;

async function unload() {
  if (!isLoaded()) return false;
  launchctl("bootout", service);
  for (let tries = 0; isLoaded() && tries < 50; tries += 1)
    await NodeTimersPromises.setTimeout(200);
  return true;
}

async function start() {
  const run = (command, args) =>
    NodeChildProcess.execFileSync(command, args, {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "inherit"],
    }).trim();
  if (!NodeFS.existsSync(NodePath.join(checkout, ".git"))) {
    const repo = NodePath.resolve(import.meta.dirname, "..");
    const main = run("git", ["-C", repo, "worktree", "list", "--porcelain"])
      .split("\n")[0]
      .replace(/^worktree /, "");
    run("git", ["-C", repo, "worktree", "add", "--quiet", "--detach", checkout, "origin/main"]);
    const { cloneNodeModules } = await import("./clone-node-modules.mjs");
    cloneNodeModules(main, checkout);
  }
  await unload();
  // The job runs its own copy, so no checkout can change or remove the script under it.
  NodeFS.mkdirSync(stateDir, { recursive: true });
  const script = NodePath.join(stateDir, "live-main.mjs");
  NodeFS.copyFileSync(import.meta.filename, script);
  const node = run("mise", ["exec", nodeSpec(), "--", "node", "-p", "process.execPath"]);
  const path = [
    "/opt/homebrew/bin",
    NodePath.join(home, "Library/pnpm/bin"),
    NodePath.dirname(node),
  ]
    .concat("/usr/bin", "/bin", "/usr/sbin", "/sbin")
    .join(":");
  NodeFS.writeFileSync(
    plistFile,
    `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>Label</key><string>${LABEL}</string>
<key>ProgramArguments</key><array><string>${node}</string><string>${script}</string><string>daemon</string></array>
<key>EnvironmentVariables</key><dict><key>PATH</key><string>${path}</string><key>GIT_TERMINAL_PROMPT</key><string>0</string></dict>
<key>RunAtLoad</key><true/>
<key>KeepAlive</key><true/>
<key>ProcessType</key><string>Interactive</string>
<key>StandardOutPath</key><string>${logFile}</string>
<key>StandardErrorPath</key><string>${logFile}</string>
</dict></plist>
`,
  );
  const loaded = launchctl("bootstrap", `gui/${process.getuid()}`, plistFile);
  if (loaded.status !== 0) throw new Error(`launchctl bootstrap failed: ${loaded.stderr.trim()}`);
  console.log(`Started ${LABEL} on ${url} (log: ${logFile}).`);
  console.log(
    "Matter shows main's web UI on the first Cmd+R after a build is ready; see `status`.",
  );
}

async function stop() {
  const wasLoaded = await unload();
  NodeFS.rmSync(plistFile, { force: true });
  console.log(
    wasLoaded
      ? "Stopped. Cmd+R in Matter goes back to the bundled UI."
      : "live-main was not running.",
  );
}

async function rollback() {
  if (!isLoaded()) throw new Error("live-main is not running; run `start` first.");
  const before = readState();
  if (!before.previous) throw new Error("There is no previous build to go back to.");
  NodeFS.writeFileSync(rollbackFile, "");
  for (let tries = 0; tries < 50; tries += 1) {
    await NodeTimersPromises.setTimeout(200);
    const { current } = readState();
    if (NodeFS.existsSync(rollbackFile) || current?.name === before.current.name) continue;
    console.log(`Serving ${current.commit.slice(0, 12)} again. Press Cmd+R in Matter.`);
    console.log("The next web commit on main replaces it.");
    return;
  }
  throw new Error(`The job did not answer; see ${logFile}.`);
}

async function status() {
  const state = readState();
  const app = installedApp();
  const time = (at) => new Date(at).toLocaleString();
  const describe = async (commit) => {
    try {
      return await git(["log", "-1", "--format=%h %s", commit]);
    } catch {
      return commit;
    }
  };
  const line = (name, value) => console.log(`${(name && `${name}:`).padEnd(15)}${value}`);
  line("job", isLoaded() ? `running (pid ${state.pid}, ${url})` : "not running");
  const owner = readJson(liveUiFile);
  line(
    "Cmd+R shows",
    !owner
      ? "the bundled UI"
      : owner.source === "live-main"
        ? "main"
        : `another live UI at ${owner.url} (pid ${owner.pid})`,
  );
  if (state.current) {
    const { commit, version, buildSeconds, readySeconds, readyAt } = state.current;
    line("serving", await describe(commit));
    line(
      "",
      `for Matter ${version}, ready ${time(readyAt)} (build ${buildSeconds}s, total ${readySeconds}s)`,
    );
  } else line("serving", "nothing yet");
  if (state.main) {
    const { stdout } = await execFile("git", [
      "-C",
      checkout,
      "log",
      "--oneline",
      `${state.current?.commit ?? state.main}..${state.main}`,
      "--",
      ".",
      ...NOT_WEB,
    ]);
    const waiting = stdout.split("\n").filter(Boolean).length;
    line("main", await describe(state.main));
    line(
      "",
      `${waiting === 0 ? "no web changes beyond the served commit" : `${waiting} web commits ahead`}, checked ${time(state.checkedAt)}`,
    );
  }
  line("previous", state.previous ? await describe(state.previous.commit) : "none");
  if (state.building)
    line(
      "building",
      `${await describe(state.building.commit)}, since ${time(state.building.startedAt)}`,
    );
  if (state.rolledBack)
    line("rolled back", `from ${state.rolledBack.from.slice(0, 12)}, until the next web commit`);
  line(
    "last error",
    state.lastError
      ? `${state.lastError.step} of ${state.lastError.commit.slice(0, 12)}, ${time(state.lastError.at)}\n${state.lastError.message}`
      : (state.pollError ?? "none"),
  );
  if (!app) return line("installed", "Matter is not installed");
  const installed = installedCommit(app.contents);
  line("installed", `Matter ${app.version}, ${await describe(installed)}`);
  try {
    const files = await git([
      "diff",
      "--name-only",
      installed,
      state.main ?? "HEAD",
      "--",
      ...NEEDS_INSTALL,
      ":(exclude,glob)**/*.test.*",
      ":(exclude,glob)**/*.md",
    ]);
    const changed = files.split("\n").filter(Boolean);
    const areas = NEEDS_INSTALL.map((area) => [
      area,
      changed.filter((file) => file.startsWith(`${area}/`)).length,
    ]).filter(([, count]) => count > 0);
    line(
      "needs install",
      areas.length === 0
        ? "no"
        : `yes, main changed ${areas.map(([area, count]) => `${area} (${count} files)`).join(", ")}`,
    );
  } catch {
    line("needs install", `unknown, this repository does not have commit ${installed}`);
  }
}

const command = {
  daemon: runDaemon,
  check: () => checkBuild(NodePath.resolve(process.argv[3])),
  start,
  stop,
  status,
  rollback,
}[process.argv[2]];
if (!command) {
  console.error("Usage: node matter/live-main.mjs start | stop | status | rollback | check <dist>");
  process.exit(1);
}
try {
  await command();
} catch (error) {
  console.error(error?.message ?? error);
  process.exit(1);
}
