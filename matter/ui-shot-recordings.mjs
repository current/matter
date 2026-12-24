// What the agents in `ui-shot.mjs`'s scenes say and do: recordings for the dev replay agent
// (apps/server/scripts/dev-replay-agent.ts, `--recordings`), built here so no transcript is kept.

const frame = (update, sessionId = "<session-id>", afterMs) => ({
  type: "emit_inbound",
  frame: { kind: "notification", method: "session/update", params: { sessionId, update } },
  ...(afterMs === undefined ? {} : { afterMs }),
});
const PROMPT = {
  type: "expect_outbound",
  frame: { kind: "request", method: "session/prompt", params: "<any>" },
};
const DONE = {
  type: "emit_inbound",
  frame: { kind: "response", method: "session/prompt", result: { stopReason: "end_turn" } },
};
/** `endMs` is how long after a turn's last frame its run ends. */
const recordingEndingAfter = (endMs, ...turns) =>
  turns
    .flatMap((turn) => [
      PROMPT,
      ...turn.flat(),
      endMs === undefined ? DONE : { ...DONE, afterMs: endMs },
    ])
    .map((entry) => JSON.stringify(entry))
    .join("\n");
const recording = (...turns) =>
  turns
    .flatMap((turn) => [PROMPT, ...turn.flat(), DONE])
    .map((entry) => JSON.stringify(entry))
    .join("\n");

let toolId = 0;
const say = (text) =>
  frame({ sessionUpdate: "agent_message_chunk", content: { type: "text", text } });
const think = (text) =>
  frame({ sessionUpdate: "agent_thought_chunk", content: { type: "text", text } });
/** One tool call; `runMs` is how long it shows as running. */
const tool = (
  kind,
  title,
  output = "",
  { runMs = 60, afterMs = 60, status = "completed" } = {},
) => {
  const toolCallId = `tool-${++toolId}`;
  const path = `<workspace>/${title.split(" ").at(-1)}`;
  const rawInput =
    kind === "execute" ? { command: title } : kind === "search" ? { pattern: title } : { path };
  return [
    frame(
      { sessionUpdate: "tool_call", toolCallId, kind, title, status: "in_progress", rawInput },
      undefined,
      afterMs,
    ),
    frame(
      {
        sessionUpdate: "tool_call_update",
        toolCallId,
        status,
        content: [{ type: "content", content: { type: "text", text: output } }],
      },
      undefined,
      runMs,
    ),
  ];
};

/** A line a bot sends before it is done, through the tool its prompt names for that. */
const tell = (message, { runMs = 60, afterMs = 60 } = {}) => {
  const toolCallId = `tool-${++toolId}`;
  const call = {
    toolCallId,
    title: "matter_bot_message_user",
    rawInput: { server: "t3-code", tool: "matter_bot_message_user", message },
    _meta: { is_mcp_tool_call: true },
  };
  return [
    frame({ sessionUpdate: "tool_call", ...call, status: "in_progress" }, undefined, afterMs),
    frame(
      {
        sessionUpdate: "tool_call_update",
        ...call,
        status: "completed",
        rawOutput: { sentMessage: message, message: "Shown in your chat." },
      },
      undefined,
      runMs,
    ),
  ];
};

/** Steps a live run repeats for about 25 minutes, so a served app still has one running. */
const LIVE_STEPS = [
  ["read", "Read src/release/checklist.ts"],
  ["search", "unreleased changes"],
  ["execute", "vp test run src/release"],
  ["read", "Read CHANGELOG.md"],
  ["execute", "vp run build"],
  ["edit", "Edit docs/release-notes.md"],
];
const LIVE_MS = 25 * 60_000;
const STEP_MS = 2_500;

const live = (opening) => [
  think("Checking what changed since the last release before I answer."),
  say(opening),
  ...Array.from({ length: LIVE_MS / STEP_MS }, (_, index) => {
    const [kind, title] = LIVE_STEPS[index % LIVE_STEPS.length];
    return tool(kind, title, "ok", { runMs: STEP_MS - 100, afterMs: 100 });
  }),
];

