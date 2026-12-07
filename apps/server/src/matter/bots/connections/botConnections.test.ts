// @effect-diagnostics nodeBuiltinImport:off -- Tests use a temp database file and an inline stdio server.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { afterAll, assert, describe, it } from "@effect/vitest";
import {
  EnvironmentId,
  ProviderInstanceId,
  ThreadId,
  type MatterBotConnection,
  type ResolvedMcpServer,
} from "@t3tools/contracts";
import type * as McpProviderSession from "@t3tools/provider-core/server/mcpSession";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { agentTools } from "../../../mcp/resolveAgentTools.ts";
import * as ClaudeAdapterV2 from "../../../orchestration-v2/Adapters/ClaudeAdapterV2.ts";
import * as CodexAdapterV2 from "../../../orchestration-v2/Adapters/CodexAdapterV2.ts";
import {
  botIdForThread,
  defaultToolMode,
  mergeListedTools,
  restrictBotServers,
  supportsPerToolModes,
  toolModeFor,
} from "./botConnectionPolicy.ts";
import * as Connections from "./MatterBotConnections.ts";
import { probeMcpTools } from "./probeMcpTools.ts";

const BOT = "0b7e3c1a-2f4d-4c8e-9a1b-3d5e7f901234";
const BOT_THREAD = ThreadId.make(`matter-bot-${BOT}`);
const stdio = (name: string): ResolvedMcpServer => ({
  name,
  transport: { type: "stdio", command: "node", args: [`${name}.mjs`], env: [] },
});
const notes: MatterBotConnection = {
  server: "notes",
  tools: [
    { name: "list_notes", readOnly: true, mode: "allow" },
    { name: "add_note", readOnly: false, mode: "ask" },
    { name: "clear_notes", readOnly: false, mode: "off" },
  ],
  listError: null,
  updatedAt: "2026-12-06T00:00:00.000Z",
};
const session = (
  servers: ReadonlyArray<ResolvedMcpServer>,
): McpProviderSession.McpProviderSessionConfig => ({
  environmentId: EnvironmentId.make("environment-bot"),
  threadId: BOT_THREAD,
  providerSessionId: "mcp-session-bot",
  providerInstanceId: ProviderInstanceId.make("claudeAgent"),
  endpoint: "http://127.0.0.1:43123/mcp",
  authorizationHeader: "Bearer test-token",
  browserToolsAvailable: false,
  tools: agentTools(servers, []),
});

describe("tool modes", () => {
  it("defaults read-only tools to Allow and everything else to Ask", () => {
    assert.strictEqual(defaultToolMode({ readOnly: true }), "allow");
    assert.strictEqual(defaultToolMode({ readOnly: false }), "ask");
  });

  it("resolves Allow, Ask and Off per tool, and asks for a tool the connection never listed", () => {
    assert.strictEqual(toolModeFor(notes, "list_notes"), "allow");
    assert.strictEqual(toolModeFor(notes, "add_note"), "ask");
    assert.strictEqual(toolModeFor(notes, "clear_notes"), "off");
    assert.strictEqual(toolModeFor(notes, "added_later"), "ask");
  });

  it("keeps the user's choices when the tool list is refreshed", () => {
    const merged = mergeListedTools(notes.tools, [
      { name: "list_notes", readOnly: true },
      { name: "clear_notes", readOnly: false },
      { name: "search_notes", readOnly: true },
      { name: "export_notes", readOnly: false },
    ]);
    assert.deepStrictEqual(
      merged.map((tool) => [tool.name, tool.mode]),
      [
        ["list_notes", "allow"],
        ["clear_notes", "off"],
        ["search_notes", "allow"],
        ["export_notes", "ask"],
      ],
    );
  });

  it("finds the bot from its main thread or a descendant's root", () => {
    assert.strictEqual(botIdForThread(BOT_THREAD, BOT_THREAD), BOT);
    assert.strictEqual(botIdForThread(ThreadId.make("subagent-1"), BOT_THREAD), BOT);
    assert.isNull(botIdForThread(ThreadId.make("thread-1"), ThreadId.make("thread-1")));
  });

  it("gives a bot only granted servers, with their tool rules", () => {
    const servers = [stdio("github"), stdio("notes")];
    assert.deepStrictEqual(restrictBotServers(servers, [notes], true), [
      {
        ...stdio("notes"),
        toolModes: { list_notes: "allow", add_note: "ask", clear_notes: "off" },
      },
    ]);
    assert.deepStrictEqual(restrictBotServers(servers, [], true), []);
  });

  it("drops a server with an Off tool whole when the provider cannot filter tools", () => {
    assert.isTrue(supportsPerToolModes("claudeAgent"));
    assert.isTrue(supportsPerToolModes("codex"));
    assert.isFalse(supportsPerToolModes("acpRegistry"));
    assert.deepStrictEqual(restrictBotServers([stdio("notes")], [notes], false), []);
    const noneOff = { ...notes, tools: notes.tools.filter((tool) => tool.mode !== "off") };
    assert.strictEqual(restrictBotServers([stdio("notes")], [noneOff], false).length, 1);
  });
});

