#!/usr/bin/env node
// Proof captures of this checkout's web app: an isolated app with seeded chats, a signed-in
// headless browser, PNGs out. No model is called. `--help` lists the options.

import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeHttp from "node:http";
import * as NodeModule from "node:module";
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";
import * as NodeTimersPromises from "node:timers/promises";
import * as NodeURL from "node:url";
import * as NodeUtil from "node:util";

import {
  ASKING_AGENT,
  QUEUED_SIDE_MESSAGE,
  STATUS_ROW_AGENTS,
  STATUS_ROW_ITEMS,
  STATUS_ROW_TURNS,
  LIVE_RUN_MS,
  RECORDINGS,
  workAnswers,
} from "./ui-shot-recordings.mjs";

const CHECKOUT = NodePath.dirname(import.meta.dirname);
const SERVER_DIR = NodePath.join(CHECKOUT, "apps/server");
const IDLE_MS = 15 * 60_000;
const SHEET_FRAMES = 16;
const HELP = `node matter/ui-shot.mjs [--scene <name>] [options]

Scenes: chat, chat-scrolled, subagents, subagents-many, status-rows, status-rows-mixed,
        status-rows-running, failed-step, side-answers, bot, bot-running, bot-landing, bot-room,
        bot-room-live, settings, pull-requests, pull-request, usage, pins (pinned chats from two projects), approval, bot-approval,
        question (a card waits on you), groups (a sidebar of four projects on two machines, with
        chats of every state); start the app with one of these five to have them
        (or --path </route> for any other page)

  --theme <light|dark>  Only that theme (default: both)
  --width <px>          Window width (default 1280); --height <px> (default 860)
  --selector <css>      Crop to the first visible match
  --do <script.mjs>     Runs its default export (page, { theme, startFrames }) before the capture
  --frames <ms>         Records that long from the start of --do (or from its startFrames() call)
                        and writes one contact sheet per theme
  --out <dir>           Where PNGs go (default .t3/ui-shot)
  --built               Serves the production build in apps/web/dist (run vp build in apps/web
                        first) instead of compiling the app, for measuring
  --serve               Keeps the app up for later captures until Ctrl+C, --stop or 15 idle minutes
  --stop                Stops the served app of this checkout
`;

// A socket path has a 104 byte limit, which a worktree's own path can exceed.
const socketPath = NodePath.join(
  NodeOS.tmpdir(),
  `matter-ui-shot-${NodeCrypto.createHash("sha256").update(CHECKOUT).digest("hex").slice(0, 12)}.sock`,
);

const started = performance.now();
const log = (message) =>
  console.error(`[ui-shot ${((performance.now() - started) / 1000).toFixed(1)}s] ${message}`);

async function until(what, check, timeoutMs = 90_000, everyMs = 100) {
  const deadline = Date.now() + timeoutMs;
  for (let last; ;) {
    try {
      const value = await check();
      if (value) return value;
    } catch (error) {
      last = error;
    }
    if (Date.now() > deadline) throw new Error(`Timed out: ${what}${last ? ` (${last})` : ""}`);
    await NodeTimersPromises.setTimeout(everyMs);
  }
}

const freePort = () =>
  new Promise((resolve, reject) => {
    const server = NodeNet.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });

/** The browser build this checkout's Playwright wants, else the newest one installed. */
function chromiumPath() {
  const root =
    process.env.PLAYWRIGHT_BROWSERS_PATH ??
    NodePath.join(
      NodeOS.homedir(),
      // oxlint-disable-next-line t3code/no-global-process-runtime -- Standalone Node script with no Effect runtime.
      process.platform === "darwin" ? "Library/Caches/ms-playwright" : ".cache/ms-playwright",
    );
  const found = NodeFS.globSync(
    [
      "chromium_headless_shell-*/chrome-*/{chrome-headless-shell,headless_shell}",
      "chromium-*/chrome-linux*/chrome",
      "chromium-*/chrome-mac*/*.app/Contents/MacOS/*",
    ],
    { cwd: root },
  ).sort((a, b) => Number(b.match(/-(\d+)/)[1]) - Number(a.match(/-(\d+)/)[1]));
  if (found.length === 0) throw new Error(`No Chromium under ${root}.`);
  return NodePath.join(root, found[0]);
}