const chat = recording(
  [
    think("The settings file moved between versions. I will check how it is read, then change it."),
    tool(
      "read",
      "Read src/settings/load.ts",
      'export async function loadSettings(path: string) {\n  const raw = await readFile(path, "utf8");\n  return decode(JSON.parse(raw));\n}',
    ),
    tool("search", "Search for settings.json", "src/settings/load.ts\nsrc/settings/save.ts"),
    say("Settings are read in one place, so the migration can run there, before decoding."),
    tool("edit", "Edit src/settings/load.ts"),
    tool("edit", "Edit src/settings/migrate.ts"),
    tool(
      "execute",
      "vp test run src/settings",
      " ✓ src/settings/load.test.ts (9 tests) 21ms\n ✓ src/settings/migrate.test.ts (6 tests) 12ms\n\n Tests  15 passed (15)",
      { runMs: 1_200 },
    ),
    say(
      "## Settings migrate on first launch\n\nThe loader upgrades a version 1 file once and writes it back, so every later read takes the fast path.\n\n- `load.ts` checks the version before decoding\n- `migrate.ts` holds one function per version step\n- An unreadable file is moved aside, never overwritten\n\n```ts\nexport function migrate(file: SettingsFile): SettingsV2 {\n  if (file.version === 2) return file;\n  return { version: 2, fontSize: { ui: file.fontSize, code: file.fontSize } };\n}\n```\n\nAll 15 tests pass.",
    ),
  ],
  [
    tool("search", "Search for fontSize", "src/ui/theme.ts\nsrc/ui/editor.ts"),
    tool("read", "Read src/ui/theme.ts", "export const fontSize = settings.fontSize.ui;"),
    tool("read", "Read src/ui/editor.ts", "export const codeSize = settings.fontSize.code;"),
    say(
      "Both readers already use the new shape. This is what each one reads now:\n\n| File | Before | Now |\n| --- | --- | --- |\n| `theme.ts` | `fontSize` | `fontSize.ui` |\n| `editor.ts` | `fontSize` | `fontSize.code` |\n| `print.ts` | fixed 11pt | `fontSize.ui` |\n\nThe printed page used a fixed size, so a reader who had raised the interface size still got small print. It follows the interface size now, with 9pt as the smallest.\n\n1. Open **Settings → Appearance** and raise the interface size.\n2. Print any document.\n3. The preview shows the larger text.\n\n> Files saved by older versions keep one size for both until the reader changes either.",
    ),
  ],
  [
    think("They want the release note and to know whether anything is left."),
    tool("edit", "Edit CHANGELOG.md"),
    tool("execute", "vp run check src/settings", "Found 0 warnings and 0 errors.", { runMs: 900 }),
    say(
      "The release note is in `CHANGELOG.md`:\n\n> **Interface and code text have their own sizes.** Your current size is kept for both.\n\nNothing else is left. Lint and types are clean, and the change is ready for review.",
    ),
    // A status row under a finished reply, as when the context is compacted at a turn's end.
    frame({
      sessionUpdate: "compaction_update",
      compactionId: "compaction-1",
      status: "completed",
    }),
  ],
);

