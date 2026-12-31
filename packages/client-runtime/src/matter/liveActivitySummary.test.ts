import {
  MessageId,
  NodeId,
  PlanId,
  RunId,
  ThreadId,
  TurnItemId,
} from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2TurnItem as Item } from "@t3tools/contracts/orchestrationV2";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import {
  analyzeCurrentRunIntent,
  extractReasoningIntentLine,
} from "@t3tools/shared/matterLiveIntent";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import {
  deriveLiveActivityPhrase,
  deriveLiveActivitySummary,
  liveActivityHasStrongIntent,
  resolveLiveActivityPhrase,
} from "./liveActivitySummary.ts";

const runId = RunId.make("current");
const base = {
  id: TurnItemId.make("item"),
  threadId: ThreadId.make("thread"),
  runId,
  nodeId: null,
  providerThreadId: null,
  providerTurnId: null,
  nativeItemRef: null,
  parentItemId: null,
  ordinal: 1,
  status: "running",
  title: null,
  startedAt: null,
  completedAt: null,
  updatedAt: DateTime.makeUnsafe("2026-12-18T00:00:00Z"),
} as const;
const projection = (items: Item[]) => ({
  runs: [{ id: runId }],
  visibleTurnItems: items.map((item) => ({ item })),
});
const phrase = (items: Item[], title?: string) =>
  deriveLiveActivityPhrase(projection(items), title);
const summary = (items: Item[], title?: string) =>
  deriveLiveActivitySummary(projection(items), title);
const tool = (toolName: string, input: unknown = {}) =>
  ({ ...base, type: "dynamic_tool", toolName, input }) as const;
const command = (input: string, title: string | null = null, description?: string) =>
  ({
    ...base,
    type: "command_execution",
    input,
    title,
    ...(description === undefined ? {} : { description }),
  }) as const;
const thought = (
  text: string,
  status: Item["status"] = "running",
  streaming = status === "running",
) => ({ ...base, type: "reasoning", status, streaming, text }) as const;
const plan = (text: string) =>
  ({
    ...base,
    type: "todo_list",
    planId: PlanId.make("plan"),
    steps: [
      { id: "a", status: "completed", text: "Previous" },
      { id: "b", status: "running", text },
    ],
  }) as const;

