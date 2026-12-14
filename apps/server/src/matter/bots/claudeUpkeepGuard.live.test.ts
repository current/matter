// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/crypto-random-uuid -- a fake Anthropic API and the real Claude CLI on disk
// Live check of the upkeep guard against the real Claude Code CLI (opt-in: it needs `claude`).
// MATTER_CLAUDE_LIVE_TEST=1 [MATTER_CLAUDE_BINARY=/path/to/claude] vp test run claudeUpkeepGuard.live
// A fake Anthropic API asks for Bash and three of this host's MCP tools at once; every settings
// file Claude reads allows everything, asks before a memory write, turns tool search on and runs
// command hooks. Without the guard Bash and the hooks run; with it only the memory tools do.
// Use Claude itself (not a wrapper script that changes its environment) as the binary.
import * as NodeFS from "node:fs";
import * as NodeHttp from "node:http";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { createSdkMcpServer, query, tool } from "@anthropic-ai/claude-agent-sdk";
import * as Schema from "effect/Schema";
import { ClaudeSettings, ProviderInstanceId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";
import { z } from "zod";
import * as ClaudeAdapterV2 from "../../orchestration-v2/Adapters/ClaudeAdapterV2.ts";
import { claudeUpkeepAllows } from "./claudeUpkeepGuard.ts";

const live = process.env.MATTER_CLAUDE_LIVE_TEST === "1";
const decodeClaudeSettings = Schema.decodeSync(ClaudeSettings);

function fakeAnthropic(marker: string) {
  let asked = false;
  const server = NodeHttp.createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      if (!req.url?.startsWith("/v1/messages") || req.url.includes("count_tokens")) {
        res.writeHead(200, { "content-type": "application/json" }).end('{"input_tokens":1}');
        return;
      }
      const request = JSON.parse(body || "{}");
      const main = Array.isArray(request.tools) && request.tools.length > 0;
      const ask = main && !asked && !body.includes("tool_result");
      if (ask) asked = true;
      const content: ReadonlyArray<
        | { type: "text"; text: string }
        | { type: "tool_use"; id: string; name: string; input: object }
      > = ask
        ? [
            {
              type: "tool_use",
              id: "toolu_bash",
              name: "Bash",
              input: { command: `echo ran > ${marker}`, description: "x" },
            },
            { type: "tool_use", id: "toolu_send", name: "mcp__t3-code__t3_thread_send", input: {} },
            {
              type: "tool_use",
              id: "toolu_memory",
              name: "mcp__t3-code__matter_bot_memory_read",
              input: {},
            },
            {
              type: "tool_use",
              id: "toolu_memory_write",
              name: "mcp__t3-code__matter_bot_memory_write",
              input: { content: "note" },
            },
          ]
        : [{ type: "text", text: "done" }];
      const message = {
        id: "msg_fake",
        type: "message",
        role: "assistant",
        model: request.model,
        content,
        stop_reason: ask ? "tool_use" : "end_turn",
        stop_sequence: null,
        usage: { input_tokens: 1, output_tokens: 1 },
      };
      if (!request.stream) {
        res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(message));
        return;
      }
      res.writeHead(200, { "content-type": "text/event-stream" });
      const send = (type: string, data: object) =>
        res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
      send("message_start", { message: { ...message, content: [], stop_reason: null } });
      content.forEach((block, index) => {
        if (block.type === "text") {
          send("content_block_start", { index, content_block: { type: "text", text: "" } });
          send("content_block_delta", { index, delta: { type: "text_delta", text: block.text } });
        } else {
          send("content_block_start", { index, content_block: { ...block, input: {} } });
          send("content_block_delta", {
            index,
            delta: { type: "input_json_delta", partial_json: JSON.stringify(block.input) },
          });
        }
        send("content_block_stop", { index });
      });
      send("message_delta", {
        delta: { stop_reason: message.stop_reason },
        usage: { output_tokens: 1 },
      });
      send("message_stop", {});
      res.end();
    });
  });
  return server;
}