/** Starts the app on throwaway data and signs a browser in. `close` ends all it started. */
async function startApp({ scene, built }) {
  const home = NodeFS.realpathSync(
    NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "matter-ui-shot-")),
  );
  const children = [];
  let browser;
  const close = async () => {
    await browser?.close().catch(() => {});
    // Each child leads its own process group, so its replay agents and Vite workers end with it.
    const signal = (pid, name) => {
      try {
        return process.kill(-pid, name);
      } catch {
        return false;
      }
    };
    for (const { pid } of children) signal(pid, "SIGTERM");
    for (const { pid } of children) {
      await until("exit", () => !signal(pid, 0), 5_000).catch(() => signal(pid, "SIGKILL"));
    }
    NodeFS.rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  };
  try {
    const [serverPort, webPort] = [await freePort(), await freePort()];
    const server = `http://127.0.0.1:${serverPort}`;
    const origin = `http://127.0.0.1:${webPort}`;
    const credential = NodeCrypto.randomBytes(32).toString("hex");
    const baseDir = NodePath.join(home, "t3");
    const project = NodePath.join(home, "aurora");
    prepareHome({ home, baseDir, project });
    const groups = scene === "groups";
    const pinsProject = ["pins", "approval", "bot-approval", "question", "groups"].includes(scene)
      ? NodePath.join(home, "borealis")
      : undefined;
    if (pinsProject !== undefined) {
      NodeFS.mkdirSync(pinsProject);
      NodeFS.writeFileSync(
        NodePath.join(pinsProject, "favicon.svg"),
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="7" fill="#0f766e"/><path d="M7 22 13 9l5 9 3-5 4 9z" fill="#fff"/></svg>',
      );
    }

    // The developer's own app settings, keys and home stay out: no provider can find a sign-in.
    const env = {
      ...Object.fromEntries(
        Object.entries(process.env).filter(
          ([name]) => !/^(T3|VITE_|ANTHROPIC_|OPENAI_|CLAUDE|CODEX|HOST$|XDG_)/.test(name),
        ),
      ),
      HOME: home,
      PATH: [NodePath.dirname(process.execPath), process.env.PATH].join(NodePath.delimiter),
      OTEL_SDK_DISABLED: "true",
      T3CODE_HOME: baseDir,
      T3CODE_HOST: "127.0.0.1",
      T3CODE_PORT: String(serverPort),
      T3CODE_MODE: "web",
      T3CODE_NO_BROWSER: "1",
      T3CODE_TELEMETRY_ENABLED: "false",
      T3CODE_AUTO_BOOTSTRAP_PROJECT_FROM_CWD: "0",
      T3CODE_DEV_AUTH_TOKEN: credential,
      T3CODE_DEV_ALLOWED_ORIGINS: origin,
      T3CODE_ENVIRONMENT_LABEL: "Studio",
      T3CODE_ENVIRONMENT_MACHINE_KIND: "laptop",
      T3CODE_DEV_WEB_HOST: "127.0.0.1",
      T3CODE_SINGLE_ORIGIN_DEV: "1",
      VITE_DEV_SERVER_URL: origin,
      PORT: String(webPort),
      // Keeps the server's stripped and compiled TypeScript, so later runs here boot faster.
      NODE_COMPILE_CACHE: NodePath.join(CHECKOUT, ".t3/ui-shot-cache"),
    };
    const spawn = (name, args, cwd, extra = {}) => {
      const output = NodeFS.openSync(NodePath.join(home, `${name}.log`), "a");
      const child = NodeChildProcess.spawn(process.execPath, args, {
        cwd,
        env: { ...env, ...extra },
        detached: true,
        stdio: ["ignore", output, output],
      });
      NodeFS.closeSync(output);
      children.push(child);
      return child;
    };
    spawn("server", ["src/bin.ts"], SERVER_DIR);
    const vp = NodePath.join(CHECKOUT, "node_modules/vite-plus/bin/vp");
    const web = built ? ["preview", "--host", "127.0.0.1", "--port", String(webPort)] : ["dev"];
    spawn("web", [vp, ...web], NodePath.join(CHECKOUT, "apps/web"));
    const devbox = groups ? { home: NodePath.join(home, "devbox"), port: await freePort() } : null;
    if (devbox !== null) {
      devbox.server = `http://127.0.0.1:${devbox.port}`;
      devbox.baseDir = NodePath.join(devbox.home, "t3");
      devbox.project = NodePath.join(devbox.home, "borealis");
      NodeFS.mkdirSync(devbox.home);
      prepareHome(devbox);
      spawn("devbox", ["src/bin.ts"], SERVER_DIR, {
        HOME: devbox.home,
        T3CODE_HOME: devbox.baseDir,
        T3CODE_PORT: String(devbox.port),
        T3CODE_ENVIRONMENT_LABEL: "Devbox",
        T3CODE_ENVIRONMENT_MACHINE_KIND: "server",
      });
    }
    const alive = () => {
      const dead = children.findIndex((child) => child.exitCode !== null);
      if (dead === -1) return;
      const file = NodePath.join(home, `${["server", "web", "devbox"][dead]}.log`);
      throw new Error(`An app process exited:\n${NodeFS.readFileSync(file, "utf8").slice(-3_000)}`);
    };

    const { chromium, request: requests } = NodeModule.createRequire(
      NodePath.join(CHECKOUT, "scripts/package.json"),
    )("playwright-core");
    browser = await chromium.launch({
      executablePath: chromiumPath(),
      // Playwright's own handlers exit at once, before the app's processes have been stopped.
      handleSIGINT: false,
      handleSIGTERM: false,
      handleSIGHUP: false,
    });
    const context = await browser.newContext({ baseURL: origin, reducedMotion: "no-preference" });
    context.setDefaultNavigationTimeout(90_000);
    const work = await answerWorkPages(context);
    const page = await context.newPage();
    const up = (url) =>
      Promise.race([
        until(url, async () => (await fetch(url)).ok),
        until("app processes", () => void alive(), 90_000).catch(() => {}),
      ]);
    // Vite compiles the app as a page asks for it, so that starts before there is a server.
    const compiling = up(origin).then(() => {
      if (built) return page.goto("/", { waitUntil: "load" });
      // Vite goes on to the imports of what it serves, so these bring in most of the app.
      for (const file of ["ChatView", "bots/matter/MatterBotPage", "bots/matter/MatterBotRoomPage"])
        void fetch(`${origin}/src/components/${file}.tsx`).catch(() => {});
      return page.goto("/", { waitUntil: "load" });
    });
    compiling.catch(() => {});
    await up(`${server}/.well-known/t3/environment`);
    alive();
    log("server up");
    const { request } = context;
    await request.post(`${server}/api/auth/browser-session`, { data: { credential } });
    const [seeded] = await Promise.all([
      seed({
        request,
        server,
        project,
        pinsProject,
        database: NodePath.join(baseDir, "userdata/statev2.sqlite"),
        work,
      }).finally(() => log("seeded")),
      compiling.then(async () => {
        await page.goto("/", { waitUntil: "load" });
        await page.getByText("New thread").first().waitFor({ timeout: 90_000 });
        log("app open");
      }),
    ]);
    if (devbox !== null) {
      await up(`${devbox.server}/.well-known/t3/environment`);
      const own = await requests.newContext();
      await own.post(`${devbox.server}/api/auth/browser-session`, { data: { credential } });
      await seedGroups(
        { request, server, database: NodePath.join(baseDir, "userdata/statev2.sqlite"), home },
        own,
        devbox,
      );
      await own.dispose();
      log("machines seeded");
    }
    const storage = await page.evaluate(() => ({ ...localStorage }));
    // The app kept copies of the chats while they were still being seeded.
    await page.evaluate(async () => {
      for (const { name } of await indexedDB.databases()) indexedDB.deleteDatabase(name);
    });
    if (devbox !== null) {
      await page.goto(`/pair?host=${encodeURIComponent(devbox.server)}#token=${credential}`);
      await page.getByRole("button", { name: /^Add/ }).click();
      await page.getByText(/paired$/).waitFor();
      Object.assign(storage, await page.evaluate(() => ({ ...localStorage })));
    }
    await page.goto("/", { waitUntil: "load" });
    return { origin, page, context, seeded, storage, close };
  } catch (error) {
    await close();
    throw error;
  }
}