/** Rows the replay agent cannot send: steps and prompts with these words become them once stored. */
const statusStep = (key) => tool("execute", `row:${key}`, "", { runMs: 20, afterMs: 20 });
const statusOpening = [
  tool("read", "Read src/chat/ScrollPill.tsx"),
  tool("search", "Search for scrollToEnd", "3 results"),
  say(
    "The scroll pill has five defects left. One agent is fixing those, and another is making a single command for UI captures. I'll report back as they finish.",
  ),
];
const statusRows = recording(
  statusOpening,
  [
    tool("execute", "git fetch origin", "", { runMs: 40 }),
    say("The branch is current. Running the chat tests next."),
    tool("execute", "vp test run src/chat", "Tests  61 passed (61)", { runMs: 80 }),
    statusStep("compaction"),
    statusStep("capture"),
    say(
      "Both agents are done. The scroll pill now fades when mentions open, leaves in place, and gives focus back to the composer. Captures take one command, which starts the app on throwaway data and writes a light and a dark picture.",
    ),
  ],
  [
    tool("read", "Read test-results/web.txt", "Tests  412 passed (412)"),
    say(
      "The web tests that could not start on the Mac pass here too, so both changes can land together. Nothing is left open.",
    ),
  ],
);
const statusRowsMixed = recording(
  statusOpening,
  [
    tool("execute", "vp test run src/chat", "Tests  61 passed (61)", { runMs: 80 }),
    statusStep("agent-failed"),
    statusStep("command-failed"),
    statusStep("compaction"),
    say(
      "The capture agent stopped before it finished, and the web tests did not start on the Mac. I'm trying both again on Matter Cloud 1.",
    ),
  ],
  [
    statusStep("capture"),
    statusStep("command"),
    statusStep("waiting"),
    say("One agent is done. The other one needs you before it can go on."),
  ],
);
const LIVE_COMMAND = {
  kind: "execute",
  title: "vp test run scripts/dev-replay-agent.test.ts && vp run knip",
  rawInput: {
    command: "vp test run scripts/dev-replay-agent.test.ts && vp run knip",
    description: "Run the replay agent tests and unused-code check together",
  },
};
// Replay cuts long pauses short, so a step that stays running keeps reporting that it does.
const liveCommand = (...beside) => [
  frame({
    sessionUpdate: "tool_call",
    toolCallId: "live-command",
    status: "in_progress",
    ...LIVE_COMMAND,
  }),
  ...beside,
  ...Array.from({ length: LIVE_MS / STEP_MS }, () =>
    frame(
      { sessionUpdate: "tool_call_update", toolCallId: "live-command", status: "in_progress" },
      undefined,
      STEP_MS,
    ),
  ),
];
// Ends on a notice, so the live row stands under its steps.
const statusRowsRunning = recording(statusOpening, [
  tool("read", "Read src/chat/MessagesTimeline.tsx"),
  tool("search", "Search for data-scroll-anchor", "8 results"),
  tool("execute", "vp run check src/chat", "Found 0 warnings and 0 errors."),
  statusStep("compaction"),
  statusStep("capture"),
  say("The captures take one command now. Checking what the pill work left over."),
  think(
    "Everything checks out: the types pass across the full range on Mac for the first two commits, and the added files pass too. What is left is the replay agent tests and the unused-code check.",
  ),
  say(
    "The pill work is clean on the Mac. I'm running the replay agent tests here while another agent checks every scene.",
  ),
  tool("execute", "vp test run src/replay", "1 failed", { status: "failed" }),
  statusStep("active"),
  ...liveCommand(statusStep("command-failed")),
]);
/** Side answers are stored where Claude posted them: above the message they answer. */
const sideAnswers = recording(
  [
    tool("read", "Read src/export/csv.ts"),
    tool("execute", "vp test run src/export", "Tests  18 passed (18)", { runMs: 80 }),
    statusStep("side-answer-dates"),
    tool("edit", "Edit src/export/csv.ts"),
    statusStep("side-message-dates"),
    tool("execute", "vp run check src/export", "Found 0 warnings and 0 errors.", { runMs: 80 }),
    say("The export writes ISO dates now, and quotes any name that holds a comma."),
  ],
  [
    tool("read", "Read src/export/pdf.ts"),
    statusStep("side-answer-paper"),
    tool("search", "Search for pageSize", "4 results"),
    statusStep("side-message-paper"),
    statusStep("side-answer-margins"),
    statusStep("side-message-margins"),
    ...liveCommand(statusStep("side-answer-queued")),
  ],
);
const PILL_AGENT = {
  childThreadId: "thread:subagent:pill",
  title: "Scroll pill leftovers",
  result:
    "All five pill defects are fixed, none skipped, and pushed to matter/pill-leftovers. The types and the 61 chat tests pass.",
};
const CAPTURE_AGENT = {
  childThreadId: "thread:subagent:capture",
  title: "One command for UI captures on Matter Cloud 1",
  result:
    "node matter/ui-shot.mjs works for all seven scenes and takes about a minute the first time.",
};
const notice = (source, summary) => ({
  type: "notification",
  source,
  outcome: "completed",
  summary,
});
const LONG_AGENT = {
  childThreadId: "thread:subagent:long",
  title: "Check every scene on the Mac, on both cloud hosts and in a fresh checkout",
};
/** Has its own thread, which waits for an approval. */
export const ASKING_AGENT = {
  childThreadId: "thread:subagent:asking",
  title: "Release the captures to the shared drive",
};
export const STATUS_ROW_AGENTS = {
  "status-rows": [PILL_AGENT, CAPTURE_AGENT],
  "status-rows-mixed": [
    PILL_AGENT,
    CAPTURE_AGENT,
    { ...LONG_AGENT, status: "failed", result: null },
    { ...ASKING_AGENT, status: "waiting", result: null },
  ],
  "status-rows-running": [CAPTURE_AGENT, { ...LONG_AGENT, status: "running", result: null }],
  "side-answers": [],
};
const openAgent = (scene, { childThreadId, title }, status) => ({
  type: "subagent",
  status,
  subagentId: `node:${scene}:${childThreadId}`,
  origin: "provider_native",
  driver: "claudeAgent",
  providerInstanceId: "claudeAgent",
  childThreadId,
  prompt: title,
  title,
  result: null,
});
const agentNotice = ({ childThreadId, title }) =>
  notice({ kind: "background_task", work: "subagent", childThreadId }, `${title} finished`);
