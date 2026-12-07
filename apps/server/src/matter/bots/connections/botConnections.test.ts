// @effect-diagnostics nodeBuiltinImport:off -- Tests use a temp database file, an inline stdio server and a loopback HTTP server.
import * as NodeFS from "node:fs";
import * as NodeHttp from "node:http";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { afterAll, assert, describe, it } from "@effect/vitest";
import {
  EnvironmentId,
  ProviderInstanceId,
  ProviderSessionId,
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
  unlistedToolsAsk,
} from "./botConnectionPolicy.ts";
import { makeBotSessionStamps, makeOlderRulesSessions, rulesKey } from "./botSessionRules.ts";
import * as Connections from "./MatterBotConnections.ts";
import { isMcpProbeError, probeMcpTools } from "./probeMcpTools.ts";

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

  it("only Codex asks before a tool the connection never listed", () => {
    assert.isTrue(unlistedToolsAsk("codex"));
    assert.isFalse(unlistedToolsAsk("claudeAgent"));
    assert.isFalse(unlistedToolsAsk("acpRegistry"));
    assert.isFalse(unlistedToolsAsk(undefined));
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
          // A later write carries a later time, even within the same millisecond.
          assert.isTrue((refreshed?.updatedAt ?? "") > notes.updatedAt);
          assert.isNull(yield* connections.update(BOT, "missing", () => null));
          // Why a listing failed is kept with the connection, and cleared with the error.
          yield* connections.save(BOT, {
            ...notes,
            listError: "The server did not answer in time.",
            listErrorKind: "timeout",
          });
          assert.strictEqual((yield* connections.list(BOT))[0]?.listErrorKind, "timeout");
          yield* connections.save(BOT, notes);
          assert.deepStrictEqual(yield* connections.list(BOT), [notes]);
          yield* connections.remove(BOT, "notes");
          assert.deepStrictEqual(yield* connections.list(BOT), []);
        }).pipe(Effect.provide(database()));
      }),
  );
});