function prepareHome({ home, baseDir, project }) {
  const replay = NodePath.join(SERVER_DIR, "scripts/dev-replay-agent.ts");
  const providerInstances = {};
  // Off by hand as well as signed out, so nothing falls back to a real model, titles included.
  for (const driver of ["codex", "claudeAgent", "cursor", "muse", "pi", "opencode", "antigravity"])
    providerInstances[driver] = { driver, enabled: false };
  for (const [protocol, recordings] of Object.entries(RECORDINGS)) {
    const directory = NodePath.join(home, `recordings-${protocol}`);
    NodeFS.mkdirSync(directory);
    for (const [name, ndjson] of Object.entries(recordings))
      NodeFS.writeFileSync(NodePath.join(directory, `${name}.ndjson`), ndjson);
    providerInstances[`replay-${protocol}`] = {
      driver: "acpRegistry",
      displayName: "Replay",
      config: {
        source: "local",
        commandPath: process.execPath,
        commandArgs: [
          replay,
          "--recordings",
          directory,
          ...(protocol === "v2" ? ["--acp-v2"] : []),
        ],
      },
    };
  }
  NodeFS.mkdirSync(NodePath.join(baseDir, "userdata"), { recursive: true });
  NodeFS.writeFileSync(
    NodePath.join(baseDir, "userdata/settings.json"),
    JSON.stringify({
      defaultModelSelection: { instanceId: "replay-v1", model: "chat" },
      providerInstances,
    }),
  );
  NodeFS.writeFileSync(
    NodePath.join(baseDir, "userdata/mattr-addons.json"),
    JSON.stringify({ version: 1, addons: { "matter-bots": { enabled: true } } }),
  );
  NodeFS.mkdirSync(project);
  NodeFS.writeFileSync(NodePath.join(project, "README.md"), "# Aurora\n");
  const git = (...args) => NodeChildProcess.execFileSync("git", args, { cwd: project });
  git("init", "--quiet", "--initial-branch=main");
  git("add", "--all");
  git(
    "-c",
    "user.name=Studio",
    "-c",
    "user.email=studio@example.invalid",
    "commit",
    "--quiet",
    "--message",
    "Initial commit",
  );
}

/** Calls the server's WebSocket RPC as the web app does: Effect RPC in its JSON encoding. */
async function openRpc(server, ticket) {
  const version = NodeFS.readFileSync(
    NodePath.join(CHECKOUT, "packages/contracts/src/environment.ts"),
    "utf8",
  ).match(/ORCHESTRATION_PROTOCOL_VERSION = (\d+)/)[1];
  const socket = new WebSocket(
    `${server.replace("http", "ws")}/ws?orchestrationProtocol=${version}&wsTicket=${encodeURIComponent(ticket)}`,
  );
  const waiting = new Map();
  socket.onmessage = ({ data }) => {
    for (const message of [JSON.parse(data)].flat()) {
      if (message._tag !== "Exit") continue;
      const { resolve, reject } = waiting.get(message.requestId);
      if (message.exit._tag === "Success") resolve(message.exit.value ?? null);
      else reject(new Error(JSON.stringify(message.exit.cause)));
    }
  };
  await new Promise((resolve, reject) => {
    socket.onopen = resolve;
    socket.onerror = () => reject(new Error("The app refused the WebSocket."));
  });
  let id = 0;
  return (tag, payload) =>
    new Promise((resolve, reject) => {
      id += 1;
      waiting.set(String(id), { resolve, reject });
      socket.send(JSON.stringify({ _tag: "Request", id: String(id), tag, payload, headers: [] }));
    });
}

/**
 * Answers the calls behind Pull requests and Usage with example data; the rest go to the server.
 * The seed fills in the project they belong to.
 */
async function answerWorkPages(context) {
  const work = { projectId: undefined };
  await context.routeWebSocket(/\/ws\?/, (socket) => {
    const server = socket.connectToServer();
    socket.onMessage((data) => {
      const messages = [JSON.parse(data)].flat();
      const answers = work.projectId === undefined ? {} : workAnswers(work.projectId);
      const passed = messages.filter(({ _tag, id, tag, payload }) => {
        if (_tag !== "Request" || answers[tag] === undefined) return true;
        const value = answers[tag](payload);
        socket.send(
          JSON.stringify([{ _tag: "Exit", requestId: id, exit: { _tag: "Success", value } }]),
        );
        return false;
      });
      if (passed.length === messages.length) server.send(data);
      else if (passed.length > 0) server.send(JSON.stringify(passed));
    });
  });
  return work;
}

const OPEN_STATUSES = new Set(["running", "waiting"]);

/**
 * Turns a status row scene's placeholder steps into the rows only a real provider sends (finished agents
 * and commands, a compaction), in the throwaway database, before any page has opened the chat.
 */