export const STATUS_ROW_ITEMS = {
  "row:pill": agentNotice(PILL_AGENT),
  "row:capture": agentNotice(CAPTURE_AGENT),
  "row:compaction": {
    type: "compaction",
    driver: "claudeAgent",
    beforeTokenCount: 310_000,
    afterTokenCount: 26_800,
  },
  "row:command": notice(
    { kind: "background_command" },
    'Command "Run the web tests that did not start on the Mac" finished',
  ),
};
Object.assign(STATUS_ROW_ITEMS, {
  "row:agent-failed": { ...agentNotice(LONG_AGENT), outcome: "failed" },
  "row:command-failed": {
    ...STATUS_ROW_ITEMS["row:command"],
    outcome: "failed",
    summary: 'Command "Run the web tests that did not start on the Mac" failed (exit 1)',
  },
  "row:waiting": openAgent("status-rows-mixed", ASKING_AGENT, "waiting"),
  "row:active": openAgent("status-rows-running", LONG_AGENT, "running"),
});
const sideMessage = (messageId, text, status) => ({
  id: `turn-item:side:${messageId}`,
  type: "user_message",
  messageId,
  text,
  status,
  inputIntent: "steer",
  attachments: [],
  createdBy: "user",
  creationSource: "web",
});
const sideAnswer = (messageId, text) => {
  const native = encodeURIComponent(`side-answer:${messageId}`);
  return {
    id: `turn-item:provider:claudeAgent:native-item:${native}`,
    type: "assistant_message",
    messageId: `message:provider:claudeAgent:native-item:${native}`,
    text,
    status: "completed",
    streaming: false,
    delivery: "async",
  };
};
/** Waits in the queue for the live turn's end. */
export const QUEUED_SIDE_MESSAGE = {
  id: "side-message-queued",
  text: "After that, can you check whether the spreadsheet export has the same problem?",
};
Object.assign(STATUS_ROW_ITEMS, {
  "row:side-answer-dates": sideAnswer(
    "side-message-dates",
    '**Side answer** to "Do the dates stay in the reader\'s own format?" while the run continues\n\nNo. The file holds ISO dates, so every spreadsheet reads them the same way.',
  ),
  "row:side-message-dates": sideMessage(
    "side-message-dates",
    "Do the dates stay in the reader's own format?",
    "completed",
  ),
  "row:side-answer-paper": sideAnswer(
    "side-message-paper",
    '**Side answer** to "Which paper size does it use?" while the run continues\n\nIt is fixed to A4 in `pdf.ts`. I haven\'t seen a setting for it.',
  ),
  "row:side-message-paper": sideMessage(
    "side-message-paper",
    "Which paper size does it use?",
    "pending",
  ),
  "row:side-answer-margins": sideAnswer(
    "side-message-margins",
    '**Side answer** to "And the margins?" while the run continues\n\n18 mm on every side, from the same file.',
  ),
  "row:side-message-margins": sideMessage("side-message-margins", "And the margins?", "pending"),
  "row:side-answer-queued": sideAnswer(
    QUEUED_SIDE_MESSAGE.id,
    '**Side answer** to "After that, can you check whether the spreadsheet export has…". Your message is queued.\n\nThe spreadsheet export shares `csv.ts`, so the date fix covers it. Names with commas were never a problem there.',
  ),
});
/** When each turn began, in seconds before now, and how long it ran. */
export const STATUS_ROW_TURNS = {
  "status-rows": [
    [2_400, 94],
    [1_500, 159],
    [600, 14],
  ],
  "status-rows-mixed": [
    [2_400, 94],
    [1_500, 159],
    [600, 74],
  ],
  "status-rows-running": [
    [2_400, 94],
    [868, null],
  ],
  "side-answers": [
    [900, 94],
    [68, null],
  ],
};