describe("provider session config", () => {
  const restricted = restrictBotServers([stdio("github"), stdio("notes")], [notes], true);

  it("Claude: only granted servers, with allow, ask and deny rules", () => {
    const overrides = ClaudeAdapterV2.claudeMcpQueryOverrides({
      mcpSession: session(restricted),
      readOnlySandbox: false,
    });
    assert.deepStrictEqual(Object.keys(overrides.mcpServers ?? {}).toSorted(), [
      "notes",
      "t3-code",
    ]);
    assert.deepStrictEqual(overrides.sdkSettings?.permissions, {
      allow: ["mcp__notes__list_notes"],
      ask: ["mcp__notes__add_note"],
      deny: ["mcp__notes__clear_notes"],
    });
    // The user's servers are still never pre-approved through allowedTools.
    assert.isFalse(overrides.allowedTools?.some((tool) => tool.startsWith("mcp__notes")));
  });

  it("Claude: a thread with no tool rules gets no permission settings", () => {
    const overrides = ClaudeAdapterV2.claudeMcpQueryOverrides({
      mcpSession: session([stdio("github")]),
      readOnlySandbox: false,
    });
    assert.isUndefined(overrides.sdkSettings);
  });

  it("Codex: only granted servers; off tools disabled, allowed approved, the rest prompt", () => {
    const { config } = CodexAdapterV2.codexThreadRuntimeParams({
      threadId: BOT_THREAD,
      mcpSession: session(restricted),
    });
    assert.isUndefined(config["mcp_servers.github"]);
    assert.deepStrictEqual(config["mcp_servers.notes"], {
      command: "node",
      args: ["notes.mjs"],
      env: {},
      default_tools_approval_mode: "prompt",
      disabled_tools: ["clear_notes"],
      tools: {
        list_notes: { approval_mode: "approve" },
        add_note: { approval_mode: "prompt" },
      },
    });
  });

  it("Codex: a server without tool rules is passed as before", () => {
    const { config } = CodexAdapterV2.codexThreadRuntimeParams({
      threadId: ThreadId.make("thread-1"),
      mcpSession: session([stdio("github")]),
    });
    assert.deepStrictEqual(config["mcp_servers.github"], {
      command: "node",
      args: ["github.mjs"],
      env: {},
    });
  });
});