async function addStatusRows(database, scene, threadId) {
  const db = new NodeSqlite.DatabaseSync(database, { timeout: 10_000 });
  const items = "orchestration_v2_projection_turn_items";
  const runs = "orchestration_v2_projection_runs";
  const rowsOf = (table) =>
    db
      .prepare(
        `SELECT rowid AS id, payload_json FROM ${table} WHERE thread_id = ? ORDER BY ordinal`,
      )
      .all(threadId)
      .map(({ id, payload_json }) => ({ id, payload: JSON.parse(payload_json) }));
  const turns = STATUS_ROW_TURNS[scene];
  const lastSteps = new Set(["row:command-failed", "row:side-answer-queued"]);
  await until(`the ${scene} chat`, () => {
    const saved = rowsOf(runs);
    if (saved.length < turns.length) return false;
    return turns.at(-1)[1] !== null
      ? saved.every(({ payload }) => payload.status === "completed")
      : rowsOf(items).some(({ payload }) => lastSteps.has(payload.input));
  });
  // The last run's checkpoint follows its end.
  await NodeTimersPromises.setTimeout(1_500);
  const now = Date.now();
  const iso = (ms) => new Date(ms).toISOString();
  const saved = rowsOf(items);
  for (const [index, run] of rowsOf(runs).entries()) {
    // A run still waiting in the queue.
    if (turns[index] === undefined) continue;
    const [ago, seconds] = turns[index];
    const start = now - ago * 1000;
    const end = seconds === null ? now : start + seconds * 1000;
    const own = saved.filter(({ payload }) => payload.runId === run.payload.id);
    const steps = own.filter(({ payload }) => payload.type !== "checkpoint").length;
    for (const [place, { id, payload }] of own.entries()) {
      const at = iso(start + ((end - start) * Math.min(place, steps - 1)) / Math.max(1, steps - 1));
      const base = Object.fromEntries(
        "id threadId runId nodeId providerThreadId providerTurnId nativeItemRef parentItemId ordinal status title"
          .split(" ")
          .map((key) => [key, payload[key]]),
      );
      const row = STATUS_ROW_ITEMS[payload.input ?? payload.text];
      const next = {
        ...(row ? { ...base, title: null, ...row } : payload),
        startedAt: at,
        completedAt: OPEN_STATUSES.has(row?.status) ? null : payload.completedAt && at,
        updatedAt: at,
      };
      db.prepare(
        `UPDATE ${items} SET type = ?, updated_at = ?, payload_json = ? WHERE rowid = ?`,
      ).run(next.type, at, JSON.stringify(next), id);
    }
    db.prepare(
      `UPDATE ${runs} SET requested_at = ?, completed_at = ?, payload_json = ? WHERE rowid = ?`,
    ).run(
      iso(start),
      seconds === null ? null : iso(end),
      JSON.stringify({
        ...run.payload,
        requestedAt: iso(start),
        startedAt: iso(start),
        completedAt: seconds === null ? null : iso(end),
      }),
      run.id,
    );
    if (index > 0) continue;
    for (const { childThreadId, title, result, status = "completed" } of STATUS_ROW_AGENTS[scene]) {
      const agent = {
        id: `node:${scene}:${childThreadId}`,
        threadId,
        runId: run.payload.id,
        parentNodeId: run.payload.rootNodeId,
        origin: "provider_native",
        createdBy: "agent",
        driver: "claudeAgent",
        providerInstanceId: "claudeAgent",
        providerThreadId: null,
        childThreadId,
        nativeTaskRef: null,
        prompt: title,
        title,
        model: null,
        status,
        result,
        startedAt: iso(start),
        completedAt: OPEN_STATUSES.has(status) ? null : iso(end),
        updatedAt: iso(end),
      };
      db.prepare(
        `INSERT INTO orchestration_v2_projection_subagents (subagent_id, thread_id, run_id,
          parent_node_id, provider, child_thread_id, origin, status, started_at, completed_at,
          updated_at, payload_json, driver, provider_instance_id)
          VALUES (?, ?, ?, ?, 'claudeAgent', ?, ?, ?, ?, ?, ?, ?, 'claudeAgent', 'claudeAgent')`,
      ).run(
        agent.id,
        threadId,
        agent.runId,
        agent.parentNodeId,
        childThreadId,
        agent.origin,
        agent.status,
        agent.startedAt,
        agent.completedAt,
        agent.updatedAt,
        JSON.stringify(agent),
      );
    }
  }
  if (scene === "status-rows-mixed") addAskingAgent(db, threadId, iso(now));
  db.close();
}

