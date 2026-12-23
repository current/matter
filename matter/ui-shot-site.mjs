// The `site-*` scenes of ui-shot.mjs: the pictures on matter.pm. Four made-up projects, their
// chats and one bot, replayed with no model behind them. The replayed agents take the names of
// the ones Matter runs, and the times move back so the week reads as one.

import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";
import * as NodeTimersPromises from "node:timers/promises";

import { frame, live, recording, review, say, think, tool } from "./ui-shot-recordings.mjs";

export const SITE_ADDONS = {
  "matter-bots": { enabled: true },
  "matter-design": { enabled: true },
};

const icon = (fill, path) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="7.5" fill="${fill}"/>${path}</svg>`;
export const SITE_ICONS = {
  harbor: icon(
    "#0f4c5c",
    '<path d="M16 7v17M9 17c0 4 3 7 7 7s7-3 7-7M12 12h8" fill="none" stroke="#fff" stroke-width="2.6" stroke-linecap="round"/><circle cx="16" cy="7.5" r="2.4" fill="#fff"/>',
  ),
  ledger: icon(
    "#2f7d5b",
    '<path d="M9 22v-6M16 22V10M23 22v-9" fill="none" stroke="#fff" stroke-width="3.4" stroke-linecap="round"/>',
  ),
  mugshot: icon(
    "#e2583e",
    '<circle cx="16" cy="13" r="4.6" fill="#fff"/><path d="M7.5 25c1-5 4.4-7 8.5-7s7.5 2 8.5 7z" fill="#fff"/>',
  ),
  pulse: icon(
    "#7a4fd0",
    '<path d="M6 17h5l3-8 4.5 14 3-6H26" fill="none" stroke="#fff" stroke-width="2.7" stroke-linecap="round" stroke-linejoin="round"/>',
  ),
};

/** The projects' folders, each a repository with its icon. */
export function prepareSite(home) {
  return Object.fromEntries(
    Object.entries(SITE_ICONS).map(([name, favicon]) => {
      const root = NodePath.join(home, name);
      NodeFS.mkdirSync(root);
      NodeFS.writeFileSync(NodePath.join(root, "favicon.svg"), favicon);
      const git = (...args) => NodeChildProcess.execFileSync("git", args, { cwd: root });
      git("init", "--quiet", "--initial-branch=main");
      git("add", "--all");
      const who = ["-c", "user.name=Studio", "-c", "user.email=studio@example.invalid"];
      git(...who, "commit", "--quiet", "--message", "Initial commit");
      return [name, root];
    }),
  );
}

const request = (method, params) => ({
  type: "emit_inbound",
  frame: { kind: "request", method, params: { sessionId: "<session-id>", ...params } },
});
const question = recording([
  tool("search", "Search for createSession", "4 results"),
  tool("read", "Read src/auth/sessions.ts", "const sessions = new Map();"),
  tool("read", "Read src/server/deploy.ts"),
  say(
    "Sessions live in a `Map` inside the API process, so every deploy signs people out. I can move them, and one choice is yours.",
  ),
  request("elicitation/create", {
    mode: "form",
    message: "Where should sign-in sessions live?",
    requestedSchema: {
      type: "object",
      title: "Session store",
      properties: {
        choice: {
          type: "string",
          title: "Session store",
          description: "Where should sign-in sessions live?",
          oneOf: [
            {
              const: "postgres",
              title: "Postgres",
              description: "Uses the database you already run. Reads are a little slower.",
            },
            {
              const: "redis",
              title: "Redis",
              description: "Fastest, and sessions expire by themselves. One more service.",
            },
            {
              const: "cookies",
              title: "Signed cookies",
              description: "Nothing to store, but a session can't be ended early.",
            },
          ],
        },
      },
      required: ["choice"],
    },
  }),
  // What follows an answer, for the pictures and demos that give one.
  tool("edit", "Edit src/auth/sessions.ts", "", { runMs: 1_500 }),
  tool("edit", "Edit migrations/0042_sessions.sql", "", { runMs: 1_500 }),
  tool("execute", "pnpm test auth", "Tests  31 passed (31)", { runMs: 1_800 }),
  say(
    "Sessions live in Postgres now, so a deploy no longer signs anyone out. All 31 sign-in tests pass.",
  ),
]);
const approval = recording([
  tool("execute", "pnpm test", "Tests  184 passed (184)", { runMs: 200 }),
  tool("edit", "Edit config/cache.ts"),
  say("The new cache is built and its tests pass. Staging is next, and that needs your OK."),
  frame({
    sessionUpdate: "tool_call",
    toolCallId: "deploy",
    kind: "execute",
    title: "scripts/deploy.sh staging",
    status: "pending",
    rawInput: { command: "scripts/deploy.sh staging" },
  }),
  request("session/request_permission", {
    toolCall: { toolCallId: "deploy", kind: "execute", title: "scripts/deploy.sh staging" },
    options: [
      { optionId: "allow", name: "Allow", kind: "allow_once" },
      { optionId: "deny", name: "Deny", kind: "reject_once" },
    ],
  }),
  tool("execute", "scripts/deploy.sh staging", "Staging is live", { runMs: 1_500 }),
  say("The cache is on staging, and search there answers from it."),
]);
const crops = recording([
  think("The editor has one crop today. I will add the presets beside it."),
  tool("read", "Read src/editor/crop.ts"),
  tool("edit", "Edit src/editor/crop.ts"),
  tool("edit", "Edit src/editor/PresetPicker.tsx"),
  tool("execute", "pnpm test avatar", "Tests  17 passed (17)", { runMs: 300 }),
  say(
    "Added three crop presets to the avatar editor.\n\n| Preset | Ratio | Saved as |\n| --- | --- | --- |\n| Square | 1:1 | 512 × 512 |\n| Portrait | 4:5 | 512 × 640 |\n| Banner | 3:1 | 1500 × 500 |\n\n- The picker sits above the zoom slider and remembers the last preset on each device.\n- Switching keeps the crop centred on the same point, so faces don't jump.\n\nAll 17 avatar tests pass. Do you want a custom ratio as well?",
  ),
]);
const screens = recording([
  tool("read", "Read src/theme.css"),
  tool("edit", "Edit Tonight"),
  tool("edit", "Edit Pick a berth"),
  tool("edit", "Edit Booked"),
  say(
    "Three screens are on the canvas:\n\n- **Tonight** lists the free berths with their price.\n- **Pick a berth** marks yours on the pontoon map.\n- **Booked** is one big berth number, so you can read it from the wheel.\n\nThe orange is the buoy colour from your theme. Move anything you like, or tell me what to change.",
  ),
]);
const PLAN = `# Dark mode for the dashboards

