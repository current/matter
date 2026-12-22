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
const tool = (kind, title, output = "", { runMs = 60, afterMs = 60 } = {}) => {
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
        status: "completed",
        content: [{ type: "content", content: { type: "text", text: output } }],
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
const subagents = recording([
  root("root-1", "I'll split the review across three agents and summarize when they report back."),
  ...SUBAGENTS.flatMap(([name, title]) => [
    subagent(name, title, { state: "running" }),
    frame(
      {
        sessionUpdate: "session_message",
        messageId: `delegate-${name}`,
        senderSessionId: "<session-id>",
        recipientSessionId: `<child:${name}>`,
        content: [{ type: "text", text: `${title} and report anything that blocks the release.` }],
      },
      `<child:${name}>`,
    ),
  ]),
  ...Array.from({ length: LIVE_MS / STEP_MS }, (_, index) => {
    const [name, , steps] = SUBAGENTS[index % SUBAGENTS.length];
    const title = steps[Math.floor(index / SUBAGENTS.length) % steps.length];
    const step = { sessionUpdate: "tool_call_update", toolCallId: `${name}-${index}`, title };
    const input = { kind: "read", rawInput: { file_path: `<workspace>/${title.slice(5)}` } };
    return [
      frame({ ...step, ...input, status: "in_progress" }, `<child:${name}>`, 100),
      frame({ ...step, status: "completed" }, `<child:${name}>`, STEP_MS - 100),
    ];
  }).flat(),
]);

const short = recording([say("Done. Nothing else needed changing.")]);
const approval = recording([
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
]);

/** Model name to recording, by the protocol its agent speaks. */
export const RECORDINGS = { v1: { chat, rex, milo, juno, short, approval }, v2: { subagents } };
export const LIVE_RUN_MS = LIVE_MS;