/** The subagent's own thread, copied from its parent's, with a request it can't go on without. */
function addAskingAgent(db, parentThreadId, at) {
  const { childThreadId, title } = ASKING_AGENT;
  const copy = (table, change) => {
    const { payload_json, ...columns } = db
      .prepare(`SELECT * FROM ${table} WHERE thread_id = ? LIMIT 1`)
      .get(parentThreadId);
    const row = change(columns, JSON.parse(payload_json));
    const names = Object.keys(row);
    db.prepare(
      `INSERT INTO ${table} (${names.join(", ")}) VALUES (${names.map(() => "?").join(", ")})`,
    ).run(...Object.values(row));
  };
  const runId = `run:${childThreadId}`;
  copy("orchestration_v2_projection_threads", (columns, payload) => ({
    ...columns,
    thread_id: childThreadId,
    title,
    active_provider_thread_id: null,
    payload_json: JSON.stringify({
      ...payload,
      id: childThreadId,
      title,
      createdBy: "agent",
      activeProviderThreadId: null,
      lineage: { parentThreadId, relationshipToParent: "subagent", rootThreadId: parentThreadId },
    }),
  }));
  copy("orchestration_v2_projection_runs", (columns, payload) => ({
    ...columns,
    run_id: runId,
    thread_id: childThreadId,
    status: "waiting",
    completed_at: null,
    payload_json: JSON.stringify({
      ...payload,
      id: runId,
      threadId: childThreadId,
      status: "waiting",
      completedAt: null,
      checkpointId: null,
    }),
  }));
  const request = {
    id: `request:${childThreadId}`,
    nodeId: `node:${childThreadId}`,
    providerTurnId: null,
    nativeRequestRef: null,
    kind: "command",
    status: "pending",
    responseCapability: { type: "live", providerSessionId: `session:${childThreadId}` },
    createdAt: at,
    resolvedAt: null,
  };
  db.prepare(
    `INSERT INTO orchestration_v2_projection_runtime_requests
      (runtime_request_id, thread_id, node_id, kind, status, created_at, payload_json)
      VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    request.id,
    childThreadId,
    request.nodeId,
    request.kind,
    request.status,
    at,
    JSON.stringify(request),
  );
}

/** What the `groups` scene adds, by machine and project. `ago` is in hours. */
const GROUP_CHATS = {
  Studio: {
    Borealis: [
      { title: "Move the map tiles to the new host", ago: 3, unread: true },
      { title: "Trim the bundle", ago: 30, pr: 212 },
      { title: "Cache the forecast", ago: 100 },
      { title: "Compress the icons", ago: 24 * 12 },
      { title: "Drop the old API", ago: 24 * 50 },
    ],
    Cobalt: [
      { title: "Write the import tests", model: "juno", ago: 0 },
      { title: "Fix the invoice totals", ago: 1, unread: true, pr: 88 },
      { title: "Round money the same way everywhere", ago: 26, pr: 91 },
      { title: "Explain the tax table", ago: 24 * 3 },
      { title: "Add a CSV export", ago: 24 * 9, settled: true },
    ],
    Drift: [
      { title: "Sketch the empty states", ago: 5 },
      { title: "Name the new colors", ago: 24 * 20 },
    ],
  },
  Devbox: {
    Borealis: [
      { title: "Profile the slow query", model: "juno", ago: 0 },
      { title: "Upgrade Postgres", ago: 7, unread: true },
      { title: "Rotate the staging keys", ago: 24 * 2 },
    ],
    Embers: [
      { title: "Train on last week's logs", ago: 28 },
      { title: "Clean up old checkpoints", ago: 24 * 6 },
    ],
  },
};

/** Fills both machines of the `groups` scene, then dates and marks the chats in their databases. */
async function seedGroups(studio, own, devbox) {
  const machines = {
    Studio: studio,
    Devbox: {
      request: own,
      server: devbox.server,
      database: NodePath.join(devbox.baseDir, "userdata/statev2.sqlite"),
      home: devbox.home,
    },
  };
  for (const [name, { request, server, database, home }] of Object.entries(machines)) {
    const post = async (path, data) => {
      const response = await request.post(`${server}${path}`, { data });
      if (!response.ok()) throw new Error(`${path}: ${response.status()} ${await response.text()}`);
      return response.json();
    };
    const { ticket } = await until(`${name}'s start`, () => post("/api/auth/websocket-ticket"));
    const rpc = await openRpc(server, ticket);
    const db = new NodeSqlite.DatabaseSync(database, { timeout: 10_000 });
    const chats = [];
    for (const [title, seeds] of Object.entries(GROUP_CHATS[name])) {
      const known = db.prepare("SELECT project_id FROM projection_projects WHERE title = ?");
      const projectId = known?.get(title)?.project_id ?? NodeCrypto.randomUUID();
      if (known.get(title) === undefined) {
        const workspaceRoot = NodePath.join(home, title.toLowerCase());
        NodeFS.mkdirSync(workspaceRoot, { recursive: true });
        await post("/api/projects/mutate", {
          type: "project.create",
          commandId: NodeCrypto.randomUUID(),
          projectId,
          title,
          workspaceRoot,
        });
      }
      for (const seed of seeds) {
        const threadId = NodeCrypto.randomUUID();
        chats.push({ ...seed, threadId });
        await until("the replay provider's models", () =>
          rpc("orchestration.launchThread", {
            commandId: NodeCrypto.randomUUID(),
            threadId,
            projectId,
            title: seed.title,
            modelSelection: { instanceId: "replay-v1", model: seed.model ?? "short" },
            runtimeMode: "full-access",
            interactionMode: "default",
            workspaceStrategy: { type: "root" },
            initialMessage: { text: `${seed.title}, please.`, attachments: [] },
          }),
        );
      }
    }
    const done = chats.filter((chat) => chat.model === undefined);
    await until("the chats' answers", () =>
      done.every(
        ({ threadId }) =>
          db
            .prepare("SELECT status FROM orchestration_v2_projection_runs WHERE thread_id = ?")
            .get(threadId)?.status === "completed",
      ),
    );
    await NodeTimersPromises.setTimeout(1_500);
    for (const { threadId, ago, unread, pr, settled } of done) {
      const at = new Date(Date.now() - ago * 3_600_000).toISOString();
      const patch = (table, columns, change) => {
        for (const { id, payload_json } of db
          .prepare(`SELECT rowid AS id, payload_json FROM ${table} WHERE thread_id = ?`)
          .all(threadId)) {
          db.prepare(
            `UPDATE ${table} SET ${[...columns, "payload_json"].map((column) => `${column} = ?`).join(", ")} WHERE rowid = ?`,
          ).run(...columns.map(() => at), JSON.stringify(change(JSON.parse(payload_json))), id);
        }
      };
      patch("orchestration_v2_projection_runs", ["requested_at", "completed_at"], (run) => ({
        ...run,
        requestedAt: at,
        startedAt: at,
        completedAt: at,
      }));
      patch("orchestration_v2_projection_messages", ["updated_at"], (message) => ({
        ...message,
        createdAt: at,
        updatedAt: at,
      }));
      patch("orchestration_v2_projection_threads", [], (thread) => ({
        ...thread,
        createdAt: at,
        lastVisitedAt: unread ? new Date(Date.parse(at) - 60_000).toISOString() : at,
        ...(settled ? { settledOverride: "settled", settledAt: at } : {}),
        ...(pr === undefined
          ? {}
          : {
              pullRequests: [
                {
                  host: "github.com",
                  repository: "example/repo",
                  number: pr,
                  url: `https://github.com/example/repo/pull/${pr}`,
                  source: "manual",
                  linkedAt: at,
                  snapshot: null,
                  stack: null,
                },
              ],
            }),
      }));
    }
    db.close();
  }
}