Charts and cards use fixed light colours today, so the work starts with tokens.

## To-dos

- [ ] Move every chart and card colour into CSS tokens with light and dark values.
- [ ] Follow the system's appearance, with a switch in Settings.
- [ ] Give the chart palette dark variants that keep 4.5:1 contrast.
- [ ] Add dark versions of the 12 screenshot tests.
`;
const plan = recording([
  tool("search", "Search for hard-coded colours", "38 results"),
  tool("read", "Read src/charts/palette.ts"),
  tool("execute", "proposed plan"),
  say("The palette is the only part I'd want you to look at closely. Approve it and I'll start."),
]);
const REVIEWERS = [
  ["api", "Check the booking API", ["Read src/api/bookings.ts", "Read src/api/rates.ts"]],
  ["ui", "Go through the calendar", ["Read src/ui/Calendar.tsx", "Read src/ui/Berth.tsx"]],
  ["tests", "Find the slow tests", ["Read test/booking.test.ts", "Read test/clock.ts"]],
  ["docs", "Draft the release notes", ["Read CHANGELOG.md", "Read docs/upgrade.md"]],
];
const rex = recording(
  [say("I'll watch the harbor release and tell you when something needs a decision.")],
  [
    tool("read", "Read CHANGELOG.md"),
    tool("execute", "gh pr list --label 2.4", "3 open"),
    say(
      "Nearly there. Two of the three open pull requests are approved, and one still needs a look from you.\n\n| Pull request | State |\n| --- | --- |\n| Calendar keyboard support | Approved |\n| Faster berth search | Approved |\n| New rates for winter | Waits on you |\n\nThe release notes are drafted. I left out the rate change until you've read it.",
    ),
  ],
  [
    tool("execute", "vp run e2e", "Tests  64 passed (64)", { runMs: 300 }),
    say(
      "Will do. The end-to-end tests are green too, so your read is the last thing 2.4 waits on.",
    ),
  ],
);
const short = (text) => recording([say(text)]);

/** Model name to recording, by agent: `replay-<name>` in the app's settings. */
export const SITE_AGENTS = {
  claude: {
    question,
    crops,
    plan,
    screens,
    rex,
    done: short("Done. The tests pass and nothing else changed."),
  },
  codex: { approval, done: short("Done. It is about three times faster on a slow connection.") },
  cursor: { done: short("Done."), upload: recording(live("Running the upload test in a loop.")) },
  // Subagents need ACP v2, so the second Claude account speaks it.
  "claude-v2": {
    agents: review(REVIEWERS, "Four agents are on it. I'll sum up as they finish."),
    // Named like the other account's, so a chat can move here when that one is out of usage.
    question: review(REVIEWERS, "Carrying on from here."),
  },
};

export const limits = (...windows) => ({
  checkedAt: new Date().toISOString(),
  windows: windows.map(([kind, label, usedPercent, hours, windowDurationMins]) => ({
    id: kind,
    kind,
    label,
    usedPercent,
    resetsAt: new Date(Date.now() + hours * 3_600_000).toISOString(),
    windowDurationMins,
  })),
});
export const session = (used, hours) => ["session", "5-hour", used, hours, 300];
export const weekly = (used, hours) => ["weekly", "Weekly", used, hours, 10_080];
const claude = { driver: "claudeAgent", model: "Opus 5.6" };
/** How each replayed agent shows in the app. A capture step can change it before a page loads. */
export const SHOWN_AS = {
  "replay-claude": {
    ...claude,
    displayName: "Claude",
    usageLimits: limits(session(34, 2.2), weekly(58, 61)),
  },
  "replay-claude-v2": {
    ...claude,
    displayName: "Claude work",
    usageLimits: limits(session(12, 3.7), weekly(21, 118)),
  },
  "replay-codex": {
    driver: "codex",
    displayName: "Codex",
    model: "GPT-6.2 Codex",
    usageLimits: limits(session(22, 1.4), weekly(41, 87)),
  },
  "replay-cursor": {
    driver: "cursor",
    displayName: "Cursor",
    model: "Composer 3",
    usageLimits: limits(["monthly", "Monthly", 47, 210, 43_200]),
  },
};

/** The review's subagents run on every agent there is. */
const SUBAGENTS_ON = {
  "Check the booking API": "replay-codex",
  "Find the slow tests": "replay-cursor",
};

function relabel(source) {
  if (Array.isArray(source)) return source.map(relabel);
  if (source === null || typeof source !== "object") return source;
  const instance = "providerInstanceId" in source && SUBAGENTS_ON[source.title];
  const value = instance ? { ...source, providerInstanceId: instance } : source;
  const next = Object.fromEntries(
    Object.entries(value).map(([key, entry]) => {
      const shown = SHOWN_AS[key];
      return [key, shown && entry?.driver ? { ...entry, driver: shown.driver } : relabel(entry)];
    }),
  );
  const shown = SHOWN_AS[value.instanceId ?? value.providerInstanceId];
  if (!shown || value.driver !== "acpRegistry") return next;
  if (!Array.isArray(value.models)) return { ...next, driver: shown.driver };
  const { iconUrl: _, badgeLabel: __, ...provider } = next;
  return {
    ...provider,
    driver: shown.driver,
    displayName: shown.displayName,
    ...(shown.driver === "claudeAgent" ? { accentColor: "#d97757" } : {}),
    auth: {
      status: "authenticated",
      type: "subscription",
      ...(shown.plan ? { label: shown.plan } : {}),
    },
    models: next.models.map((model) => ({ ...model, name: shown.model, shortName: shown.model })),
    ...(shown.usageLimits ? { usageLimits: shown.usageLimits } : {}),
  };
}

/** Rewrites what the server sends the page, so replayed agents carry real agents' names. */
export async function relabelSite(page) {
  // Shortcuts read as they do on a Mac.
  await page.addInitScript(() =>
    Object.defineProperty(navigator, "platform", { get: () => "MacIntel" }),
  );
  await page.routeWebSocket(/\/ws\?/, (socket) => {
    const server = socket.connectToServer();
    let parts = "";
    server.onMessage((message) => {
      if (typeof message !== "string") return socket.send(message);
      // Every part of a large message but the last opens with a record separator
      // (packages/shared/src/socketFrameParts.ts).
      if (message.startsWith("\u001e")) return void (parts += message.slice(1));
      const whole = parts + message;
      parts = "";
      socket.send(whole.includes("replay-") ? JSON.stringify(relabel(JSON.parse(whole))) : whole);
    });
  });
}

const ISO = /\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z/g;
/** Moves everything a chat's rows say about time back by `minutes`. */
function age(database, threadId, minutes) {
  const db = new NodeSqlite.DatabaseSync(database, { timeout: 30_000 });
  const back = (text) =>
    text.replace(ISO, (at) => new Date(Date.parse(at) - minutes * 60_000).toISOString());
  const tables = db
    .prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'orchestration_v2_projection_%'",
    )
    .all();
  db.exec("BEGIN IMMEDIATE");
  for (const { name } of tables) {
    const columns = db.prepare(`SELECT name FROM pragma_table_info('${name}')`).all();
    if (!columns.some((column) => column.name === "thread_id")) continue;
    for (const row of db.prepare(`SELECT * FROM ${name} WHERE thread_id = ?`).all(threadId))
      for (const [column, value] of Object.entries(row)) {
        if (typeof value !== "string" || back(value) === value) continue;
        db.prepare(`UPDATE ${name} SET ${column} = ? WHERE thread_id = ? AND ${column} = ?`).run(
          back(value),
          threadId,
          value,
        );
      }
  }
  db.exec("COMMIT");
  db.close();
}

/** Turns the plan chat's placeholder step into the plan only a real agent's plan mode sends. */
async function addPlan(database, threadId) {
  const db = new NodeSqlite.DatabaseSync(database, { timeout: 30_000 });
  const items = "orchestration_v2_projection_turn_items";
  const find = db.prepare(
    `SELECT rowid AS id, payload_json FROM ${items} WHERE thread_id = ? AND payload_json LIKE '%proposed plan%'`,
  );
  let row;
  for (let tries = 0; !row && tries < 120; tries += 1) {
    row = find.get(threadId);
    if (!row) await NodeTimersPromises.setTimeout(250);
  }
  // Its last words follow the step.
  await NodeTimersPromises.setTimeout(1_500);
  const { type: _, ...step } = JSON.parse(row.payload_json);
  const base = Object.fromEntries(
    "id threadId runId nodeId providerThreadId providerTurnId nativeItemRef parentItemId ordinal status startedAt completedAt updatedAt"
      .split(" ")
      .map((key) => [key, step[key]]),
  );
  const planId = `plan:${threadId}`;
  const item = {
    ...base,
    title: null,
    type: "proposed_plan",
    planId,
    markdown: PLAN,
    streaming: false,
  };
  db.prepare(`UPDATE ${items} SET type = 'proposed_plan', payload_json = ? WHERE rowid = ?`).run(
    JSON.stringify(item),
    row.id,
  );
  const { runId, nodeId } = step;
  const saved = { id: planId, threadId, runId, nodeId, status: "active", kind: "proposed_plan" };
  db.prepare(
    `INSERT INTO orchestration_v2_projection_plans
      (plan_id, thread_id, run_id, node_id, kind, status, payload_json)
      VALUES (?, ?, ?, ?, 'proposed_plan', 'active', ?)`,
  ).run(planId, threadId, runId, nodeId, JSON.stringify({ ...saved, markdown: PLAN }));
  db.close();
}

/** title, project, status, the rest */
const TASKS = [
  ["Add a custom ratio to the crop presets", "mugshot", "todo", { priority: "medium" }],
  ["Retry failed upload parts with backoff", "mugshot", "todo", { priority: "high" }],
  ["Show coupon savings on the receipt", "ledger", "todo", { priority: "low" }],
  ["Translate the pricing page into German", "harbor", "todo", {}],
  ["Fix the flaky upload test", "mugshot", "in_progress", { priority: "high" }],
  ["Review the 2.4 release", "harbor", "in_progress", { priority: "medium" }],
  [
    "Dark mode for the dashboards",
    "pulse",
    "in_review",
    { priority: "medium", note: "Tokens first, then the chart palette." },
  ],
  ["Speed up large uploads", "mugshot", "done", { priority: "medium" }],
  ["Rate limit the public API", "ledger", "done", { priority: "high" }],
];

const DONE_CHATS = [
  // project, agent, title, minutes ago
  ["mugshot", "codex", "Speed up large uploads", 96],
  ["ledger", "cursor", "Rate limit the public API", 171],
  ["ledger", "claude", "Apply coupons before tax", 1_490],
  ["harbor", "codex", "Rename berths to moorings", 1_610],
  ["pulse", "claude", "Signup funnel chart", 1_702],
  ["ledger", "cursor", "Invoice PDF margins", 3_120],
  ["harbor", "claude", "Offline tide tables", 4_420],
];

export async function seedSite({
  post,
  rpc,
  environmentId,
  createProject,
  advertised,
  launch,
  siteProjects,
  database,
}) {
  const projects = {};
  for (const [name, root] of Object.entries(siteProjects))
    projects[name] = await createProject(name, root);
  const start = (project, agent, title, model, prompt, options) =>
    launch({ projectId: projects[project], ...options }, title, `replay-${agent}`, model, prompt);
  const designChat = await start(
    "harbor",
    "claude",
    "Booking screens",
    "screens",
    "Draw the booking flow for a phone: tonight's free berths, the pontoon map, and a page once it's booked.",
  );
  const cropsChat = await start(
    "mugshot",
    "claude",
    "Avatar crop presets",
    "crops",
    "Add square, portrait and banner crop presets to the avatar editor, and remember the last one people used.",
  );
  const planChat = await start(
    "pulse",
    "claude",
    "Dark mode for dashboards",
    "plan",
    "Plan dark mode for the dashboards.",
  );
  const done = await Promise.all(
    DONE_CHATS.map(async ([project, agent, title, minutes]) => [
      await start(project, agent, title, "done", `${title}, please.`),
      minutes,
    ]),
  );
  const [upload, agents, approvalChat, questionChat, { bot }] = await Promise.all([
    start(
      "mugshot",
      "cursor",
      "Fix the flaky upload test",
      "upload",
      "The upload test fails about one run in ten. Find out why and fix it.",
    ),
    start(
      "harbor",
      "claude-v2",
      "Review the 2.4 release",
      "agents",
      "Split the 2.4 review across a few agents and tell me what blocks the release.",
    ),
    start(
      "harbor",
      "codex",
      "Deploy the new cache",
      "approval",
      "Build the search cache and put it on staging.",
      { runtimeMode: "approval-required" },
    ),
    start(
      "ledger",
      "claude",
      "Persist sign-in sessions",
      "question",
      "Move sign-in sessions out of memory so they survive deploys.",
    ),
    advertised(() =>
      post("/api/mattr/native-bots", {
        name: "Rex",
        rolePrompt: "Keep the harbor releases on track.",
        avatar: { kind: "mascot", shape: 3, color: "black" },
        providerInstanceId: "replay-claude",
        model: "rex",
        dailyCheckIns: false,
      }),
    ),
  ]);
  for (const text of [
    "You're on harbor releases. Keep an eye on 2.4.",
    "How is 2.4 looking?",
    "Good. Put the rates in the notes once I approve it.",
  ])
    await post(`/api/mattr/native-bots/${bot.id}/message`, { text });
  // The chats have to end before their times move.
  await NodeTimersPromises.setTimeout(6_000);
  await addPlan(database, planChat);
  for (const [title, project, status, rest] of TASKS)
    await post("/api/mattr/tasks", { title, projectId: projects[project], status, ...rest });
  age(database, cropsChat, 14);
  age(database, planChat, 11);
  for (const [id, minutes] of done) age(database, id, minutes);
  age(database, upload, 6);
  age(database, agents, 3);
  age(database, approvalChat, 9);
  age(database, questionChat, 2);
  age(database, designChat, 31);
  for (const id of [
    cropsChat,
    designChat,
    planChat,
    ...done.map(([id]) => id).filter((_, index) => index !== 0),
  ])
    await rpc("orchestration.dispatchCommand", {
      type: "thread.visit",
      commandId: NodeCrypto.randomUUID(),
      threadId: id,
      visitedAt: new Date().toISOString(),
    });
  const work = await seedDesign(rpc, projects.harbor, designChat);
  return {
    "site-question": [`/${environmentId}/${questionChat}`, "one choice is yours"],
    "site-approval": [`/${environmentId}/${approvalChat}`, "needs your OK"],
    "site-agents": [`/${environmentId}/${agents}`, "4 subagents"],
    "site-chat": [`/${environmentId}/${cropsChat}`, "custom ratio"],
    "site-plan": [`/${environmentId}/${planChat}`, "Approve it"],
    "site-bot": [`/bots/matter/${bot.id}`, "your read is"],
    "site-design": [`/design/${work}`],
  };
}

/** Three phone screens of the made-up marina app, put on a canvas through the editor's own edits. */
async function seedDesign(rpc, projectId, threadId) {
  const workId = `work-${NodeCrypto.randomUUID()}`;
  const work = await rpc("matterDesign.create", { id: workId, title: "Harbor booking", projectId });
  const pageId = work.pages[0].id;
  const ink = "#10272e";
  const page = `width:390px;height:844px;background:#f4f1ea;color:${ink};font-family:Geist,system-ui,sans-serif;position:relative;overflow:hidden`;
  const row = (berth, detail, price, taken) =>
    `<div style="display:flex;align-items:center;padding:17px 0;border-top:1px solid #d9d3c6;${taken ? "opacity:.42" : ""}"><div style="width:64px;font-size:30px;font-weight:600;letter-spacing:-1px">${berth}</div><div style="flex:1"><div style="font-size:15px;font-weight:500">${detail}</div><div style="font-size:13px;color:#5f6f72;margin-top:2px">${taken ? "Taken tonight" : "Power and water"}</div></div><div style="font-size:15px;font-weight:500">${price}</div></div>`;
  const button = (label) =>
    `<div style="position:absolute;left:24px;right:24px;bottom:40px;height:56px;border-radius:14px;background:${ink};color:#f4f1ea;display:flex;align-items:center;justify-content:center;font-size:17px;font-weight:600">${label}</div>`;
  const boat = (x, y, angle, fill) =>
    `<path transform="translate(${x} ${y}) rotate(${angle})" d="M0-30C9-17 11 4 8 28H-8C-11 4-9-17 0-30Z" fill="${fill}"/>`;
  const frames = [
    [
      "Tonight",
      `<div style="padding:72px 24px 0"><div style="font-size:15px;color:#5f6f72">Tuesday 23 December</div><div style="font-size:44px;line-height:46px;font-weight:600;letter-spacing:-1.8px;margin-top:8px">Six berths free tonight</div><div style="margin-top:34px">${row("A4", "Up to 12 m", "£38")}${row("A7", "Up to 12 m", "£38")}${row("B2", "Up to 15 m", "£46", true)}${row("B5", "Up to 15 m", "£46")}${row("C1", "Up to 20 m", "£61")}${row("C3", "Up to 20 m", "£61")}</div></div>${button("Book a berth")}`,
    ],
    [
      "Pick a berth",
      `<svg width="390" height="470" viewBox="0 0 390 470" style="position:absolute;left:0;top:0;display:block"><rect width="390" height="470" fill="#0f4c5c"/><path d="M196 470V96M60 190h272M60 320h272" stroke="#f4f1ea" stroke-width="13" fill="none"/>${boat(92, 150, 0, "#7fa6ac")}${boat(144, 150, 0, "#7fa6ac")}${boat(250, 150, 0, "#7fa6ac")}${boat(92, 280, 0, "#7fa6ac")}${boat(250, 280, 0, "#7fa6ac")}${boat(302, 280, 0, "#7fa6ac")}${boat(144, 280, 0, "#ff7a3d")}${boat(302, 410, 0, "#7fa6ac")}${boat(92, 410, 0, "#7fa6ac")}</svg><div style="position:absolute;left:24px;right:24px;top:502px"><div style="font-size:44px;line-height:46px;font-weight:600;letter-spacing:-1.8px">B5</div><div style="font-size:17px;line-height:25px;color:#40545a;margin-top:10px">Second pontoon, starboard side. Sheltered from the west, with 3.2 m of water at low tide.</div></div>${button("Hold B5 for £46")}`,
    ],
    [
      "Booked",
      `<div style="position:absolute;inset:0;background:#ff7a3d"></div><div style="position:absolute;left:24px;right:24px;top:72px"><div style="font-size:15px;font-weight:500">Booked for tonight</div><div style="font-size:176px;line-height:168px;font-weight:600;letter-spacing:-12px;margin-top:20px">B5</div></div><div style="position:absolute;left:24px;right:24px;top:470px"><div style="display:flex;justify-content:space-between;padding:16px 0;border-top:1.5px solid ${ink};font-size:17px"><span>Arrive before</span><span style="font-weight:600">20:40</span></div><div style="display:flex;justify-content:space-between;padding:16px 0;border-top:1.5px solid ${ink};font-size:17px"><span>High water</span><span style="font-weight:600">19:12</span></div><div style="display:flex;justify-content:space-between;padding:16px 0;border-top:1.5px solid ${ink};font-size:17px"><span>Gate code</span><span style="font-weight:600">4417</span></div></div>${button("Directions to B5")}`,
    ],
  ];
  await rpc("matterDesign.restoreFrames", {
    workId,
    pageId,
    removeFrameIds: [],
    frames: frames.map(([title], index) => ({
      id: `screen-${index + 1}`,
      title,
      x: index * 450,
      y: 0,
      width: 390,
      height: 844,
      revision: 1,
      layers: { roots: [], nodes: [] },
    })),
  });
  for (const [index, [, html]] of frames.entries())
    await rpc("matterDesign.editLayers", {
      workId,
      pageId,
      edit: {
        frameId: `screen-${index + 1}`,
        mutationId: NodeCrypto.randomUUID(),
        operations: [
          { type: "insert_html", parentId: null, html: `<div style="${page}">${html}</div>` },
        ],
      },
    });
  await rpc("matterDesign.bindChat", { workId, pageId, threadId });
  return workId;
}