describe("live activity phrases", () => {
  it("keeps native web queries and URLs out of activity", () => {
    expect(
      phrase([{ ...base, type: "web_search", patterns: ["Fetch TechCrunch headlines"] }]),
    ).toBe("Searching the web");
    expect(
      phrase([{ ...base, type: "web_search", patterns: ["https://example.org/private"] }]),
    ).toBe("Reading the page");
  });
  it.each([
    ["read_file", { path: "/work/src/page.ts" }, "Reading page.ts"],
    ["Read", { file_path: "C:\\work\\diagram.PNG" }, "Viewing diagram.PNG"],
    ["view_file", '{"AbsolutePath":"/src/Logo.svg"}', "Viewing Logo.svg"],
    ["file-read", { filePath: "notes.md" }, "Reading notes.md"],
    ["multi_replace_file_content", { TargetFile: "/src/style.css" }, "Editing style.css"],
    ["apply_patch", "*** Update File: a.ts\n*** Add File: b.ts", "Updating 2 files"],
    ["grep_search", { Query: "fontSize" }, "Searching fontSize"],
    ["grep_search", { Query: "https://example.org/private" }, "Searching codebase"],
    ["glob", { pattern: "**/*.tsx" }, "Searching **/*.tsx"],
    ["find_by_name", {}, "Searching codebase"],
    [
      "WebSearch",
      { query: "tech", description: "Fetch TechCrunch headlines" },
      "Searching the web",
    ],
    ["WebFetch", { toolSummary: "Fetch TechCrunch headlines" }, "Reading the page"],
    ["mcp__gmail__search_messages", { description: "Find private mail" }, "Searching Gmail"],
    ["matter_bot_gmail_draft_email", { text: "private" }, "Drafting an email"],
    ["matter_bot_mac_reminders_list", {}, "Checking reminders"],
    [
      "tool_call",
      { name: "mcp__t3-code__matter_bot_web_search", arguments: { query: "private" } },
      "Searching the web",
    ],
    [
      "tool_call",
      {
        name: "matter_bot_connector_execute_tool",
        arguments: { id: "matter_bot_connector_gmail_search_messages__a" },
      },
      "Searching Gmail",
    ],
    ["search_web", { query: "CSS contrast" }, "Searching the web"],
    ["read_url_content", { Url: "https://www.example.com/doc?id=2" }, "Reading the page"],
    [
      "run_command",
      { CommandLine: "vp test", toolSummary: "Verify mobile layout" },
      "Verifying mobile layout",
    ],
    [
      "exec_command",
      { cmd: "git status", toolSummary: "cd repo && git status" },
      "Checking git status",
    ],
    ["delegate_task", { role: "review" }, "Delegating review"],
    ["mcp__t3-code__device_screenshot", {}, "Capturing screenshot"],
    ["mcp_t3-code_preview_open", {}, "Verifying in browser"],
    ["mcp_t3-code_design_put_frame", {}, "Updating design"],
    ["pull_request_create", {}, "Reviewing pull request"],
    ["ci_logs", {}, "Checking CI logs"],
    ["t3_thread_read", {}, "Checking thread"],
    ["mcp__gmail__list_messages", {}, "Checking Gmail"],
    ["mcp__gmail__send_message", {}, "Sending email"],
    ["mcp__google__calendar_events", {}, "Checking calendar"],
    ["mcp__slack__read_channel", {}, "Checking Slack"],
    ["mcp__t3__matter_bot_memory_read", {}, "Checking memory"],
    ["mcp_t3-code_tool_call", {}, "Using tool"],
    ["matter_bot_web_search", { query: "Twin Cities weather" }, "Searching the web"],
    [
      "matter_bot_web_search",
      { query: "https://user:secret@weather.gov/?key=123" },
      "Searching the web",
    ],
    [
      "mcp__t3-code__matter_bot_web_fetch",
      { url: "https://me:pass@www.weather.gov/path?token=x", description: "Secret content" },
      "Reading the page",
    ],
    ["t3-code.matter_bot_calendar_list", {}, "Checking your calendar"],
    ["matter_bot_remember", {}, "Saving to memory"],
    [
      "matter_bot_connector_execute_tool",
      { id: "matter_bot_connector_gmail_read__abc" },
      "Checking Gmail",
    ],
    ["tool_call", { name: "matter_bot_gmail_read", arguments: {} }, "Checking Gmail"],
    ["preview_act", { action: "type", text: "private" }, "Typing on the page"],
    ["matter_room_post", {}, "Posting to the room"],
    [
      "mcp_t3-code_tool_call",
      { toolSummary: "Check PR #59890 status" },
      "Checking PR #59890 status",
    ],
    ["mcp__custom__listProjects", {}, "Listing projects"],
    ["Read src/api/auth.ts", { file_path: "/work/src/api/auth.ts" }, "Reading auth.ts"],
    ["Edit `src/api/auth.ts`", {}, "Editing auth.ts"],
    ["Write tests for sign-in", {}, "Writing tests for sign-in"],
    ["Fetch https://me:pass@example.com/?key=1", {}, "Using tool"],
  ] as const)("describes %s without exposing its arguments", (name, input, expected) => {
    expect(phrase([tool(name, input)])).toBe(expected);
  });

  it.each([
    [
      "mise exec node@26 -- ./node_modules/.bin/vp test run web/Chat.browser.test.tsx",
      "Testing Chat.browser.test.tsx",
    ],
    ["cargo test", "Running tests"],
    ["pytest -q tests/test_store.py", "Testing test_store.py"],
    ["vp run check:changed", "Checking types & lint"],
    ["npx tsc --noEmit", "Checking types & lint"],
    ["prettier --check .", "Verifying formatting"],
    ["xcodebuild -scheme App", "Building iOS app"],
    ["npm run build", "Building project"],
    ["git -C repo diff --stat", "Inspecting git changes"],
    ["git commit -m 'change'", "Committing changes"],
    ["git push origin topic", "Pushing branch"],
    ["git commit -m 'fix lint and vitest'", "Committing changes"],
    ["rg 'npm run build' src", "Searching codebase"],
    ["git switch feature", "Updating branch"],
    ["xcrun simctl list", "Testing on simulator"],
    ["agent-device screenshot", "Capturing screenshot"],
    ["pnpm playwright test", "Verifying in browser"],
    ["rg -n 'color' src", "Searching codebase"],
    ["vp i", "Installing dependencies"],
    ["gh pr view 42", "Checking pull request"],
    ["node scripts/generate.mjs", "Running node"],
  ])("summarizes %s", (input, expected) => {
    expect(phrase([command(input)])).toBe(expected);
  });

  it("unwraps shell wrappers for file reads, directory listings, and inline scripts", () => {
    expect(
      phrase([
        command(`/bin/zsh -lc 'sed -n "1,120p" apps/web/src/hooks/useMatterLiveActivity.ts'`),
      ]),
    ).toBe("Reading useMatterLiveActivity.ts");
    expect(
      phrase([command(`bash -lc "nl -ba packages/contracts/src/settings.ts | sed -n '1,40p'"`)]),
    ).toBe("Reading settings.ts");
    expect(phrase([command(`cat -n apps/server/src/lint.ts`)])).toBe("Reading lint.ts");
    expect(phrase([command(`wc -l apps/server/src/lint.ts`)])).toBe("Reading lint.ts");
    expect(
      phrase([command(`sed -n '1,20p; 30,40p' apps/web/src/hooks/useMatterLiveActivity.ts`)]),
    ).toBe("Reading useMatterLiveActivity.ts");
    expect(phrase([command(`/bin/zsh -lc 'cat apps/server/src/lint.ts'`)])).toBe("Reading lint.ts");
    expect(phrase([command(`head -n 30 README.md`)])).toBe("Reading README.md");
    expect(phrase([command(`tail -n 50 apps/server/src/server.ts`)])).toBe("Reading server.ts");
    expect(phrase([command(`awk 'NR<=40' packages/shared/src/path.ts`)])).toBe("Reading path.ts");
    expect(phrase([command(`sed -i '' 's/foo/bar/g' src/config.ts`)])).toBe("Editing config.ts");
    expect(phrase([command(`/bin/zsh -lc 'ls -la apps/server/src/matter'`)])).toBe(
      "Inspecting matter",
    );
    expect(phrase([command(`tree -L 2 packages/contracts`)])).toBe("Inspecting contracts");
    expect(phrase([command(`ls -la`)])).toBe("Inspecting files");
    expect(
      phrase([command(`node -e "console.log(fs.readFileSync('package.json', 'utf8'))"`)]),
    ).toBe("Reading package.json");
    expect(phrase([command(`python3 -c "print(open('schema.yaml').read())"`)])).toBe(
      "Reading schema.yaml",
    );
    expect(summary([command(`node -e "console.log(1 + 1)"`)])).toEqual({
      phrase: "Running node",
      quality: "generic",
    });
  });

  it("keeps shell syntax and environment assignments out of labels", () => {
    const script = 'D="$PWD/.t3/proof"; mkdir -p "$D"\necho "$D"';
    expect(phrase([command(script, script)])).toMatch(/^Running (?:mkdir|command)$/);
    expect(phrase([command("git status", "Inspect working tree")])).toBe("Inspecting working tree");
    expect(phrase([command("git status", "Run git status -s | cat")])).toBe("Checking git status");
    expect(phrase([tool("write_file", { path: "a".repeat(90) })])).toHaveLength(44);
  });

  it("prioritizes intent over low-level tool mechanics and never lets generic fallbacks clobber intent", () => {
    const completedReasoning = thought(
      "**Planning navigation fix**\nNotes\n### Inspecting `scroll anchor`:\n**Thinking**\n**This is a very long sentence that should never become a status heading.**",
      "completed",
    );
    const todo = plan("Wiring side_question RPC handler");
    const genericCmd = command(`/bin/zsh -lc 'echo hello'`);
    const genericTool = tool("mcp_t3-code_tool_call", {});
    const edit = { ...base, type: "file_change", fileName: "/src/site.ts" } as const;

    // 1. Active todo step beats reasoning heading AND active tools.
    expect(summary([todo, completedReasoning, genericCmd])).toEqual({
      phrase: "Wiring side_question RPC handler",
      quality: "intent",
    });
    expect(summary([edit, todo, completedReasoning])).toEqual({
      phrase: "Wiring side_question RPC handler",
      quality: "intent",
    });

    // 2. Completed reasoning heading in the current run stays sticky across generic & specific tools.
    expect(summary([completedReasoning, genericCmd])).toEqual({
      phrase: "Inspecting scroll anchor",
      quality: "intent",
    });
    expect(summary([completedReasoning, genericTool])).toEqual({
      phrase: "Inspecting scroll anchor",
      quality: "intent",
    });
    expect(summary([completedReasoning, edit])).toEqual({
      phrase: "Inspecting scroll anchor",
      quality: "intent",
    });

    // 3. Active tool with explicit model-authored description/toolSummary beats stale reasoning heading.
    const describedCmd = command(
      "vp test run contract.test.ts",
      null,
      "Verify PR #59890 schema contract",
    );
    expect(summary([completedReasoning, describedCmd])).toEqual({
      phrase: "Verifying PR #59890 schema contract",
      quality: "intent",
    });

    // 4. Without intent, specific tool phrase wins with quality "tool"; generic fallback is last resort.
    expect(summary([edit])).toEqual({ phrase: "Editing site.ts", quality: "tool" });
    expect(summary([genericCmd])).toEqual({ phrase: "Running echo", quality: "generic" });
    expect(summary([genericTool])).toEqual({ phrase: "Using tool", quality: "generic" });
    expect(
      phrase([
        {
          ...edit,
          changes: [
            { path: "a", operation: "edit" },
            { path: "b", operation: "add" },
          ],
        },
      ]),
    ).toBe("Updating 2 files");
  });

  it("extracts bold-prefix and concise standalone reasoning intents while rejecting noisy prose", () => {
    expect(
      phrase([
        thought(
          "**Checking upstream PR #59890** — Looking at the schema diff before updating handlers.",
          "completed",
        ),
        command(`/bin/zsh -lc 'node -e "1+1"'`),
      ]),
    ).toBe("Checking upstream PR #59890");

    expect(
      phrase([
        thought("Let me inspect the Decision Inbox hooks. Then I will verify tests.", "completed"),
        command(`/bin/zsh -lc 'node -e "1+1"'`),
      ]),
    ).toBe("Inspecting the Decision Inbox hooks");

    // Noisy prose, questions, and conversational headings are ignored.
    expect(
      phrase([
        thought("**Note**: The user wants me to figure out why this happens?"),
        command(`/bin/zsh -lc 'node -e "1+1"'`),
      ]),
    ).toBe("Running node");

    // Non-action words ending in -ing must never qualify as standalone sticky intent headings.
    for (const nonAction of [
      "Something is wrong here.",
      "Nothing else needs to change.",
      "Everything looks fine now.",
      "Anything else to consider.",
      "Morning check on builds.",
      "Evening sync notes.",
      "During the build phase.",
      "Having trouble reproducing this.",
      "Being careful with types.",
      "Going through the options.",
      "Using a different approach.",
    ]) {
      expect(extractReasoningIntentLine(nonAction)).toBeNull();
      expect(
        phrase([thought(nonAction, "completed"), command(`/bin/zsh -lc 'node -e "1+1"'`)]),
      ).toBe("Running node");
    }
  });

  it("reports strong intent accurately and merges Tier 2 narration without overriding Tier 1 intent", () => {
    const withHeading = projection([
      thought("**Mapping Decision Inbox hooks**", "completed"),
      command(`/bin/zsh -lc 'node -e "1+1"'`),
    ]);
    expect(liveActivityHasStrongIntent(withHeading)).toBe(true);
    expect(
      resolveLiveActivityPhrase(deriveLiveActivitySummary(withHeading), "Debugging drawer height"),
    ).toBe("Mapping Decision Inbox hooks");

    const genericOnly = projection([command(`/bin/zsh -lc 'node -e "1+1"'`)]);
    expect(liveActivityHasStrongIntent(genericOnly)).toBe(false);
    expect(
      resolveLiveActivityPhrase(deriveLiveActivitySummary(genericOnly), "Debugging drawer height"),
    ).toBe("Debugging drawer height");

    const toolOnly = projection([tool("read_file", { path: "/src/hooks.ts" })]);
    expect(liveActivityHasStrongIntent(toolOnly)).toBe(false);
    expect(
      resolveLiveActivityPhrase(
        deriveLiveActivitySummary(toolOnly),
        "Mapping Decision Inbox hooks",
      ),
    ).toBe("Mapping Decision Inbox hooks");
    expect(resolveLiveActivityPhrase(deriveLiveActivitySummary(toolOnly), null)).toBe(
      "Reading hooks.ts",
    );
  });

  it("keeps the running step while a message queued behind it has a run of its own", () => {
    expect(
      deriveLiveActivityPhrase({
        ...projection([tool("Read", { file_path: "app.ts" })]),
        runs: [
          { id: runId, status: "running" },
          { id: "queued", status: "queued" },
        ],
      }),
    ).toBe("Reading app.ts");
  });

  it("holds a recent tool only across a short gap within the same run", () => {
    const read = { ...tool("Read", { file_path: "app.ts" }), status: "completed" } as const;
    const gap = thought("**Check");
    expect(phrase([read, gap])).toBe("Reading app.ts");
    expect(
      deriveLiveActivityPhrase({
        runs: [{ id: runId, status: "completed" }],
        visibleTurnItems: [{ item: read }],
      }),
    ).toBeNull();
    expect(phrase([plan("Testing on mobile"), read, gap])).toBe("Testing on mobile");
    expect(phrase([read, gap, gap, gap])).toBeNull();
    expect(phrase([{ ...read, runId: RunId.make("old") }, gap])).toBeNull();
    expect(phrase([{ ...command("Preparing workspace"), status: "completed" }, gap])).toBeNull();
    expect(
      phrase([
        read,
        {
          ...base,
          type: "assistant_message",
          messageId: MessageId.make("message"),
          streaming: true,
          text: "",
        },
      ]),
    ).toBe("Writing response");
    expect(
      phrase([
        thought("**Checking contract**", "completed"),
        {
          ...base,
          type: "assistant_message",
          messageId: MessageId.make("message"),
          streaming: true,
          text: "",
        },
      ]),
    ).toBe("Writing response");
    expect(
      phrase([
        {
          ...base,
          type: "proposed_plan",
          planId: PlanId.make("plan"),
          streaming: true,
          markdown: "",
        },
      ]),
    ).toBe("Drafting plan");
  });

  it("drops duplicate steps and uses meaningful child progress", () => {
    expect(phrase([plan("Audit contrast")], "Audit contrast")).toBeNull();
    const child = {
      ...base,
      type: "subagent",
      subagentId: NodeId.make("child"),
      origin: "app_owned",
      driver: ProviderDriverKind.make("codex"),
      providerInstanceId: ProviderInstanceId.make("codex"),
      childThreadId: null,
      title: "Audit contrast",
      prompt: "secret prompt",
      result: null,
    } as const;
    expect(phrase([{ ...child, progress: "Audit contrast\n**Checking colors**" }])).toBe(
      "Checking colors",
    );
    expect(phrase([child])).toBe("Delegating Audit contrast");
    expect(phrase([{ ...child, progress: "Running git diff --stat" }])).toBe(
      "Inspecting git changes",
    );
  });

  it("keeps client quality === 'intent' in strict parity with server analyzeCurrentRunIntent.hasStrongIntent", () => {
    const childBase = {
      ...base,
      type: "subagent",
      subagentId: NodeId.make("child"),
      origin: "app_owned",
      driver: ProviderDriverKind.make("codex"),
      providerInstanceId: ProviderInstanceId.make("codex"),
      childThreadId: null,
      title: "SDK Reviewer",
      prompt: "review sdk",
      result: null,
    } as const;

    const cases: ReadonlyArray<{
      readonly name: string;
      readonly items: Item[];
      readonly expectedIntent: boolean;
    }> = [
      {
        name: "active subagent with meaningful progress",
        items: [{ ...childBase, progress: "Reviewing SDK configuration" }],
        expectedIntent: true,
      },
      {
        name: "active subagent with multi-line progress after title",
        items: [{ ...childBase, progress: "SDK Reviewer\n**Checking token refresh**" }],
        expectedIntent: true,
      },
      {
        name: "active subagent with command progress",
        items: [{ ...childBase, progress: "Running git diff --stat" }],
        expectedIntent: false,
      },
      {
        name: "active subagent with command progress matching title",
        items: [{ ...childBase, title: "Git status", progress: "Running git status" }],
        expectedIntent: false,
      },
      {
        name: "active subagent with command progress followed by intent line",
        items: [
          {
            ...childBase,
            title: "Git status",
            progress: "Running git status\nChecking contract drift",
          },
        ],
        expectedIntent: true,
      },
      {
        name: "active subagent without progress",
        items: [childBase],
        expectedIntent: false,
      },
      {
        name: "active subagent whose progress only repeats its title",
        items: [{ ...childBase, progress: "SDK Reviewer" }],
        expectedIntent: false,
      },
      {
        name: "completed subagent with progress",
        items: [{ ...childBase, status: "completed", progress: "Reviewing SDK configuration" }],
        expectedIntent: false,
      },
      {
        name: "active delegate_task tool with progress",
        items: [
          tool("delegate_task", { role: "SDK Reviewer", progress: "Reviewing SDK configuration" }),
        ],
        expectedIntent: true,
      },
      {
        name: "active delegate_task tool without progress",
        items: [tool("delegate_task", { role: "SDK Reviewer" })],
        expectedIntent: false,
      },
      {
        name: "active todo_list step",
        items: [plan("Wiring live status narrator")],
        expectedIntent: true,
      },
      {
        name: "completed reasoning heading",
        items: [thought("**Checking contract drift**", "completed"), command("node -e '1'")],
        expectedIntent: true,
      },
      {
        name: "false-positive non-action reasoning line",
        items: [thought("Something is wrong here.", "completed"), command("node -e '1'")],
        expectedIntent: false,
      },
      {
        name: "streaming assistant message",
        items: [
          {
            ...base,
            type: "assistant_message",
            messageId: MessageId.make("m1"),
            streaming: true,
            text: "Here is",
          },
        ],
        expectedIntent: true,
      },
      {
        name: "streaming proposed plan",
        items: [
          {
            ...base,
            type: "proposed_plan",
            planId: PlanId.make("p1"),
            streaming: true,
            markdown: "# Plan",
          },
        ],
        expectedIntent: true,
      },
      {
        name: "command_execution with explicit description",
        items: [command("vp test", null, "Verify live status parity")],
        expectedIntent: true,
      },
      {
        name: "command_execution without model summary",
        items: [command("cat -n apps/server/src/lint.ts")],
        expectedIntent: false,
      },
      {
        name: "dynamic_tool with toolSummary",
        items: [tool("mcp_t3-code_tool_call", { toolSummary: "Checking CI failures" })],
        expectedIntent: true,
      },
      {
        name: "dynamic_tool read_file",
        items: [tool("read_file", { path: "/repo/a.ts" })],
        expectedIntent: false,
      },
      {
        name: "file_change",
        items: [{ ...base, type: "file_change", fileName: "/repo/a.ts" }],
        expectedIntent: false,
      },
      {
        name: "file_search",
        items: [{ ...base, type: "file_search", pattern: "foo" }],
        expectedIntent: false,
      },
      {
        name: "web_search",
        items: [{ ...base, type: "web_search", patterns: ["vitest"] }],
        expectedIntent: false,
      },
    ];

    for (const testCase of cases) {
      const clientIntent =
        deriveLiveActivitySummary(projection(testCase.items))?.quality === "intent";
      const serverIntent = analyzeCurrentRunIntent({
        items: testCase.items,
        runId,
      }).hasStrongIntent;
      expect(clientIntent, `${testCase.name} (client)`).toBe(testCase.expectedIntent);
      expect(serverIntent, `${testCase.name} (server)`).toBe(testCase.expectedIntent);
      expect(serverIntent, `${testCase.name} (parity)`).toBe(clientIntent);
    }

    const gitStatusSubagent: Item = {
      ...childBase,
      title: "Git status",
      progress: "Running git status",
    };
    const gitStatusSummary = deriveLiveActivitySummary(projection([gitStatusSubagent]));
    expect(gitStatusSummary).toEqual({ phrase: "Checking git status", quality: "tool" });
    expect(resolveLiveActivityPhrase(gitStatusSummary, "Checking PR #59890 contract")).toBe(
      "Checking PR #59890 contract",
    );
  });
});