/** Chats, bots and a room, made through the app's own API. */
async function seed({ request, server, project, pinsProject, database, work }) {
  const call = async (method, path, data) => {
    const response = await request.fetch(`${server}${path}`, { method, data });
    if (!response.ok())
      throw new Error(`${method} ${path}: ${response.status()} ${await response.text()}`);
    return response.json();
  };
  const post = (path, data) => call("POST", path, data);
  // The server answers its descriptor before it has finished starting.
  const { ticket } = await until("server start", () => post("/api/auth/websocket-ticket"));
  const rpc = await openRpc(server, ticket);
  const { environmentId } = await call("GET", "/.well-known/t3/environment");
  const createProject = async (title, workspaceRoot) => {
    const id = NodeCrypto.randomUUID();
    await post("/api/projects/mutate", {
      type: "project.create",
      commandId: NodeCrypto.randomUUID(),
      projectId: id,
      title,
      workspaceRoot,
    });
    return id;
  };
  const projectId = await createProject("Aurora", project);
  work.projectId = projectId;

  // Until its first probe ends, a provider advertises only a placeholder model.
  const advertised = (run) => until("the replay provider's models", run, 60_000, 250);
  const launch = async (options, title, instanceId, model, ...messages) => {
    const threadId = NodeCrypto.randomUUID();
    const [first, ...rest] = messages;
    await advertised(() =>
      rpc("orchestration.launchThread", {
        commandId: NodeCrypto.randomUUID(),
        threadId,
        projectId,
        title,
        modelSelection: { instanceId, model },
        runtimeMode: "full-access",
        interactionMode: "default",
        ...options,
        workspaceStrategy: { type: "root" },
        initialMessage: { text: first, attachments: [] },
      }),
    );
    for (const message of rest) {
      const { id, text } = typeof message === "string" ? { text: message } : message;
      await rpc("orchestration.dispatchCommand", {
        type: "message.dispatch",
        commandId: NodeCrypto.randomUUID(),
        threadId,
        messageId: id ?? NodeCrypto.randomUUID(),
        text,
        attachments: [],
        dispatchMode: { type: "queue_after_active" },
        createdBy: "user",
        creationSource: "web",
      });
    }
    return threadId;
  };
  const thread = (...args) => launch({}, ...args);
  const bot = async (name, shape, color, rolePrompt, options = {}) =>
    (
      await advertised(() =>
        post("/api/mattr/native-bots", {
          name,
          rolePrompt,
          avatar: { kind: "mascot", shape, color },
          providerInstanceId: "replay-v1",
          model: name.toLowerCase(),
          dailyCheckIns: false,
          ...options,
        }),
      )
    ).bot;
  const say = (id, text) => post(`/api/mattr/native-bots/${id}/message`, { text });

  const chats = Promise.all([
    thread(
      "Migrate old settings files",
      "replay-v1",
      "chat",
      "Old settings files break after the update. Can you migrate them?",
      "Does anything else still read the old font size?",
      "Great. Add a release note and tell me what's left.",
    ),
    thread(
      "Review before the 2.4 release",
      "replay-v2",
      "subagents",
      "Review the release branch and split the work up.",
    ),
    thread(
      "Review every part of the 2.4 release",
      "replay-v2",
      "subagents-many",
      "Review the release branch with forty agents.",
    ),
  ]);
  const statusChats = Promise.all(
    [
      ["status-rows", "row:pill", "row:command"],
      ["status-rows-mixed", "row:pill", "Try both again."],
      ["status-rows-running", "row:command"],
    ].map(async ([scene, ...rest]) => {
      const id = await thread(
        "Fix the scroll pill",
        "replay-v1",
        scene,
        "Fix what is left of the scroll pill, and give us one command for UI captures.",
        ...rest,
      );
      await addStatusRows(database, scene, id);
      return id;
    }),
  );
  const failedStep = thread(
    "Fix the login form",
    "replay-v1",
    "failed-step",
    "Fix the login form and run the tests.",
  );
  const sideAnswers = thread(
    "Tidy the exports",
    "replay-v1",
    "side-answers",
    "Fix the dates in the CSV export.",
    "Now do the same for the PDF export.",
    QUEUED_SIDE_MESSAGE,
  ).then(async (id) => {
    await addStatusRows(database, "side-answers", id);
    return id;
  });
  const [rex, milo, juno, nova] = await Promise.all([
    bot("Rex", 3, "blue", "Keep releases on track."),
    bot("Milo", 5, "orange", "Watch the support inbox."),
    bot("Juno", 8, "green", "Prepare release builds."),
    bot("Nova", 2, "violet", "Watch the inbox."),
  ]);
  const { room } = await post("/api/mattr/native-bot-rooms", {
    title: "Release room",
    memberIds: [rex.id, milo.id],
  });
  // Rex and Nova answer each message sent here while Juno keeps working.
  const { room: liveRoom } = await post("/api/mattr/native-bot-rooms", {
    title: "Launch room",
    memberIds: [nova.id, juno.id, rex.id],
  });
  const ask = (id, text) =>
    post(`/api/mattr/native-bot-rooms/${id}/messages`, {
      text,
      clientNonce: NodeCrypto.randomUUID(),
    });
  await Promise.all([
    say(rex.id, "How is 2.4 looking?").then(() => say(rex.id, "Please add it to the notes.")),
    say(juno.id, "Can you get the 2.4 build ready?"),
    say(nova.id, "Are you there?"),
    ask(room.id, "Where are we on the release?"),
    ask(liveRoom.id, "Morning. Is everyone ready for launch day?"),
  ]);
  const [chat, subagents, subagentsMany] = await chats;
  const [statusRows, statusRowsMixed, statusRowsRunning] = await statusChats;
  const waiting = {};
  if (pinsProject !== undefined) {
    const borealis = await createProject("Borealis", pinsProject);
    const other = (title, options, model = "short") =>
      launch({ projectId: borealis, ...options }, title, "replay-v1", model, `${title}, please.`);
    const approval = await other(
      "Approve the staging deploy",
      { runtimeMode: "approval-required" },
      "approval",
    );
    waiting.approval = [`/${environmentId}/${approval}`, /needs your approval|Staging is live/];
    const question = await other("Ship the new build", {}, "asking");
    waiting.question = [`/${environmentId}/${question}`, "Ship the new build"];
    // Only a bot with a project may run commands, so only one of those asks to.
    const otto = await bot("Otto", 6, "red", "Run the deploys.", {
      projectId: borealis,
      model: "approval",
    });
    await say(otto.id, "Ship the new build to staging.");
    waiting["bot-approval"] = [`/bots/matter/${otto.id}`, /needs your approval|Staging is live/];
    const pinned = [approval, subagents, chat, await other("Tidy the onboarding copy")];
    for (const title of ["Rename the export button", "Speed up search", "Fix the footer links"])
      await other(title);
    for (const title of ["Update the changelog", "Check the crash reports"])
      await thread(title, "replay-v1", "short", `${title}, please.`);
    for (const [index, threadId] of pinned.entries())
      await rpc("orchestration.dispatchCommand", {
        type: "thread.pin",
        commandId: NodeCrypto.randomUUID(),
        threadId,
        orderKey: `a${index}`,
      });
  }
  return {
    // Where each scene is, and words on its page that show once it has loaded.
    scenes: {
      chat: [`/${environmentId}/${chat}`, "ready for review"],
      "chat-scrolled": [`/${environmentId}/${chat}`, "ready for review"],
      subagents: [`/${environmentId}/${subagents}`, "3 subagents"],
      "subagents-many": [`/${environmentId}/${subagentsMany}`, "40 subagents"],
      "status-rows": [`/${environmentId}/${statusRows}`, "Nothing is left open"],
      "status-rows-mixed": [`/${environmentId}/${statusRowsMixed}`, "One agent is done"],
      "status-rows-running": [`/${environmentId}/${statusRowsRunning}`, "Everything checks out"],
      "side-answers": [`/${environmentId}/${await sideAnswers}`, "18 mm on every side"],
      "failed-step": [`/${environmentId}/${await failedStep}`, "Two tests still need work"],
      bot: [`/bots/matter/${rex.id}`, "I can tag the release"],
      "bot-running": [`/bots/matter/${juno.id}`, "Starting with the changes"],
      // Each message sent here lands a reply and ends the run: film it with --do.
      "bot-landing": [`/bots/matter/${nova.id}`, /Ready when you are|Inbox is clear|needs you/],
      "bot-room": [`/bots/matter/rooms/${room.id}`, "Support is quiet"],
      "bot-room-live": [`/bots/matter/rooms/${liveRoom.id}`, "Version 2.4 is ready"],
      settings: ["/settings/appearance", "Color scheme"],
      "pull-requests": ["/pull-requests", "Rename the share menu"],
      "pull-request": [
        `/pull-requests?repository=example/aurora&number=128&selectedProjectId=${projectId}&selectedHost=github.com&selectedEnvironmentId=${environmentId}`,
        "The sheet used to close",
      ],
      usage: ["/usage", "Limits"],
      ...(pinsProject === undefined
        ? {}
        : {
            pins: [`/${environmentId}/${chat}`, "ready for review"],
            groups: [`/${environmentId}/${chat}`, "ready for review"],
            ...waiting,
          }),
    },
    liveUntil: Date.now() + LIVE_RUN_MS - 60_000,
  };
}