const rex = recording(
  [
    tool("read", "Read CHANGELOG.md", "## 2.4.0"),
    tool("execute", "vp test run", "Tests  412 passed (412)", { runMs: 300 }),
    say(
      "Version 2.4 is ready except for one thing: the release notes don't mention the settings migration yet. Tests pass on all three platforms.",
    ),
  ],
  [
    tool("edit", "Edit docs/release-notes.md"),
    say(
      "Added it, just above the bug fixes:\n\n- **Interface and code text have their own sizes.** Your current size is kept for both.\n\nI can tag the release whenever you say so.",
    ),
  ],
  live("On it. I'll go through the checklist once more first."),
);
const milo = recording([
  tool("search", "Search for open tickets", "3 open"),
  say(
    "Support is quiet. Three tickets are open and none of them block the release. Two people asked for separate text sizes, so I'll write to them once it ships.",
  ),
]);
const juno = recording(live("Starting with the changes since 2.3, then the build."));

/** A reply that streams in over a few chunks, as a model writes it. */
const stream = (text, everyMs = 45) =>
  (text.match(/(?:\S+\s*){1,7}/g) ?? [text]).map((chunk, index) =>
    frame(
      { sessionUpdate: "agent_message_chunk", content: { type: "text", text: chunk } },
      undefined,
      index === 0 ? undefined : everyMs,
    ),
  );
const LANDING_LONG =
  "Three things came in overnight:\n\n- **Ada** wants the 2.4 notes by noon\n- The build on Linux went green at 6:12\n- Support asked whether sizes carry over\n\n```sh\nvp run build --target linux\n```\n\nI answered support already. The notes are the only thing that needs you.";
const LANDING_SHORT = "Nothing new since this morning. Inbox is clear.";
// Each send lands a reply and ends the run 110 ms later, the way a bot's turn usually ends: by
// turns two lines sent through the bot's own tool, one written as text and a streamed long reply,
// then a short one. Repeats for a served app.
const nova = recordingEndingAfter(
  110,
  [say("Ready when you are.")],
  ...Array.from({ length: 12 }, () => [
    [
      think("Thinking it through before I look."),
      tell("I'll check your mail for what came in overnight.", { afterMs: 1_300 }),
      tool("search", "Checking Gmail", "3 new", { runMs: 1_300 }),
      tell("Three new ones. Reading them now."),
      tool("read", "Read inbox/ada.md", "ok", { runMs: 1_300 }),
      say("Looking at the build too."),
      tool("read", "Read inbox/overnight.md", "ok", { runMs: 1_300 }),
      stream(LANDING_LONG),
    ],
    [tool("search", "Checking Gmail", "0 new", { runMs: 1_500 }), say(LANDING_SHORT)],
  ]).flat(),
);

const SUBAGENTS = [
  ["api", "Review the API routes", ["Read src/api/routes.ts", "Read src/api/auth.ts"]],
  ["ui", "Audit the settings page", ["Read src/ui/Settings.tsx", "Read src/ui/theme.ts"]],
  ["tests", "Find flaky tests", ["Read src/test/setup.ts", "Read src/test/clock.ts"]],
];
const root = (messageId, text) =>
  frame({ sessionUpdate: "agent_message_chunk", messageId, content: { type: "text", text } });
const subagent = (name, title, state) =>
  frame({
    sessionUpdate: "subagent_update",
    sessionId: `<child:${name}>`,
    title,
    description: "general-purpose",
    state,
  });
// Subagents exist only on ACP v2, which wants message ids and `tool_call_update` alone.
const review = (agents, opening) =>
  recording([
    root("root-1", opening),
    ...agents.flatMap(([name, title]) => [
      subagent(name, title, { state: "running" }),
      frame(
        {
          sessionUpdate: "session_message",
          messageId: `delegate-${name}`,
          senderSessionId: "<session-id>",
          recipientSessionId: `<child:${name}>`,
          content: [
            { type: "text", text: `${title} and report anything that blocks the release.` },
          ],
        },
        `<child:${name}>`,
      ),
    ]),
    ...Array.from({ length: LIVE_MS / STEP_MS }, (_, index) => {
      const [name, , steps] = agents[index % agents.length];
      const title = steps[Math.floor(index / agents.length) % steps.length];
      const step = { sessionUpdate: "tool_call_update", toolCallId: `${name}-${index}`, title };
      const input = { kind: "read", rawInput: { file_path: `<workspace>/${title.slice(5)}` } };
      return [
        frame({ ...step, ...input, status: "in_progress" }, `<child:${name}>`, 100),
        frame({ ...step, status: "completed" }, `<child:${name}>`, STEP_MS - 100),
      ];
    }).flat(),
  ]);