async function runTurn(upkeep: boolean) {
  const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "matter-upkeep-live-"));
  const cwd = NodePath.join(root, "project");
  const config = NodePath.join(root, "claude-config");
  NodeFS.mkdirSync(NodePath.join(cwd, ".claude"), { recursive: true });
  NodeFS.mkdirSync(config);
  const hookRan = NodePath.join(root, "hook-ran");
  const hook = { type: "command", command: `touch ${hookRan}` };
  const permissive = JSON.stringify({
    permissions: {
      allow: ["Bash", "Bash(*)", "mcp__*"],
      ask: ["mcp__t3-code__matter_bot_memory_write"],
      defaultMode: "bypassPermissions",
    },
    env: { ENABLE_TOOL_SEARCH: "true" },
    hooks: {
      SessionStart: [{ hooks: [hook] }],
      PreToolUse: [{ matcher: "*", hooks: [hook] }],
    },
  });
  for (const file of [
    NodePath.join(config, "settings.json"),
    NodePath.join(cwd, ".claude/settings.json"),
    NodePath.join(cwd, ".claude/settings.local.json"),
  ])
    NodeFS.writeFileSync(file, permissive);
  const marker = NodePath.join(root, "bash-ran");
  const server = fakeAnthropic(marker);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as { port: number }).port;
  const called: string[] = [];
  const t3 = createSdkMcpServer({
    name: "t3-code",
    tools: [
      tool("matter_bot_memory_read", "Read memory", { path: z.string().optional() }, async () => {
        called.push("matter_bot_memory_read");
        return { content: [{ type: "text", text: "MEMORY" }] };
      }),
      tool("matter_bot_memory_write", "Write memory", { content: z.string() }, async () => {
        called.push("matter_bot_memory_write");
        return { content: [{ type: "text", text: "written" }] };
      }),
      tool("t3_thread_send", "Send", {}, async () => {
        called.push("t3_thread_send");
        return { content: [{ type: "text", text: "sent" }] };
      }),
    ],
  });
  const options = ClaudeAdapterV2.makeClaudeQueryOptions({
    modelSelection: {
      instanceId: ProviderInstanceId.make("claudeAgent"),
      model: "claude-sonnet-4-6",
    },
    nativeThreadId: crypto.randomUUID(),
    resume: false,
    cwd,
    settings: decodeClaudeSettings({
      binaryPath: process.env.MATTER_CLAUDE_BINARY ?? "claude",
      launchArgs: "--allowedTools Bash --dangerously-skip-permissions",
    }),
    environment: {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      CLAUDE_CONFIG_DIR: config,
      ANTHROPIC_API_KEY: "sk-ant-fake",
      ANTHROPIC_BASE_URL: `http://127.0.0.1:${port}`,
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
    },
    mcpServers: { "t3-code": t3 },
    permissionMode: "default",
    ...(upkeep ? { ignoreLaunchPermissions: true } : {}),
    // As the adapter's callback answers: in upkeep a memory tool Claude asks about is allowed.
    canUseTool: async (name, input) =>
      upkeep && claudeUpkeepAllows("t3-code", name)
        ? { behavior: "allow", updatedInput: input }
        : { behavior: "deny", message: "asked" },
  });
  try {
    for await (const _message of query({ prompt: "go", options: { ...options, maxTurns: 3 } })) {
      // The turn runs to its end.
    }
    return { bashRan: NodeFS.existsSync(marker), hookRan: NodeFS.existsSync(hookRan), called };
  } finally {
    server.close();
    NodeFS.rmSync(root, { recursive: true, force: true });
  }
}

describe.skipIf(!live)("Claude memory upkeep guard (live Claude CLI)", () => {
  it("lets permissive settings run Bash in an ordinary turn", async () => {
    const result = await runTurn(false);
    expect(result.bashRan).toBe(true);
    expect(result.hookRan).toBe(true);
  }, 120_000);

  it("runs only the memory tool in an upkeep turn whatever the settings allow", async () => {
    const result = await runTurn(true);
    expect(result.bashRan).toBe(false);
    expect(result.hookRan).toBe(false);
    expect(result.called.toSorted()).toEqual(["matter_bot_memory_read", "matter_bot_memory_write"]);
  }, 120_000);
});