async function capture(app, options) {
  const { page, seeded } = app;
  const [path, words] = options.path ? [options.path] : (seeded.scenes[options.scene] ?? []);
  if (path === undefined) throw new Error(`Unknown scene ${options.scene}.\n\n${HELP}`);
  if (
    Date.now() > seeded.liveUntil &&
    ["subagents", "subagents-many", "bot-running", "status-rows-running", "side-answers"].includes(
      options.scene,
    )
  )
    throw new Error("The seeded live runs have ended. Run --stop, then --serve again.");
  NodeFS.mkdirSync(options.out, { recursive: true });
  await page.setViewportSize({ width: options.width, height: options.height });
  const name = options.path ? path.replaceAll(/[^\w]+/g, "-").replace(/^-/, "") : options.scene;
  const files = [];
  for (const theme of options.theme ? [options.theme] : ["light", "dark"]) {
    await page.emulateMedia({ colorScheme: theme });
    await open(app, path, options);
    try {
      await settle(page, options.scene, words);
    } catch (error) {
      const file = NodePath.join(options.out, `${name}-${theme}-failed.png`);
      await page.screenshot({ path: file });
      throw new Error(`${name} never showed its content. It looked like this: ${file}`, {
        cause: error,
      });
    }
    log(`${name} ${theme} ready`);
    const file = NodePath.join(
      options.out,
      `${name}-${theme}${options.frames ? "-frames" : ""}.png`,
    );
    if (options.frames) await recordFrames(app, options, theme, file);
    else {
      if (options.do) await runStep(page, options.do, { theme, startFrames() {} });
      if (options.selector) await visible(page, options.selector).screenshot({ path: file });
      else await page.screenshot({ path: file });
    }
    if (options.scene === "chat-scrolled") await page.mouse.wheel(0, 9_999);
    files.push(file);
  }
  return files;
}

/** Loads the page only when it has to: an unbundled reload costs seconds, a route change none. */
async function open(app, path, options) {
  const { page } = app;
  const at = new URL(page.url());
  // Nothing says when a page of --path has loaded, so that one waits for its requests to end.
  if (app.dirty) {
    await page.evaluate((saved) => {
      localStorage.clear();
      Object.assign(localStorage, saved);
    }, app.storage);
  }
  // A scene waits for its own words instead, since a live room never stops polling.
  if (app.dirty || options.path)
    await page.goto(path, { waitUntil: options.path ? "networkidle" : "load" });
  else if (at.pathname + at.search !== path) {
    await page.evaluate((to) => {
      history.pushState(null, "", to);
      dispatchEvent(new PopStateEvent("popstate"));
    }, path);
  }
  // Whatever a --do step leaves behind must not show in the next capture.
  app.dirty = options.do !== undefined;
}

const visible = (page, selector) => page.locator(selector).filter({ visible: true }).first();

async function settle(page, scene, words) {
  if (words) {
    // The sidebar quotes replies too, so a transcript's words count only in its rows.
    const shown = ["settings", "pull-requests", "pull-request", "usage"].includes(scene)
      ? page.getByText(words)
      : page.locator("[data-timeline-row-id]", { hasText: words });
    await shown.filter({ visible: true }).first().waitFor({ timeout: 45_000 });
  }
  await page.evaluate(() => document.fonts.ready);
  await NodeTimersPromises.setTimeout(600);
  if (scene === "chat-scrolled") {
    await page.mouse.move(page.viewportSize().width / 2, 300);
    await page.mouse.wheel(0, -900);
    await NodeTimersPromises.setTimeout(600);
  }
}

const runStep = async (page, file, helpers) =>
  (await import(`${NodeURL.pathToFileURL(file).href}?at=${Date.now()}`)).default(page, helpers);