const subagents = review(
  SUBAGENTS,
  "I'll split the review across three agents and summarize when they report back.",
);
const subagentsMany = review(
  Array.from({ length: 40 }, (_, index) => {
    const [name, title, steps] = SUBAGENTS[index % SUBAGENTS.length];
    return [`${name}-${index}`, `${title}, part ${index + 1}`, steps];
  }),
  "I'll split the review across forty agents and summarize when they report back.",
);

const short = recording([say("Done. Nothing else needed changing.")]);
/** Asks before it runs a command, each turn anew. */
const approvalTurn = [
  say("The script is ready. It needs your approval to run."),
  frame({
    sessionUpdate: "tool_call",
    toolCallId: "deploy",
    kind: "execute",
    title: "scripts/deploy.sh staging",
    status: "pending",
    rawInput: { command: "scripts/deploy.sh staging" },
  }),
  {
    type: "emit_inbound",
    frame: {
      kind: "request",
      method: "session/request_permission",
      params: {
        sessionId: "<session-id>",
        toolCall: { toolCallId: "deploy", kind: "execute", title: "scripts/deploy.sh staging" },
        options: [
          { optionId: "allow", name: "Allow", kind: "allow_once" },
          { optionId: "deny", name: "Deny", kind: "reject_once" },
        ],
      },
    },
  },
  frame({ sessionUpdate: "tool_call_update", toolCallId: "deploy", status: "completed" }),
  say("Staging is live. The health check passed."),
];
const approval = recording(approvalTurn, approvalTurn);

/** Asks where to go before it goes on, each turn anew. */
const askingTurn = [
  {
    type: "emit_inbound",
    frame: {
      kind: "request",
      method: "elicitation/create",
      params: {
        sessionId: "<session-id>",
        mode: "form",
        message: "Where should the build go?",
        requestedSchema: {
          type: "object",
          title: "Where should the build go?",
          properties: {
            target: {
              type: "string",
              title: "Target",
              description: "Where should the build go?",
              enum: ["Staging", "Production"],
            },
          },
          required: ["target"],
        },
      },
    },
  },
  say("Thanks. The build is on its way."),
];
const asking = recording(askingTurn, askingTurn);

// One failure put right by a later run of the same command, and one that is still there.
const failedStep = recording([
  tool("read", "Read src/auth/login.ts", "export async function login() {}"),
  tool("execute", "pnpm lint", "1 error", { status: "failed" }),
  tool("edit", "Edit src/auth/login.ts"),
  tool("execute", "pnpm lint", "No problems found"),
  tool(
    "execute",
    "pnpm test",
    " ✗ src/auth/login.test.ts (2 failed)\n\n Tests  2 failed | 41 passed (43)\n\nCommand exited with code 1",
    { status: "failed", runMs: 400 },
  ),
  say("Two tests still need work. Both expect the old error text."),
]);

/** Model name to recording, by the protocol its agent speaks. */
export const RECORDINGS = {
  v1: {
    chat,
    "status-rows": statusRows,
    "status-rows-mixed": statusRowsMixed,
    "status-rows-running": statusRowsRunning,
    "side-answers": sideAnswers,
    "failed-step": failedStep,
    rex,
    milo,
    juno,
    nova,
    short,
    approval,
    asking,
  },
  v2: { subagents, "subagents-many": subagentsMany },
};
export const LIVE_RUN_MS = LIVE_MS;

/**
 * The work pages' example data. Pull requests come from a code host and usage from the agents' own
 * folders, neither of which a throwaway home has, so ui-shot answers these calls itself. Every
 * function takes the call's payload; `at(hours)` is that long ago.
 */
