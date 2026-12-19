import {
  MessageId,
  NodeId,
  PlanId,
  ProviderDriverKind,
  ProviderInstanceId,
  RunId,
  ThreadId,
  TurnItemId,
  type OrchestrationV2TurnItem as Item,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import { deriveLiveActivityPhrase } from "./liveActivitySummary.ts";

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
const phrase = (items: Item[], title?: string) =>
  deriveLiveActivityPhrase(
    { runs: [{ id: runId }], visibleTurnItems: items.map((item) => ({ item })) },
    title,
  );
const tool = (toolName: string, input: unknown = {}) =>
  ({ ...base, type: "dynamic_tool", toolName, input }) as const;
const command = (input: string, title: string | null = null) =>
  ({ ...base, type: "command_execution", input, title }) as const;
const thought = (text: string) => ({ ...base, type: "reasoning", streaming: true, text }) as const;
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
  it.each([
    ["read_file", { path: "/work/src/page.ts" }, "Reading page.ts"],
    ["Read", { file_path: "C:\\work\\diagram.PNG" }, "Viewing diagram.PNG"],
    ["view_file", '{"AbsolutePath":"/src/Logo.svg"}', "Viewing Logo.svg"],
    ["file-read", { filePath: "notes.md" }, "Reading notes.md"],
    ["multi_replace_file_content", { TargetFile: "/src/style.css" }, "Editing style.css"],
    ["apply_patch", "*** Update File: a.ts\n*** Add File: b.ts", "Updating 2 files"],
    ["grep_search", { Query: "fontSize" }, "Searching fontSize"],
    ["glob", { pattern: "**/*.tsx" }, "Searching **/*.tsx"],
    ["find_by_name", {}, "Searching codebase"],
    ["search_web", { query: "CSS contrast" }, "Searching CSS contrast"],
    ["read_url_content", { Url: "https://www.example.com/doc?id=2" }, "Reading example.com"],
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
    ["mcp_t3-code_tool_call", {}, "Using tool"],
    ["mcp__custom__listProjects", {}, "Listing projects"],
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

  it("keeps shell syntax and environment assignments out of labels", () => {
    const script = 'D="$PWD/.t3/proof"; mkdir -p "$D"\necho "$D"';
    expect(phrase([command(script, script)])).toMatch(/^Running (?:mkdir|command)$/);
    expect(phrase([command("git status", "Inspect working tree")])).toBe("Inspecting working tree");
    expect(phrase([command("git status", "Run git status -s | cat")])).toBe("Checking git status");
    expect(phrase([tool("write_file", { path: "a".repeat(90) })])).toHaveLength(44);
  });

  it("prioritizes active tools, the last concise heading and the current plan in that order", () => {
    const reasoning = thought(
      "**Planning navigation fix**\nNotes\n### Inspecting `scroll anchor`:\n**Thinking**\n**This is a very long sentence that should never become a status heading.**",
    );
    const todo = plan("Update the docs");
    expect(phrase([todo, reasoning])).toBe("Inspecting scroll anchor");
    expect(phrase([todo, thought("**Checking contrast**")])).toBe("Checking contrast");
    expect(phrase([todo, thought("**Thinking...**")])).toBe("Updating the docs");
    const edit = { ...base, type: "file_change", fileName: "/src/site.ts" } as const;
    expect(phrase([edit, todo, reasoning])).toBe("Editing site.ts");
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
});