/** Films the page and writes evenly spaced frames, labelled with their time, as one PNG. */
async function recordFrames({ context, page }, options, theme, file) {
  const crop = options.selector
    ? await visible(page, options.selector).boundingBox()
    : { x: 0, y: 0, width: options.width, height: options.height };
  const frames = [];
  const cdp = await context.newCDPSession(page);
  cdp.on("Page.screencastFrame", ({ data, metadata, sessionId }) => {
    frames.push({ data, at: metadata.timestamp * 1000 });
    void cdp.send("Page.screencastFrameAck", { sessionId });
  });
  await cdp.send("Page.startScreencast", { format: "jpeg", quality: 90 });
  await until("a first frame", () => frames.length > 0, 5_000, 10);
  let from = Date.now();
  if (options.do) {
    await runStep(page, options.do, { theme, startFrames: () => void (from = Date.now()) });
  }
  await NodeTimersPromises.setTimeout(Math.max(0, from + options.frames - Date.now()));
  await cdp.send("Page.stopScreencast");
  await cdp.detach();

  // The screencast sends a frame only when something painted: hold the last one until then.
  const shown = Array.from({ length: SHEET_FRAMES }, (_, index) => {
    const at = (index * options.frames) / (SHEET_FRAMES - 1);
    return { at, data: (frames.findLast((entry) => entry.at <= from + at) ?? frames[0]).data };
  });
  const width = Math.min(480, Math.max(160, Math.round(crop.width)));
  const scale = width / crop.width;
  // In its own context: a page beside the app's would resize the window being filmed.
  const sheet = await context.browser().newPage();
  await sheet.setViewportSize({ width: 4 * (width + 8) + 8, height: 100 });
  await sheet.setContent(
    `<body style="margin:8px;background:#777;display:grid;grid-template-columns:repeat(4,${width}px);gap:8px;font:12px system-ui;color:#fff">${shown
      .map(
        ({ at, data }) =>
          `<div>${Math.round(at)} ms<div style="overflow:hidden;width:${width}px;height:${Math.round(crop.height * scale)}px"><img src="data:image/jpeg;base64,${data}" style="display:block;width:${options.width * scale}px;margin:${-crop.y * scale}px 0 0 ${-crop.x * scale}px"></div></div>`,
      )
      .join("")}</body>`,
  );
  await sheet.screenshot({ path: file, fullPage: true });
  await sheet.close();
}

/** Sends a request to this checkout's served app; undefined when none is running. */
const askServed = (body) =>
  new Promise((resolve, reject) => {
    const request = NodeHttp.request({ socketPath, method: "POST" }, async (response) => {
      let text = "";
      for await (const chunk of response) text += chunk;
      const answer = JSON.parse(text);
      if (answer.error) reject(new Error(answer.error));
      else resolve(answer);
    });
    request.on("error", (error) =>
      ["ENOENT", "ECONNREFUSED"].includes(error.code) ? resolve(undefined) : reject(error),
    );
    request.end(JSON.stringify(body));
  });

function serve(app, stop) {
  let idle;
  const touch = () => {
    clearTimeout(idle);
    idle = setTimeout(() => stop("15 idle minutes"), IDLE_MS);
  };
  let queue = Promise.resolve();
  NodeFS.rmSync(socketPath, { force: true });
  NodeHttp.createServer(async (request, response) => {
    let text = "";
    for await (const chunk of request) text += chunk;
    const body = JSON.parse(text);
    touch();
    if (body.stop) {
      response.end("{}");
      return stop("--stop");
    }
    // One page, one capture at a time.
    queue = queue
      .then(async () => ({ files: await capture(app, body) }))
      .catch((error) => ({ error: String(error?.stack ?? error) }))
      .then((answer) => void response.end(JSON.stringify(answer)));
  }).listen(socketPath, () => NodeFS.chmodSync(socketPath, 0o600));
  touch();
}

async function main() {
  const { values } = NodeUtil.parseArgs({
    options: {
      scene: { type: "string" },
      path: { type: "string" },
      theme: { type: "string" },
      width: { type: "string", default: "1280" },
      height: { type: "string", default: "860" },
      selector: { type: "string" },
      do: { type: "string" },
      frames: { type: "string" },
      out: { type: "string", default: NodePath.join(CHECKOUT, ".t3/ui-shot") },
      built: { type: "boolean", default: false },
      serve: { type: "boolean", default: false },
      stop: { type: "boolean", default: false },
      help: { type: "boolean", default: false },
    },
  });
  if (values.help) return console.log(HELP);
  if (values.stop) {
    return console.log((await askServed({ stop: true })) ? "Stopped." : "Nothing is served.");
  }
  const wantsCapture = values.scene !== undefined || values.path !== undefined || !values.serve;
  const options = {
    ...values,
    scene: values.scene ?? (values.path === undefined ? "chat" : ""),
    width: Number(values.width),
    height: Number(values.height),
    frames: values.frames === undefined ? undefined : Number(values.frames),
    out: NodePath.resolve(values.out),
    do: values.do === undefined ? undefined : NodePath.resolve(values.do),
  };
  const print = (files) => {
    for (const file of files) console.log(file);
    log("done");
  };
  if (wantsCapture) {
    const answer = await askServed(options);
    if (answer) return print(answer.files);
  } else if (await askServed({ stop: true })) {
    log("replaced the app that was being served");
  }

  let app;
  let stopping;
  const stop = (why) =>
    (stopping ??= (async () => {
      log(`stopping: ${why}`);
      if (options.serve) NodeFS.rmSync(socketPath, { force: true });
      await app?.close();
    })().finally(() => process.exit()));
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, () => stop(signal));
  const starting = startApp(options);
  starting.catch(() => {});
  app = { close: () => starting.then((up) => up.close()) };
  try {
    app = await starting;
    if (wantsCapture) print(await capture(app, options));
    if (options.serve) {
      serve(app, stop);
      console.log(
        `Serving ${app.origin} (PID ${process.pid}). Stop: node matter/ui-shot.mjs --stop`,
      );
      return;
    }
  } catch (error) {
    console.error(error);
    process.exitCode = 1;
  }
  await stop("captured");
}

await main();