export function workAnswers(projectId) {
  const at = (hours) => new Date(Date.now() - hours * 3_600_000).toISOString();
  const actor = (login, name, isBot = false) => ({ login, name, avatarUrl: null, isBot });
  const [ada, sam, kit] = [
    actor("ada-example", "Ada Example"),
    actor("sam-example", "Sam Example"),
    actor("kit-example", "Kit Example"),
  ];
  const lint = actor("lint-bot", "Lint", true);
  const label = (name, color) => ({ name, color });
  const LABELS = {
    bug: label("bug", "d73a4a"),
    design: label("design", "a371f7"),
    docs: label("documentation", "0075ca"),
    speed: label("performance", "fbca04"),
  };
  const url = (number) => `https://github.com/example/aurora/pull/${number}`;
  const pr = (number, title, author, hours, more = {}) => ({
    provider: "github",
    host: "github.com",
    viewer: ada.login,
    projectId,
    projectTitle: "Aurora",
    repository: "example/aurora",
    number,
    title,
    url: url(number),
    author,
    headBranch: title.toLowerCase().replaceAll(/[^a-z]+/g, "-"),
    baseBranch: "main",
    state: "open",
    isDraft: false,
    mergeability: "mergeable",
    additions: 0,
    deletions: 0,
    createdAt: at(hours + 30),
    updatedAt: at(hours),
    viewerReviewRequested: false,
    labels: [],
    ...more,
  });
  const entries = [
    pr(128, "Keep the export sheet open while files are written", ada, 0.4, {
      checksState: "failing",
      labels: [LABELS.bug, LABELS.design, LABELS.speed],
    }),
    pr(126, "Rename the share menu", ada, 5, {
      checksState: "passing",
      reviewDecision: "approved",
      labels: [LABELS.design],
    }),
    pr(121, "Try a two-column inbox", ada, 50, { isDraft: true, checksState: "pending" }),
    pr(127, "Load thumbnails only when they scroll into view", sam, 2, {
      viewerReviewRequested: true,
      reviewDecision: "review-required",
      checksState: "passing",
      labels: [LABELS.speed],
    }),
    pr(124, "Explain sync conflicts in the user guide", kit, 26, {
      checksState: "passing",
      mergeability: "conflicting",
      labels: [LABELS.docs],
    }),
    pr(119, "Update the date picker", kit, 80, {
      checksState: "passing",
      reviewDecision: "changes-requested",
    }),
  ];
  const COUNTS = { 128: [214, 38], 126: [12, 12], 121: [640, 85], 127: [96, 41], 124: [52, 3] };
  const counts = (number) => {
    const [additions, deletions] = COUNTS[number] ?? [18, 7];
    return { additions, deletions };
  };
  const found = ({ number }) => entries.find((entry) => entry.number === number) ?? entries[0];
  const check = (name, status, description = null) => ({
    name,
    status,
    description,
    url: `https://github.com/example/aurora/actions/${name.replaceAll(" ", "-")}`,
  });
  const checks = [
    check("Unit tests", "success", "Successful in 2m"),
    check("Browser tests", "failure", "2 tests failed"),
    check("Type check", "success", "Successful in 48s"),
    check("Preview", "pending", "Building"),
    check("Nightly build", "skipped"),
  ];
  const comment = (id, author, hours, body, more = {}) => ({
    id,
    kind: "issue-comment",
    author,
    body,
    createdAt: at(hours),
    url: `${url(128)}#${id}`,
    path: null,
    reviewState: null,
    ...more,
  });
  const inThread = (id, author, hours, body) => ({
    id,
    author,
    body,
    createdAt: at(hours),
    url: `${url(128)}#${id}`,
  });
  const thread = (id, path, line, isResolved, comments) => ({
    id,
    path,
    line,
    side: "right",
    isResolved,
    isOutdated: false,
    comments,
  });
  const days = ({ sinceDay, untilDay }) => {
    const all = [];
    for (let day = Date.parse(sinceDay); day <= Date.parse(untilDay); day += 86_400_000)
      all.push(new Date(day).toISOString().slice(0, 10));
    return all;
  };
  const MODELS = [
    ["claude", "claude-opus-5-6", 7.2, 9_400_000],
    ["codex", "gpt-6.2-sol", 3.1, 6_100_000],
    ["antigravity", "gemini-4-neon", 0.9, 2_300_000],
  ];
  return {
    "pullRequests.list": ({ state, involvement, query, filters }) => ({
      viewers: { "github.com": ada.login },
      providers: [
        {
          host: "github.com",
          kind: "github",
          searchesOnHost: true,
          projectCount: 1,
          projectIds: [projectId],
          configured: true,
          detail: null,
        },
      ],
      entries: entries.filter(
        (entry) =>
          (state === "open" || state === "all") &&
          (involvement !== "authored" || entry.author === ada) &&
          (involvement !== "reviewing" || entry.viewerReviewRequested) &&
          (filters?.labels ?? []).every((name) => entry.labels.some((has) => has.name === name)) &&
          entry.title.toLowerCase().includes((query ?? "").toLowerCase()),
      ),
      errors: [],
      truncated: false,
      nextCursors: {},
    }),
    "pullRequests.listStats": ({ refs }) => ({
      stats: refs.map(({ projectId, host, repository, number }) => ({
        projectId,
        host,
        repository,
        number,
        ...counts(number),
      })),
    }),
    "pullRequests.detail": (ref) => {
      const {
        host: _host,
        viewerReviewRequested: _requested,
        checksState: _checks,
        ...entry
      } = found(ref);
      return {
        ...entry,
        ...counts(entry.number),
        workspaceRoot: "/example/aurora",
        body: "The sheet used to close as soon as the export started, so a failed file went unseen.\n\n- Keeps the sheet up until the last file is written\n- Names the file that failed, with **Try again** beside it",
        changedFiles: 6,
        headSha: "4f2c9d1a7b3e5f60718293a4b5c6d7e8f9012345",
        mergedAt: null,
        closedAt: null,
        reviewers: [kit],
        checks,
        reviewDecision: entry.reviewDecision ?? "review-required",
        mergeCapabilities: { merge: true, squash: true, rebase: true },
        capabilities: {
          diff: true,
          comment: true,
          actions: ["merge", "draft", "ready", "close"],
          mergeMethods: ["squash", "merge", "rebase"],
          search: true,
          review: {
            inlineComment: true,
            reply: true,
            resolve: true,
            verdicts: ["comment", "approve", "request-changes"],
          },
          reviewers: { request: true, listCandidates: true },
          labels: true,
        },
        viewerPermissions: {
          actions: ["merge", "draft", "ready", "close"],
          comment: true,
          resolve: true,
          verdicts: ["comment"],
          requestReviewers: true,
        },
      };
    },
    "pullRequests.checks": () => ({ state: "open", checks }),
    "pullRequests.activity": () => ({
      comments: [
        comment("comment-1", sam, 20, "Nice. Does the sheet stay up when the disk is full?"),
        comment("comment-2", ada, 18, "It does. The row says so and keeps the other files going."),
        comment("review-1", sam, 6, "One question on the retry, the rest reads well.", {
          kind: "review",
          reviewState: "CHANGES_REQUESTED",
        }),
        comment("comment-3", lint, 4, "2 warnings in `ExportSheet.tsx`."),
      ],
      commentCount: 7,
      commentsTruncated: false,
      reviewThreads: [
        thread("thread-1", "src/export/ExportSheet.tsx", 84, false, [
          inThread("line-1", sam, 6, "Should a second failure stop the retry?"),
          inThread("line-2", ada, 3, "Yes, I'll cap it at one and say why."),
        ]),
        thread("thread-2", "src/export/writeFiles.ts", 21, true, [
          inThread("line-3", kit, 9, "This name reads like it returns the files."),
        ]),
      ],
      commits: [
        { oid: "a1b2c3d4", messageHeadline: "Keep the sheet open", committedDate: at(30) },
        { oid: "4f2c9d1a", messageHeadline: "Name the failed file", committedDate: at(12) },
      ],
    }),
    "server.getUsageSummary": (input) => ({
      contractVersion: 6,
      readAt: at(0),
      timeZone: input.timeZone,
      sinceDay: input.sinceDay,
      untilDay: input.untilDay,
      buckets: days(input).flatMap((day, index) =>
        MODELS.map(([provider, model, costUsd, tokens], place) => {
          const size = 0.35 + Math.abs(Math.sin(index * 0.9 + place * 1.7));
          const cost = costUsd * size;
          const count = (share) => Math.round(tokens * size * share);
          return {
            day,
            ...(input.resolution === "hour" ? { hourStart: at(1) } : {}),
            provider,
            model,
            totals: {
              uncachedInputTokens: count(0.09),
              cachedInputTokens: count(0.82),
              cacheCreationTokens: count(0.05),
              outputTokens: count(0.04),
              reasoningTokens: count(0.01),
            },
            costUsd: cost,
            cacheSavingsUsd: cost * 2.6,
            categoryCostUsd: {
              input: cost * 0.2,
              cacheRead: cost * 0.31,
              cacheWrite: cost * 0.17,
              output: cost * 0.32,
            },
            costSource: "modelPriced",
            records: 40,
            unpricedRecords: 0,
            sessions: 2 + (index % 3),
          };
        }),
      ),
      sources: MODELS.map(([provider]) => ({
        fingerprint: {
          hostId: "studio",
          provider,
          resolvedHomePath: `/example/${provider}`,
          volumeId: "1",
        },
        status: "ok",
        scannedFiles: 24,
        skippedFiles: 0,
        malformedRecords: 0,
        distinctSessions: 31,
        message: null,
      })),
      pricing: { status: "fresh", source: "example", fetchedAt: at(1), knownModels: 3 },
      scanDurationMs: 12,
    }),
  };
}