describe("sessions on older rules", () => {
  const first = ProviderSessionId.make("provider-session-1");
  const second = ProviderSessionId.make("provider-session-2");
  const helper = ThreadId.make("thread-helper");
  /** Sessions by id: working ones stay open when asked to close. */
  const fake = (state: Map<ProviderSessionId, "working" | "idle">) => {
    const stamps = makeBotSessionStamps();
    /** A thread of the bot opens a session with the rules as they are now. */
    const open = (threadId: ThreadId, id: ProviderSessionId, fresh = true) => {
      stamps.reading(BOT, threadId);
      stamps.opened(threadId, id, fresh);
    };
    const older = makeOlderRulesSessions(stamps, {
      isLive: (id) => Effect.succeed(state.has(id)),
      closeIfIdle: (_botId, id) =>
        Effect.sync(() => (state.get(id) === "idle" ? state.delete(id) : false)),
    });
    return { stamps, open, older };
  };

  it("tells a rule change from a refresh that changed nothing", () => {
    assert.strictEqual(rulesKey(notes), rulesKey({ ...notes, tools: notes.tools.toReversed() }));
    assert.notStrictEqual(
      rulesKey(notes),
      rulesKey({ ...notes, tools: notes.tools.map((tool) => ({ ...tool, mode: "ask" })) }),
    );
    assert.notStrictEqual(rulesKey(notes), rulesKey(undefined));
  });

  it.effect("closes idle sessions at once and reports nothing left on older rules", () =>
    Effect.gen(function* () {
      const state = new Map([[first, "idle" as const]]);
      const { open, older } = fake(state);
      open(BOT_THREAD, first);
      assert.isFalse(yield* older.changed(BOT));
      assert.isFalse(state.has(first));
      assert.isFalse(yield* older.pending(BOT));
    }),
  );

  it.effect("keeps a working session, reports it, and closes it once it goes idle", () =>
    Effect.gen(function* () {
      const state = new Map<ProviderSessionId, "working" | "idle">([
        [first, "working"],
        [second, "idle"],
      ]);
      const { open, older } = fake(state);
      open(BOT_THREAD, first);
      // A helper thread of the bot has a session of its own.
      open(helper, second);
      assert.isTrue(yield* older.changed(BOT));
      assert.deepStrictEqual([...state.keys()], [first]);
      assert.isTrue(yield* older.pending(BOT));
      // Another bot is not affected.
      assert.isFalse(yield* older.pending("another-bot"));
      // Still working: a sweep leaves it open.
      yield* older.sweep;
      assert.isTrue(yield* older.pending(BOT));
      state.set(first, "idle");
      // Reading never closes a session.
      assert.isTrue(yield* older.pending(BOT));
      assert.isTrue(state.has(first));
      yield* older.sweep;
      assert.isFalse(state.has(first));
      assert.isFalse(yield* older.pending(BOT));
    }),
  );

  it.effect("a session on older rules stays marked until it reopens", () =>
    Effect.gen(function* () {
      const state = new Map([[first, "working" as const]]);
      const { stamps, open, older } = fake(state);
      open(BOT_THREAD, first);
      assert.isFalse(stamps.isOlder(first));
      assert.isTrue(yield* older.changed(BOT));
      // The next turn's open sees this and closes the session before reusing it.
      assert.isTrue(stamps.isOlder(first));
      open(BOT_THREAD, first);
      assert.isFalse(stamps.isOlder(first));
      assert.isFalse(yield* older.pending(BOT));
    }),
  );

  it("rules read before a change count as older, and a joining thread never renews a session", () => {
    const { stamps } = fake(new Map());
    stamps.reading(BOT, BOT_THREAD);
    stamps.changed(BOT);
    stamps.opened(BOT_THREAD, first, true);
    assert.isTrue(stamps.isOlder(first));
    // A helper joins the same live session with the new rules: the session is still older.
    stamps.reading(BOT, helper);
    stamps.opened(helper, first, false);
    assert.isTrue(stamps.isOlder(first));
    // A thread that is no bot's leaves no mark.
    stamps.opened(helper, second, true);
    assert.isFalse(stamps.isOlder(second));
  });

  it.effect("a whole-server session is older only than a change to its servers", () =>
    Effect.gen(function* () {
      const state = new Map([
        [first, "working" as const],
        [second, "working" as const],
      ]);
      const { stamps, older } = fake(state);
      stamps.reading(BOT, BOT_THREAD, false);
      stamps.opened(BOT_THREAD, first, true);
      // An Allow or Ask rule never reaches it.
      assert.isFalse(yield* older.changed(BOT, false));
      assert.isFalse(stamps.isOlder(first));
      // A helper on a per-tool driver does get that rule.
      stamps.reading(BOT, helper, true);
      stamps.opened(helper, second, true);
      assert.isTrue(yield* older.changed(BOT, false));
      assert.isFalse(stamps.isOlder(first));
      assert.isTrue(stamps.isOlder(second));
      // An Off rule that leaves a server out reaches both.
      assert.isTrue(yield* older.changed(BOT, true));
      assert.isTrue(stamps.isOlder(first));
    }),
  );

  it.effect("names the servers whose change a working session has not seen", () =>
    Effect.gen(function* () {
      const state = new Map([[first, "working" as const]]);
      const { stamps, older } = fake(state);
      stamps.reading(BOT, BOT_THREAD, false);
      stamps.opened(BOT_THREAD, first, true);
      // An Ask rule on linear never reaches a whole-server session; an Off rule on notes does.
      yield* older.changed(BOT, false, "linear");
      assert.deepStrictEqual(yield* older.pendingServers(BOT), []);
      yield* older.changed(BOT, true, "notes");
      assert.deepStrictEqual(yield* older.pendingServers(BOT), ["notes"]);
      // Lifting it again is one more change the session has not seen.
      yield* older.changed(BOT, true, "notes");
      yield* older.changed(BOT, true, "linear");
      assert.deepStrictEqual(yield* older.pendingServers(BOT), ["linear", "notes"]);
      // Its next session starts from every change so far.
      state.delete(first);
      assert.deepStrictEqual(yield* older.pendingServers(BOT), []);
      stamps.reading(BOT, BOT_THREAD, false);
      stamps.opened(BOT_THREAD, second, true);
      state.set(second, "working");
      assert.deepStrictEqual(yield* older.pendingServers(BOT), []);
    }),
  );

  it.effect("a kept session that ended on its own no longer counts", () =>
    Effect.gen(function* () {
      const state = new Map([[first, "working" as const]]);
      const { open, older } = fake(state);
      open(BOT_THREAD, first);
      assert.isTrue(yield* older.changed(BOT));
      state.delete(first);
      assert.isFalse(yield* older.pending(BOT));
      // A later change with no open session has nothing on older rules.
      assert.isFalse(yield* older.changed(BOT));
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

  const failure = (probe: Promise<unknown>) =>
    probe.then(
      () => null,
      (error: unknown) => (isMcpProbeError(error) ? error : null),
    );

  it("reports a server that exits before answering as stopped", async () => {
    const error = await failure(
      probeMcpTools({
        type: "stdio",
        command: process.execPath,
        args: ["-e", "process.exit(3)"],
        env: [],
      }),
    );
    assert.strictEqual(error?.kind, "stopped");
    assert.match(error?.message ?? "", /exited/);
  });

  it("reports a command that is not installed as stopped", async () => {
    const error = await failure(
      probeMcpTools({ type: "stdio", command: "matter-no-such-command", args: [], env: [] }),
    );
    assert.strictEqual(error?.kind, "stopped");
  });

  it("reports a server that never answers as a timeout", async () => {
    const error = await failure(
      probeMcpTools(
        {
          type: "stdio",
          command: process.execPath,
          args: ["-e", "setInterval(() => {}, 1000)"],
          env: [],
        },
        200,
      ),
    );
    assert.strictEqual(error?.kind, "timeout");
  });

  it("reports an HTTP server that wants sign-in, one that refuses, and one that is not there", async () => {
    let status = 401;
    const server = NodeHttp.createServer((_request, response) => {
      response.writeHead(status).end();
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as { port: number };
    const url = `http://127.0.0.1:${port}/mcp`;
    const signIn = await failure(probeMcpTools({ type: "http", url, headers: [] }));
    status = 403;
    const refused = await failure(probeMcpTools({ type: "http", url, headers: [] }));
    await new Promise((resolve) => server.close(resolve));
    assert.strictEqual(signIn?.kind, "sign_in");
    // Signing in again would not help a server that refuses outright.
    assert.strictEqual(refused?.kind, "failed");
    const gone = await failure(probeMcpTools({ type: "http", url, headers: [] }));
    assert.strictEqual(gone?.kind, "unreachable");
  });
});
