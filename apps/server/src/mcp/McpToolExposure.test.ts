import { EnvironmentId, ProviderInstanceId, ThreadId } from "@t3tools/contracts";
import { hostManagedBotTool } from "@t3tools/provider-core/server/botPolicy";
import { expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import { Tool } from "effect/ai";

import type { McpCapability, McpInvocationScope } from "./McpInvocationContext.ts";
import * as McpToolExposure from "./McpToolExposure.ts";
import { botSessionAllowsTool } from "./toolkits/matterBots/grants.ts";
import { HtmlToolkit } from "./toolkits/html/tools.ts";
import { MatterArtifactsToolkit } from "./toolkits/matterArtifacts/tools.ts";
import { ThreadToolkit } from "./toolkits/thread/tools.ts";
import { ToolSearchToolkit } from "./toolkits/toolSearch/tools.ts";

it("lists every delegation tool before a search, so a child can always be stopped", () => {
  const exposure = McpToolExposure.make(Effect.succeed([]), () => Effect.void);

  for (const tool of [
    "orchestrator_capabilities",
    "delegate_task",
    "task_status",
    "task_cancel",
    McpToolExposure.TOOL_SEARCH,
  ]) {
    expect(exposure.isListed("session", tool)).toBe(true);
  }
  expect(exposure.isListed("session", "schedule_task")).toBe(false);
});

it("lists bot core tools instead of coding delegation tools for bot sessions", () => {
  const exposure = McpToolExposure.make(Effect.succeed([]), () => Effect.void);

  for (const tool of [
    "matter_bot_ask",
    "matter_bot_show",
    "matter_bot_web_search",
    "matter_bot_web_fetch",
    "matter_bot_message_user",
    "matter_bot_memory_search",
    "matter_bot_memory_read",
    "matter_bot_remember",
    "matter_bot_scratchpad_list",
    "matter_bot_scratchpad_add",
    "matter_bot_scratchpad_update",
    "matter_bot_scratchpad_remove",
    "matter_bot_gmail_accounts",
    "matter_bot_gmail_draft_email",
    "matter_bot_calendar_list",
    McpToolExposure.TOOL_SEARCH,
    McpToolExposure.TOOL_CALL,
  ]) {
    expect(hostManagedBotTool(tool), tool).toBe(true);
    expect(exposure.isListed("session", tool, "deferred-proxy", "bot")).toBe(true);
  }
  for (const codingTool of ["orchestrator_capabilities", "delegate_task", "task_status"]) {
    expect(exposure.isListed("session", codingTool, "deferred-proxy", "bot")).toBe(false);
  }
});

it("hides coding-only MCP toolkits from companion bot sessions while respecting granted capabilities", () => {
  const makeScope = (
    sessionProfile: "coding" | "bot",
    capabilities: ReadonlyArray<McpCapability>,
  ): McpInvocationScope => ({
    environmentId: EnvironmentId.make("env-test"),
    capabilities: new Set(capabilities),
    issuedAt: 0,
    requestNamespace: "req",
    thread: {
      threadId: ThreadId.make("matter-bot-test"),
      providerSessionId: "sess",
      providerInstanceId: ProviderInstanceId.make("claudeAgent"),
      sessionProfile,
    },
    client: undefined,
  });

  const companionBot = makeScope("bot", []);
  for (const hidden of [
    "link_pull_request",
    "watch_pull_request",
    "ci_logs",
    "t3_worktree_list",
    "link_issue",
    "delegate_task",
    "orchestrator_capabilities",
    "t3_thread_launch",
    "matter_task_create",
    "claude_cloud_launch",
    "design_guide",
    "t3_theme_set",
    "preview_open",
    "device_list",
    "schedule_task",
    "update_scheduled_task",
    "delete_scheduled_task",
    "run_scheduled_task_now",
  ]) {
    expect(botSessionAllowsTool(companionBot, hidden)).toBe(false);
  }
  for (const allowed of [
    "matter_bot_ask",
    "matter_bot_show",
    "matter_bot_web_search",
    "matter_bot_web_fetch",
    "matter_bot_message_user",
    "matter_bot_memory_search",
    "matter_bot_gmail_accounts",
    "matter_bot_gmail_draft_email",
    "matter_bot_calendar_list",
    "matter_bot_routine_create",
    "matter_room_post",
    "list_scheduled_tasks",
    "tool_search",
    "tool_call",
  ]) {
    expect(botSessionAllowsTool(companionBot, allowed)).toBe(true);
  }

  const projectBot = makeScope("bot", ["worktree", "pull-requests", "issues", "orchestration"]);
  expect(botSessionAllowsTool(projectBot, "link_pull_request")).toBe(true);
  expect(botSessionAllowsTool(projectBot, "t3_worktree_list")).toBe(true);
  expect(botSessionAllowsTool(projectBot, "delegate_task")).toBe(true);
  expect(botSessionAllowsTool(projectBot, "schedule_task")).toBe(false);
  expect(botSessionAllowsTool(projectBot, "delete_scheduled_task")).toBe(false);
  expect(botSessionAllowsTool(projectBot, "run_scheduled_task_now")).toBe(false);
  expect(botSessionAllowsTool(projectBot, "design_guide")).toBe(false);
  expect(botSessionAllowsTool(projectBot, "claude_cloud_launch")).toBe(false);
  expect(botSessionAllowsTool(projectBot, "matter_task_create")).toBe(false);

  const coding = makeScope("coding", []);
  expect(botSessionAllowsTool(coding, "link_pull_request")).toBe(true);
  expect(botSessionAllowsTool(coding, "schedule_task")).toBe(true);
  expect(botSessionAllowsTool(coding, "delete_scheduled_task")).toBe(true);
  expect(botSessionAllowsTool(coding, "run_scheduled_task_now")).toBe(true);
  expect(botSessionAllowsTool(coding, "design_guide")).toBe(true);
  expect(botSessionAllowsTool(coding, "matter_task_create")).toBe(true);
});

it("asks Antigravity to load tool_search up front", () => {
  const meta = Context.getOption(ToolSearchToolkit.tools.tool_search.annotations, Tool.Meta);
  expect(meta._tag === "Some" && meta.value).toEqual(McpToolExposure.ANTIGRAVITY_ALWAYS_LOAD);
});

it.effect(
  "matches matter_artifact_create for shareable, share link, document, and artifact queries",
  () =>
    Effect.gen(function* () {
      const searchableTools: ReadonlyArray<McpToolExposure.SearchableTool> = [
        ...Object.values(MatterArtifactsToolkit.tools),
        ...Object.values(HtmlToolkit.tools),
        ...Object.values(ThreadToolkit.tools),
      ].map((tool) => ({
        name: tool.name,
        description: Tool.getDescription(tool) ?? "",
        inputSchema: { type: "object" },
      }));
      const exposure = McpToolExposure.make(Effect.succeed(searchableTools), () => Effect.void);

      for (const query of ["shareable", "share link", "share", "document", "artifact"]) {
        const results = yield* exposure.search("session", query, { mode: "deferred-proxy" });
        expect(results.map((tool) => tool.name)).toContain("matter_artifact_create");
      }
    }),
);