describe("MatterBotConnections", () => {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "matter-bot-connections-"));
  afterAll(() => NodeFS.rmSync(dir, { recursive: true, force: true }));
  const database = () =>
    Connections.layer.pipe(
      Layer.provide(NodeSqliteClient.layer({ filename: NodePath.join(dir, "state.sqlite") })),
      Layer.fresh,
    );
  const userTools = agentTools([stdio("github"), stdio("notes")], ["skill-off"]);

  it.effect(
    "restricts a bot's threads, leaves other threads alone, and persists across restart",
    () =>
      Effect.gen(function* () {
        yield* Effect.gen(function* () {
          const connections = yield* Connections.MatterBotConnections;
          const before = yield* connections.restrict({
            threadId: BOT_THREAD,
            rootThreadId: BOT_THREAD,
            driver: "codex",
            tools: userTools,
          });
          // A bot with nothing granted gets no user servers; its skill switches stay.
          assert.deepStrictEqual(before.servers, []);
          assert.deepStrictEqual(before.disabledSkills, ["skill-off"]);
          yield* connections.save(BOT, notes);
        }).pipe(Effect.provide(database()));

        // A new layer on the same file stands in for a server restart.
        yield* Effect.gen(function* () {
          const connections = yield* Connections.MatterBotConnections;
          assert.deepStrictEqual(yield* connections.list(BOT), [notes]);
          const subagent = yield* connections.restrict({
            threadId: ThreadId.make("subagent-of-bot"),
            rootThreadId: BOT_THREAD,
            driver: "claudeAgent",
            tools: userTools,
          });
          assert.deepStrictEqual(
            subagent.servers.map((server) => [server.name, server.toolModes]),
            [["notes", { list_notes: "allow", add_note: "ask", clear_notes: "off" }]],
          );
          assert.notStrictEqual(subagent.fingerprint, userTools.fingerprint);
          const other = yield* connections.restrict({
            threadId: ThreadId.make("thread-1"),
            rootThreadId: ThreadId.make("thread-1"),
            driver: "claudeAgent",
            tools: userTools,
          });
          assert.strictEqual(other, userTools);
          // A refresh merges into what is stored at write time, so a rule changed meanwhile stays.
          yield* connections.update(BOT, "notes", (current) =>
            current === undefined
              ? null
              : { ...current, tools: current.tools.map((tool) => ({ ...tool, mode: "ask" })) },
          );
          const refreshed = yield* connections.update(BOT, "notes", (current) => ({
            ...notes,
            tools: mergeListedTools(current?.tools ?? [], [{ name: "list_notes", readOnly: true }]),
          }));
          assert.deepStrictEqual(refreshed?.tools, [
            { name: "list_notes", readOnly: true, mode: "ask" },
          ]);
          assert.isNull(yield* connections.update(BOT, "missing", () => null));
          yield* connections.remove(BOT, "notes");
          assert.deepStrictEqual(yield* connections.list(BOT), []);
        }).pipe(Effect.provide(database()));
      }),
  );
});

describe("probeMcpTools", () => {
  const server = `
    const tools = [
      { name: "list_notes", inputSchema: { type: "object" }, annotations: { readOnlyHint: true, title: "List notes" } },
      { name: "add_note", description: "Saves a note.", inputSchema: { type: "object" } },
    ];
    require("node:readline").createInterface({ input: process.stdin }).on("line", (line) => {
      const message = JSON.parse(line);
      if (message.id === undefined) return;
      const result = message.method === "initialize"
        ? { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "t", version: "1" } }
        : { tools };
      console.log("a log line that is not JSON-RPC");
      process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: message.id, result }) + "\\n");
    });`;

  it("lists a stdio server's tools with their read-only hint", async () => {
    const tools = await probeMcpTools({
      type: "stdio",
      command: process.execPath,
      args: ["-e", server],
      env: [],
    });
    assert.deepStrictEqual(tools, [
      { name: "list_notes", title: "List notes", readOnly: true },
      { name: "add_note", description: "Saves a note.", readOnly: false },
    ]);
  });

  it("reports a server that exits before answering", async () => {
    let message = "";
    await probeMcpTools({
      type: "stdio",
      command: process.execPath,
      args: ["-e", "process.exit(3)"],
      env: [],
    }).catch((error: Error) => {
      message = error.message;
    });
    assert.match(message, /exited/);
  });
});
