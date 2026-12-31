import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { ServerConfig } from "../../../config.ts";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpRouter from "effect/http/HttpRouter";
import { EnvironmentAuth } from "../../../auth/EnvironmentAuth.ts";
import * as Addons from "../../../bots/AddonConfigService.ts";
import { ProviderSessionManagerV2 } from "../../../orchestration-v2/ProviderSessionManager.ts";
import { MatterBotCardService } from "../cards/MatterBotCardService.ts";
import { layer as routes } from "./matterBotConnectionsHttp.ts";
import { makeRegistry } from "../connectors/connectorRegistry.ts";
import { GoogleConnector, googleTools, makeGoogle } from "../connectors/googleOAuthConnector.ts";
import { layer as secretsLayer, ServerSecretStore } from "../../../auth/ServerSecretStore.ts";
// oxlint-disable effecttsgo/node-builtin-import -- Tests use a temp database file, an inline stdio server and a loopback HTTP server.
import * as NodeFS from "node:fs";
import * as NodeHttp from "node:http";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeVM from "node:vm";
import { afterAll, assert, describe, it } from "@effect/vitest";
import type { ResolvedMcpServer } from "@t3tools/contracts/agentTools";
import type { ManagedPolicySummary } from "@t3tools/contracts/managedPolicy";
import {
  AuthSessionId,
  EnvironmentId,
  ProjectId,
  ProviderSessionId,
  ThreadId,
} from "@t3tools/contracts/baseSchemas";
import type { MatterBotConnection } from "@t3tools/contracts/matterBotConnections";
import { matterBotTopicThreadId, type MatterBot } from "@t3tools/contracts/matterNativeBots";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type * as McpProviderSession from "@t3tools/provider-core/server/mcpSession";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import { vi } from "vite-plus/test";
import * as McpClientOAuth from "../../../mcp/McpClientOAuth.ts";
import * as McpGateway from "../../../mcp/McpGateway.ts";
import { agentTools } from "../../../mcp/resolveAgentTools.ts";
import * as ClaudeAdapter from "../../../orchestration-v2/Adapters/ClaudeAdapter.ts";
import * as CodexAdapter from "../../../orchestration-v2/Adapters/CodexAdapter.ts";
import * as ServerSettings from "../../../serverSettings.ts";
import {
  botIdForThread,
  defaultToolMode,
  mergeListedTools,
  toolModeFor,
} from "./botConnectionPolicy.ts";
import {
  accessKey,
  makeBotSessionStamps,
  makeOlderRulesSessions,
  rulesKey,
} from "./botSessionRules.ts";
import * as Connections from "./MatterBotConnections.ts";
import { MatterBotStore } from "../MatterBotStore.ts";
import { withConnectorSession, isMcpProbeError, probeMcpTools } from "./probeMcpTools.ts";

const listConnectorTools = (transport: ResolvedMcpServer["transport"]) =>
  withConnectorSession(transport, (s) => s.listTools());
const callConnectorTool = (
  transport: ResolvedMcpServer["transport"],
  name: string,
  args: Record<string, unknown>,
  signal?: AbortSignal,
) => withConnectorSession(transport, (s) => s.callTool(name, args), signal);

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
});

describe("provider session config", () => {
  const adapterFixture = (server: ResolvedMcpServer, connection: MatterBotConnection) => [
    { ...server, toolModes: Object.fromEntries(connection.tools.map((t) => [t.name, t.mode])) },
  ];
  const restricted = adapterFixture(stdio("notes"), notes);

  it.effect("keeps bot rules through gateway routing and direct OAuth client redaction", () =>
    Effect.gen(function* () {
      const gateway = yield* McpGateway.McpGateway;
      const executor: ResolvedMcpServer = {
        name: "executor",
        transport: {
          type: "http",
          url: "https://executor.invalid/mcp",
          headers: [],
          oauth: { clientId: "registered", clientSecret: { value: "private", sensitive: true } },
        },
      };
      const connection: MatterBotConnection = {
        ...notes,
        server: executor.name,
        tools: [
          { name: "search", readOnly: true, mode: "allow" },
          { name: "call", readOnly: false, mode: "ask" },
          { name: "execute", readOnly: false, mode: "off" },
        ],
      };
      const config = session(adapterFixture(executor, connection));
      const route = (tools: McpProviderSession.McpProviderSessionTools) =>
        gateway.route({ ...config, enabled: true, credentialId: config.providerSessionId, tools });
      const routed = yield* route(config.tools!);
      assert.deepStrictEqual(
        routed.servers.map((s) => s.name),
        ["executor"],
      );
      assert.notInclude(routed.fingerprint, "private");
      const mcpSession = { ...config, tools: routed, botScoped: true };
      const claude = ClaudeAdapter.claudeMcpQueryOverrides({
        mcpSession,
        readOnlySandbox: false,
      });
      assert.deepStrictEqual(claude.sdkSettings?.permissions, {
        allow: ["mcp__executor__search"],
        ask: ["mcp__executor__call"],
        deny: ["mcp__executor__execute"],
      });
      const codex = CodexAdapter.codexThreadRuntimeParams({
        threadId: BOT_THREAD,
        mcpSession,
        backgroundCompaction: false,
        lateBackgroundCompaction: false,
        mcpToolRefresh: false,
      });
      assert.deepInclude(codex.config.mcp_servers, {
        executor: {
          url: `${config.endpoint}/up/executor`,
          http_headers: { Authorization: config.authorizationHeader },
          default_tools_approval_mode: "prompt",
          disabled_tools: ["execute"],
          tools: { search: { approval_mode: "approve" }, call: { approval_mode: "prompt" } },
        },
      });
      const unlisted = yield* route(agentTools([{ ...executor, toolModes: {} }], []));
      assert.notStrictEqual(unlisted.fingerprint, routed.fingerprint);
      assert.deepStrictEqual(unlisted.servers[0]?.toolModes, {});
      const direct = yield* route(
        agentTools([{ ...executor, name: "other", toolModes: { call: "off" } }], []),
      );
      assert.notInclude(direct.fingerprint, "private");
      assert.deepStrictEqual(direct.servers[0]?.toolModes, { call: "off" });
    }).pipe(
      Effect.provide(
        McpGateway.layer.pipe(
          Layer.provide(
            Layer.mock(McpClientOAuth.McpClientOAuth)({
              holdsToken: (server) => Effect.succeed(server.name === "executor"),
            }),
          ),
        ),
      ),
    ),
  );

  it("Claude: only granted servers, with allow, ask and deny rules", () => {
    const overrides = ClaudeAdapter.claudeMcpQueryOverrides({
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
    const overrides = ClaudeAdapter.claudeMcpQueryOverrides({
      mcpSession: session([stdio("github")]),
      readOnlySandbox: false,
    });
    assert.isUndefined(overrides.sdkSettings);
  });

  it("Codex: only granted servers; off tools disabled, allowed approved, the rest prompt", () => {
    const { config } = CodexAdapter.codexThreadRuntimeParams({
      threadId: BOT_THREAD,
      mcpSession: session(restricted),
      backgroundCompaction: false,
      lateBackgroundCompaction: false,
      mcpToolRefresh: false,
    });
    assert.isUndefined(config["mcp_servers.github"]);
    assert.deepStrictEqual(config["mcp_servers.notes"], {
      command: "node",
      args: ["notes.mjs"],
      env: { T3CODE_MCP_SERVER: "1", T3CODE_THREAD_ID: BOT_THREAD },
      default_tools_approval_mode: "prompt",
      disabled_tools: ["clear_notes"],
      tools: {
        list_notes: { approval_mode: "approve" },
        add_note: { approval_mode: "prompt" },
      },
    });
  });

  it("keeps account and workspace servers out of a bot without suppressing granted servers", () => {
    const mcpServerNames = {
      stdio: ["personal", "granted"],
      all: ["personal", "workspace", "granted", "t3-code", "t3-code-direct"],
      configured: [
        "personal",
        "workspace",
        "private.dotted",
        "granted",
        "t3-code",
        "t3-code-direct",
      ],
      defaultCompactLimit: false,
    };
    const mcpSession = session([stdio("granted")]);
    const params = {
      threadId: BOT_THREAD,
      mcpServerNames,
      mcpSession,
      backgroundCompaction: false,
      lateBackgroundCompaction: false,
      mcpToolRefresh: false,
    };
    const { config } = CodexAdapter.codexThreadRuntimeParams({
      ...params,
      mcpSession: { ...mcpSession, botScoped: true },
    });
    assert.strictEqual(config["features.apps"], false);
    assert.deepInclude(config.mcp_servers, {
      personal: { enabled: false },
      workspace: { enabled: false },
      "private.dotted": { enabled: false },
      granted: {
        command: "node",
        args: ["granted.mjs"],
        env: { T3CODE_MCP_SERVER: "1", T3CODE_THREAD_ID: BOT_THREAD },
      },
    });
    assert.containsAllKeys(config.mcp_servers, ["t3-code", "t3-code-direct"]);
    assert.deepStrictEqual(
      Object.keys(config).filter((key) => key.startsWith("mcp_servers.")),
      [],
    );
    const chat = CodexAdapter.codexThreadRuntimeParams(params);
    assert.isUndefined(chat.config["features.apps"]);
    assert.isUndefined(chat.config.mcp_servers);
    assert.strictEqual(chat.config["mcp_servers.personal.env.T3CODE_THREAD_ID"], BOT_THREAD);
  });

  it("Codex: a server without tool rules is passed as before", () => {
    const { config } = CodexAdapter.codexThreadRuntimeParams({
      threadId: ThreadId.make("thread-1"),
      mcpSession: session([stdio("github")]),
      backgroundCompaction: false,
      lateBackgroundCompaction: false,
      mcpToolRefresh: false,
    });
    assert.deepStrictEqual(config["mcp_servers.github"], {
      command: "node",
      args: ["github.mjs"],
      env: { T3CODE_MCP_SERVER: "1", T3CODE_THREAD_ID: "thread-1" },
    });
  });
});

describe("MatterBotConnections", () => {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "matter-bot-connections-"));
  afterAll(() => NodeFS.rmSync(dir, { recursive: true, force: true }));
  const withBot = (enabled: boolean) =>
    Connections.layerWithStore.pipe(
      Layer.provideMerge(
        Layer.mock(MatterBotStore)({
          get: (id) =>
            Effect.succeed({
              id,
              enabled,
              projectId: id === BOT ? ProjectId.make("project-bot") : null,
            } as MatterBot),
        }),
      ),
    );
  const database = () =>
    withBot(true).pipe(
      Layer.provide(NodeSqliteClient.layer({ filename: NodePath.join(dir, "state.sqlite") })),
      Layer.fresh,
    );
  const userTools = agentTools([stdio("github"), stdio("notes")], ["skill-off"]);
  const memory = withBot(true).pipe(
    Layer.provideMerge(NodeSqliteClient.layer({ filename: ":memory:" })),
  );

  it.effect(
    "uses private host credentials and completes only the pending bot’s Google redirect",
    () =>
      Effect.gen(function* () {
        const store = yield* ServerSecretStore;
        const fs = yield* FileSystem.FileSystem;
        const file = (yield* Path.Path).join(store.directory!, "matter-google-oauth.json");
        yield* fs.writeFileString(
          file,
          JSON.stringify({ clientId: "client", clientSecret: "test-secret" }),
        );
        yield* fs.chmod(file, 0o644);
        assert.isFalse((yield* makeGoogle).configured);
        yield* fs.chmod(file, 0o600);
        const google = yield* makeGoogle;
        const grant = { service: "calendar", access: "read" } as const;
        const local = yield* google.start("scout", grant, "http://localhost:3773");
        assert.equal(
          new URL(local).searchParams.get("redirect_uri"),
          "http://127.0.0.1:3773/api/mattr/bots/google/oauth/callback",
        );
        const redirectUri = "https://redirect.example/custom";
        yield* fs.writeFileString(
          file,
          JSON.stringify({ clientId: "client", clientSecret: "test-secret", redirectUri }),
        );
        const custom = yield* (yield* makeGoogle).start("scout", grant, "http://localhost:3773");
        assert.equal(new URL(custom).searchParams.get("redirect_uri"), redirectUri);
        yield* fs.writeFileString(
          file,
          JSON.stringify({
            web: {
              client_id: "downloaded",
              client_secret: "test-secret",
              redirect_uris: [redirectUri],
            },
          }),
        );
        const downloaded = new URL(yield* (yield* makeGoogle).start("scout", grant));
        assert.equal(downloaded.searchParams.get("client_id"), "downloaded");
        assert.equal(downloaded.searchParams.get("redirect_uri"), redirectUri);
        const connections = yield* Connections.MatterBotConnections;
        const addons = yield* Addons.make;
        yield* addons.setEnabled({ id: "matter-bots", enabled: true });
        const { handler, dispose } = HttpRouter.toWebHandler(
          routes.pipe(
            Layer.provideMerge([
              Layer.succeed(ServerSecretStore, store),
              Layer.succeed(GoogleConnector, google),
              Layer.succeed(Connections.MatterBotConnections, connections),
              Layer.succeed(MatterBotStore, yield* MatterBotStore),
              Layer.mock(MatterBotCardService)({ settleConnect: () => Effect.void }),
              Layer.succeed(Addons.AddonConfigService, addons),
              ServerSettings.layerTest(),
              McpClientOAuth.layer.pipe(
                Layer.provide([
                  Layer.succeed(ServerSecretStore, store),
                  NodeCrypto.layer,
                  FetchHttpClient.layer,
                ]),
              ),
              Layer.mock(ProviderSessionManagerV2)({ isLive: () => Effect.succeed(false) }),
            ]),
            Layer.provideMerge(
              Layer.mock(EnvironmentAuth)({
                authenticateHttpRequest: () =>
                  Effect.succeed({
                    sessionId: AuthSessionId.make("test"),
                    subject: "test",
                    method: "bearer-access-token" as const,
                    scopes: ["orchestration:operate", "settings:write"],
                  }),
              }),
            ),
          ),
          { disableLogger: true },
        );
        yield* Effect.addFinalizer(() => Effect.promise(dispose));
        const start = yield* Effect.promise(() =>
          handler(
            new Request(
              "http://host.example/api/mattr/native-bots/scout/connections/google/start",
              {
                method: "POST",
                headers: {
                  host: "host.example",
                  "x-forwarded-proto": "https",
                  "content-type": "application/json",
                },
                body: JSON.stringify({ service: "gmail", access: "read" }),
              },
            ),
          ),
        );
        assert.equal(start.status, 200);
        const { url } = yield* Effect.promise(() => start.json() as Promise<{ url: string }>);
        const auth = new URL(url);
        assert.equal(auth.searchParams.get("client_id"), "client");
        assert.notInclude(url, "test-secret");
        const redirect = auth.searchParams.get("redirect_uri");
        assert.equal(redirect, "https://host.example/api/mattr/bots/google/oauth/callback");
        const callback = (state: string) =>
          Effect.promise(() =>
            handler(new Request(redirect + "?state=" + state + "&code=private-code")),
          );
        using requests = vi
          .spyOn(globalThis, "fetch")
          .mockResolvedValueOnce(
            Response.json({ access_token: "token", refresh_token: "refresh", expires_in: 3600 }),
          )
          .mockResolvedValueOnce(
            Response.json({ email_verified: true, email: "ada@example.org", sub: "1" }),
          );
        assert.equal((yield* callback("unknown")).status, 400);
        const state = auth.searchParams.get("state")!;
        const result = yield* callback(state);
        assert.equal(result.status, 200);
        const html = yield* Effect.promise(() => result.text());
        assert.include(html, "Connected to Matter");
        const postMessage = vi.fn();
        const close = vi.fn();
        const script = html.split("<script>")[1]!.split("</script>")[0]!;
        NodeVM.runInNewContext(script, {
          URL,
          location: new URL("http://127.0.0.1:3773/api/mattr/bots/google/oauth/callback"),
          history: { replaceState: vi.fn() },
          window: { opener: { postMessage }, close },
        });
        assert.isTrue(
          postMessage.mock.calls.some(
            ([data, origin]) =>
              data === "matter-google-connected" && origin === "http://localhost:3773",
          ),
        );
        assert.equal(close.mock.calls.length, 1);
        assert.notInclude(html, "private-code");
        assert.notInclude(html, state);
        const body = requests.mock.calls[0]?.[1]?.body;
        assert.instanceOf(body, URLSearchParams);
        assert.equal(body.get("redirect_uri"), redirect);
        assert.equal(
          (yield* connections.list("scout"))[0]?.server,
          "Google/gmail/ada@example.org/1",
        );
        assert.equal((yield* callback(state)).status, 400);
        assert.equal(requests.mock.calls.length, 2);
      }).pipe(
        Effect.provide(
          Layer.merge(memory, secretsLayer).pipe(
            Layer.provideMerge(ServerConfig.layerTest(".", { prefix: "google-test-" })),
            Layer.provideMerge(NodeCrypto.layer),
            Layer.provideMerge(NodeServices.layer),
          ),
        ),
        Effect.provideService(HostProcess.Environment, {}),
      ),
  );

  it.effect("grants only catalog endpoints to the requesting bot after discovery and OAuth", () =>
    Effect.gen(function* () {
      const store = yield* ServerSecretStore;
      const connections = yield* Connections.MatterBotConnections;
      const addons = yield* Addons.make;
      yield* addons.setEnabled({ id: "matter-bots", enabled: true });
      const settled: string[] = [];
      let manage = false;
      const oauth = yield* McpClientOAuth.McpClientOAuth;
      const { handler, dispose } = HttpRouter.toWebHandler(
        routes.pipe(
          Layer.provideMerge([
            Layer.succeed(ServerSecretStore, store),
            Layer.mock(GoogleConnector)({ configured: false, owner: () => undefined }),
            Layer.succeed(Connections.MatterBotConnections, connections),
            Layer.succeed(MatterBotStore, yield* MatterBotStore),
            Layer.mock(MatterBotCardService)({
              settleConnect: (_bot, server) =>
                Effect.sync(() => {
                  settled.push(server);
                }),
            }),
            Layer.succeed(Addons.AddonConfigService, addons),
            Layer.succeed(
              ServerSettings.ServerSettingsService,
              yield* ServerSettings.ServerSettingsService,
            ),
            Layer.succeed(McpClientOAuth.McpClientOAuth, oauth),
            Layer.mock(ProviderSessionManagerV2)({ isLive: () => Effect.succeed(false) }),
            Layer.mock(EnvironmentAuth)({
              authenticateHttpRequest: () =>
                Effect.succeed({
                  sessionId: AuthSessionId.make("test"),
                  subject: "test",
                  method: "bearer-access-token" as const,
                  scopes: [
                    "orchestration:operate",
                    "settings:write",
                    ...(manage ? ["providers:manage" as const] : []),
                  ],
                }),
            }),
          ]),
        ),
        { disableLogger: true },
      );
      yield* Effect.addFinalizer(() => Effect.promise(dispose));
      const request = (body: unknown, botId = BOT, path = "preset/install", method = "POST") =>
        Effect.promise(() =>
          handler(
            new Request(
              "http://host.example/api/mattr/native-bots/" + botId + "/connections/" + path,
              {
                method,
                headers: { "content-type": "application/json" },
                body: JSON.stringify(body),
              },
            ),
          ),
        );
      using fetch = vi
        .spyOn(globalThis, "fetch")
        .mockRejectedValue(new Error("Unexpected endpoint"));
      const listTools = () =>
        fetch
          .mockResolvedValueOnce(Response.json({ id: 1, result: {} }))
          .mockResolvedValueOnce(new Response(null, { status: 202 }))
          .mockResolvedValueOnce(
            Response.json({
              id: 2,
              result: {
                tools: [{ name: "read", annotations: { readOnlyHint: true } }, { name: "write" }],
              },
            }),
          );
      const open = { presetId: "context7" };
      assert.equal((yield* request(open)).status, 403);
      manage = true;
      assert.equal((yield* request({ ...open, url: "https://localhost/" })).status, 400);
      assert.equal((yield* request({ presetId: "https://localhost/" })).status, 400);
      assert.equal((yield* request({ ...open, token: "secret" })).status, 400);
      const keyless = yield* request({ presetId: "gmail" });
      assert.include(yield* Effect.promise(() => keyless.text()), "your own Google key");
      assert.equal(fetch.mock.calls.length, 0);
      listTools();
      assert.equal((yield* request(open)).status, 201);
      assert.deepEqual(settled, ["context7"]);
      for (const [url, init] of fetch.mock.calls) {
        assert.equal(url, "https://mcp.context7.com/mcp");
        assert.equal(init?.redirect, "error");
        assert.isFalse(new Headers(init?.headers).has("authorization"));
      }
      const [grant] = yield* connections.list(BOT);
      assert.deepEqual(
        grant?.tools.map((t) => t.mode),
        ["allow", "ask"],
      );
      assert.equal(grant?.server, "MCP/context7");
      const linear = { presetId: "linear" };
      fetch
        .mockResolvedValueOnce(
          Response.json({
            resource: "https://mcp.linear.app/mcp",
            authorization_servers: ["https://mcp.linear.app"],
          }),
        )
        .mockResolvedValueOnce(
          Response.json({
            issuer: "https://mcp.linear.app",
            authorization_endpoint: "https://mcp.linear.app/authorize",
            token_endpoint: "https://mcp.linear.app/token",
            registration_endpoint: "https://mcp.linear.app/register",
          }),
        )
        .mockResolvedValueOnce(Response.json({ client_id: "dynamic" }));
      const start = yield* request(linear);
      const result = yield* Effect.promise(
        () => start.json() as Promise<{ authorizationUrl: string }>,
      );
      assert.match(result.authorizationUrl, /^https:\/\/mcp\.linear\.app\//);
      assert.deepEqual(settled, ["context7"]);
      const url = new URL(result.authorizationUrl);
      const redirect = url.searchParams.get("redirect_uri");
      const callbackUrl = redirect + "?code=test&state=" + url.searchParams.get("state");
      yield* request({ ...linear, callbackUrl }, "other");
      assert.deepEqual(yield* connections.list("other"), []);
      assert.equal(fetch.mock.calls.length, 6);
      fetch.mockResolvedValueOnce(Response.json({ access_token: "test-token", expires_in: 3600 }));
      listTools();
      const finish = yield* request({ ...linear, callbackUrl });
      assert.equal(finish.status, 201);
      assert.notInclude(yield* Effect.promise(() => finish.text()), "test-token");
      assert.deepEqual(settled, ["context7", "linear"]);
      assert.equal(
        new Headers(fetch.mock.calls.at(-1)?.[1]?.headers).get("authorization"),
        "Bearer test-token",
      );
      const target = {
        name: "bot/" + BOT + "/linear",
        transport: { type: "http", url: "https://mcp.linear.app/mcp", headers: [] },
      } as const;
      assert.isTrue(yield* oauth.holdsToken(target));
      assert.equal((yield* request({}, BOT, "MCP%2Flinear", "DELETE")).status, 200);
      assert.isFalse(yield* oauth.holdsToken(target));
      fetch.mockResolvedValueOnce(
        Response.json({
          resource: "https://mcp.notion.com/mcp",
          authorization_servers: ["https://127.0.0.1"],
        }),
      );
      const count = fetch.mock.calls.length;
      yield* request({ presetId: "notion" });
      assert.equal(fetch.mock.calls.length, count + 1);
      listTools();
      const github = yield* request({ presetId: "github", token: "private-token" });
      assert.equal(github.status, 201);
      assert.notInclude(yield* Effect.promise(() => github.text()), "private-token");
      assert.equal(
        new Headers(fetch.mock.calls.at(-1)?.[1]?.headers).get("authorization"),
        "Bearer private-token",
      );
      listTools();
      assert.equal((yield* request({}, BOT, "MCP%2Fgithub/refresh")).status, 200);
      assert.equal(
        new Headers(fetch.mock.calls.at(-1)?.[1]?.headers).get("authorization"),
        "Bearer private-token",
      );
      assert.equal((yield* request({}, BOT, "MCP%2Fgithub", "DELETE")).status, 200);
    }).pipe(
      Effect.provide(
        Layer.mergeAll(
          memory,
          ServerSettings.layerTest(),
          McpClientOAuth.layer.pipe(Layer.provideMerge(secretsLayer)),
        ).pipe(
          Layer.provideMerge(ServerConfig.layerTest(".", { prefix: "preset-test-" })),
          Layer.provideMerge(NodeCrypto.layer),
          Layer.provideMerge(FetchHttpClient.layer),
          Layer.provideMerge(NodeServices.layer),
        ),
      ),
      Effect.provideService(HostProcess.Environment, {}),
    ),
  );
  it.effect("keeps Main's pending grant when a worker opens with the server switched off", () =>
    Effect.gen(function* () {
      const connections = yield* Connections.MatterBotConnections;
      const stamps = connections.sessionRules;
      const main = ProviderSessionId.make("main");
      const topic = ProviderSessionId.make("topic");
      const worker = ProviderSessionId.make("worker");
      const topicThread = matterBotTopicThreadId("bf37ff05-86a0-4141-86b6-1858e516fe22");
      const workerThread = ThreadId.make("worker-thread");
      const older = makeOlderRulesSessions(stamps, {
        isLive: () => Effect.succeed(true),
        closeIfIdle: () => Effect.succeed(false),
      });
      const open = Effect.fnUntraced(function* (
        threadId: ThreadId,
        id: ProviderSessionId,
        driver: string,
        tools = userTools,
      ) {
        const result = yield* connections.restrict({
          threadId,
          rootThreadId: BOT_THREAD,
          driver,
          tools,
        });
        stamps.opened(threadId, id, true);
        return result.servers.map((server) => server.name);
      });
      assert.deepStrictEqual(yield* open(BOT_THREAD, main, "codex"), []);
      yield* connections.save(BOT, notes);
      assert.isTrue(yield* older.changed(BOT, "notes", notes));
      assert.deepStrictEqual(
        yield* open(workerThread, worker, "claudeAgent", agentTools([stdio("github")], [])),
        [],
      );
      assert.deepStrictEqual(stamps.older(BOT), [{ id: main, botId: BOT, servers: ["notes"] }]);
      assert.deepStrictEqual(yield* older.pendingServers(BOT), ["notes"]);
      assert.deepStrictEqual(yield* open(topicThread, topic, "claudeAgent"), []);
      assert.isFalse(stamps.isOlder(worker));
      assert.deepStrictEqual(yield* open(BOT_THREAD, main, "acpRegistry"), []);
      assert.isFalse(yield* older.pending(BOT));

      yield* connections.remove(BOT, "notes");
      assert.isTrue(yield* older.changed(BOT, "notes", null));
      assert.deepStrictEqual(
        stamps
          .older(BOT)
          .map((s) => s.id)
          .sort(),
        [topic, main].sort(),
      );
      yield* connections.save(BOT, notes);
      assert.isFalse(yield* older.changed(BOT, "notes", notes));
      assert.deepStrictEqual(yield* open(workerThread, worker, "codex"), []);
      assert.isFalse(yield* older.pending(BOT));
    }).pipe(Effect.provide(memory)),
  );

  it.effect("keeps saved connections out of a paused bot’s sessions", () =>
    Effect.gen(function* () {
      const connections = yield* Connections.MatterBotConnections;
      yield* connections.save(BOT, notes);
      const result = yield* connections.restrict({
        threadId: BOT_THREAD,
        rootThreadId: BOT_THREAD,
        driver: "codex",
        tools: userTools,
      });
      assert.deepStrictEqual(result.servers, []);
      assert.deepStrictEqual(yield* connections.list(BOT), [notes]);
    }).pipe(
      Effect.provide(
        withBot(false).pipe(Layer.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
      ),
    ),
  );

  it.effect("withholds servers if stored Off rules cannot be decoded", () =>
    Effect.gen(function* () {
      const connections = yield* Connections.MatterBotConnections;
      const sql = yield* SqlClient.SqlClient;
      yield* connections.save(BOT, notes);
      yield* sql`UPDATE matter_bot_connections SET tools_json='[' WHERE bot_id=${BOT}`;
      const result = yield* connections.restrict({
        threadId: BOT_THREAD,
        rootThreadId: BOT_THREAD,
        driver: "acpRegistry",
        tools: userTools,
      });
      assert.deepStrictEqual(result.servers, []);
      assert.deepStrictEqual(result.disabledSkills, ["skill-off"]);
    }).pipe(Effect.provide(memory)),
  );

  const bot = { id: BOT, projectId: ProjectId.make("project-bot") };
  const hostWith = (managedPolicy?: ManagedPolicySummary) =>
    Layer.mergeAll(
      memory,
      ServerSettings.layerTest(
        {
          mcpServers: {
            executor: {
              enabled: true,
              transport: { type: "http", url: "https://other.invalid/mcp", headers: [] },
            },
          },
          projectSettingsOverrides: {
            [bot.projectId]: {
              mcpServers: {
                executor: {
                  enabled: true,
                  transport: {
                    type: "http",
                    url: "https://executor.invalid/${MCP_PATH}",
                    headers: [
                      { name: "aUtHoRiZaTiOn", value: "configured", sensitive: true },
                      { name: "X-Team", value: "team", sensitive: false },
                    ],
                  },
                },
              },
            },
          },
        },
        managedPolicy,
      ),
      Layer.succeed(HostProcess.Environment, { MCP_PATH: "mcp" }),
      Layer.mock(McpClientOAuth.McpClientOAuth)({
        holdsToken: (server) =>
          Effect.succeed(
            server.name === "executor" &&
              server.transport.type === "http" &&
              server.transport.url === "https://executor.invalid/mcp",
          ),
        accessToken: (_server, refused) => Effect.succeed(refused === "first" ? "second" : "first"),
      }),
    );
  const host = hostWith();

  it.effect("lists the same host grants on each model, without exposing a direct upstream", () =>
    Effect.gen(function* () {
      const connections = yield* Connections.MatterBotConnections;
      const discover = yield* makeRegistry;
      yield* connections.save(BOT, { ...notes, server: "executor" });
      yield* connections.save(BOT, {
        ...notes,
        server: "Google/gmail/work",
        tools: googleTools({ service: "gmail", access: "read" }),
      });
      const names: string[][] = [];
      for (const driver of ["codex", "claudeAgent", "antigravity", "pi", "muse", "opencode"]) {
        const sessionTools = yield* connections.restrict({
          threadId: BOT_THREAD,
          rootThreadId: BOT_THREAD,
          driver,
          tools: userTools,
        });
        assert.deepEqual(sessionTools.servers, []);
        const registry = yield* discover({
          ...bot,
          providerInstanceId: ProviderInstanceId.make(driver),
        } as MatterBot);
        names.push(registry.tools.map((t) => t.name));
      }
      assert.equal(names[0]?.length, 4);
      assert.equal(new Set(names.map((row) => JSON.stringify(row))).size, 1);
      yield* connections.remove(BOT, "executor");
      assert.equal((yield* discover(bot as MatterBot)).tools.length, 2);
    }).pipe(
      Effect.provide(
        Layer.mergeAll(
          host,
          Layer.mock(ServerSecretStore)({}),
          Layer.mock(GoogleConnector)({ configured: true, owner: () => undefined }),
        ),
      ),
    ),
  );
  it.effect("checks tools only on request and never grants an unconnected server", () =>
    Effect.gen(function* () {
      const connections = yield* Connections.MatterBotConnections;
      using requests = vi
        .spyOn(globalThis, "fetch")
        .mockRejectedValue(new Error("Unexpected request"))
        .mockResolvedValueOnce(Response.json({ id: 1, result: {} }))
        .mockResolvedValueOnce(new Response(null, { status: 202 }))
        .mockResolvedValueOnce(
          Response.json({
            id: 2,
            result: {
              tools: [
                {
                  name: "calendar_list_events",
                  description: "ignored",
                  annotations: { readOnlyHint: true },
                },
                { name: "calendar_update_event" },
              ],
            },
          }),
        );
      assert.deepStrictEqual(yield* connections.list(BOT), []);
      assert.strictEqual(requests.mock.calls.length, 0);
      const preview = yield* connections.preview(bot, "executor");
      assert.deepStrictEqual(preview, {
        botId: BOT,
        server: "executor",
        total: 2,
        listErrorKind: null,
        tools: [
          { name: "calendar_list_events", readOnly: true },
          { name: "calendar_update_event", readOnly: false },
        ],
      });
      assert.deepStrictEqual(
        requests.mock.calls.map(([url, init]) => {
          assert.strictEqual(url, "https://executor.invalid/mcp");
          return JSON.parse(String(init?.body)).method;
        }),
        ["initialize", "notifications/initialized", "tools/list"],
      );
      assert.deepStrictEqual(yield* connections.list(BOT), []);
      requests
        .mockResolvedValueOnce(new Response(null, { status: 401 }))
        .mockResolvedValueOnce(new Response(null, { status: 401 }));
      const failure = yield* connections.preview(bot, "executor");
      assert.strictEqual(failure.listErrorKind, "sign_in");
      assert.deepStrictEqual(failure.tools, []);
      assert.deepStrictEqual(yield* connections.list(BOT), []);
      yield* connections.save(BOT, { ...notes, server: "executor" });
      assert.strictEqual(
        (yield* Effect.flip(connections.preview(bot, "executor"))).reason,
        "conflict",
      );
      assert.strictEqual(
        (yield* Effect.flip(connections.preview({ ...bot, projectId: null }, "executor"))).reason,
        "conflict",
      );
      assert.strictEqual(requests.mock.calls.length, 5);
      assert.deepStrictEqual((yield* connections.list(BOT))[0]?.tools, notes.tools);
    }).pipe(Effect.provide(host)),
  );

  it.effect(
    "lists Executor with the project's host sign-in, preserving rules through a failed refresh",
    () =>
      Effect.gen(function* () {
        const connections = yield* Connections.MatterBotConnections;
        using requests = vi
          .spyOn(globalThis, "fetch")
          .mockRejectedValue(new Error("Unexpected request"))
          .mockResolvedValueOnce(new Response(null, { status: 401 }))
          .mockResolvedValueOnce(Response.json({ id: 1, result: {} }))
          .mockResolvedValueOnce(new Response(null, { status: 202 }))
          .mockResolvedValueOnce(
            Response.json({
              id: 2,
              result: {
                tools: [
                  { name: "search", annotations: { readOnlyHint: true } },
                  { name: "execute" },
                  { name: "call" },
                ],
              },
            }),
          );
        const { connection } = yield* connections.discover(bot, "executor", "add");
        assert.deepStrictEqual(
          connection.tools.map((tool) => [tool.name, tool.mode]),
          [
            ["search", "allow"],
            ["execute", "ask"],
            ["call", "ask"],
          ],
        );
        assert.deepStrictEqual(
          requests.mock.calls.map(([url, init]) => {
            assert.strictEqual(url, "https://executor.invalid/mcp");
            assert.strictEqual(init?.redirect, "error");
            const headers = new Headers(init?.headers);
            assert.strictEqual(headers.get("x-team"), "team");
            return headers.get("authorization");
          }),
          ["Bearer first", "Bearer second", "Bearer second", "Bearer second"],
        );
        const blocked = connection.tools.map((tool) =>
          tool.name === "execute" ? { ...tool, mode: "off" as const } : tool,
        );
        yield* connections.save(BOT, { ...connection, tools: blocked });
        requests
          .mockResolvedValueOnce(new Response(null, { status: 401 }))
          .mockResolvedValueOnce(new Response(null, { status: 401 }));
        const stale = yield* connections.discover(bot, "executor", "refresh");
        assert.strictEqual(stale.connection.listErrorKind, "sign_in");
        assert.deepStrictEqual(stale.connection.tools, blocked);
        assert.strictEqual(requests.mock.calls.length, 6);
        const stored = yield* connections.list(BOT);
        assert.notInclude(JSON.stringify(stored), "Bearer");
        assert.deepStrictEqual(stored, [stale.connection]);
        requests
          .mockResolvedValueOnce(Response.json({ id: 1, result: {} }))
          .mockResolvedValueOnce(new Response(null, { status: 202 }))
          .mockResolvedValueOnce(
            Response.json({ id: 2, result: { tools: [{ name: "execute" }] } }),
          );
        const refreshed = yield* connections.discover(bot, "executor", "refresh");
        assert.isNull(refreshed.connection.listError);
        assert.isUndefined(refreshed.connection.listErrorKind);
        assert.deepStrictEqual(refreshed.connection.tools, [
          { name: "execute", readOnly: false, mode: "off" },
        ]);
      }).pipe(Effect.provide(host)),
  );

  it.effect(
    "does not use the host sign-in when a policy turns the gateway off or for another endpoint",
    () =>
      Effect.gen(function* () {
        const connections = yield* Connections.MatterBotConnections;
        using requests = vi
          .spyOn(globalThis, "fetch")
          .mockRejectedValue(new Error("Unexpected request"))
          .mockResolvedValueOnce(new Response(null, { status: 401 }))
          .mockResolvedValueOnce(new Response(null, { status: 401 }));
        const other = yield* connections.discover(
          { id: "other", projectId: null },
          "executor",
          "add",
        );
        assert.strictEqual(other.connection.listErrorKind, "sign_in");
        const direct = yield* Effect.gen(function* () {
          const restricted = yield* Connections.MatterBotConnections;
          return yield* restricted.discover(bot, "executor", "add");
        }).pipe(
          Effect.provide(
            hostWith({
              organization: "Example",
              lockedSettings: [],
              limits: { mcpGateway: false },
            }),
          ),
        );
        assert.strictEqual(direct.connection.listErrorKind, "sign_in");
        assert.deepStrictEqual(
          requests.mock.calls.map(([, init]) => new Headers(init?.headers).get("authorization")),
          [null, "configured"],
        );
      }).pipe(Effect.provide(host)),
  );

  it.effect("a refresh that finishes after removal cannot grant the server again", () =>
    Effect.gen(function* () {
      const connections = yield* Connections.MatterBotConnections;
      yield* connections.save(BOT, { ...notes, server: "executor" });
      const started = Promise.withResolvers<void>();
      const answer = Promise.withResolvers<Response>();
      using _requests = vi.spyOn(globalThis, "fetch").mockImplementation(() => {
        started.resolve();
        return answer.promise;
      });
      const pending = yield* connections
        .discover(bot, "executor", "refresh")
        .pipe(Effect.flip, Effect.forkChild);
      yield* Effect.promise(() => started.promise);
      yield* connections.remove(BOT, "executor");
      answer.resolve(new Response(null, { status: 403 }));
      assert.strictEqual((yield* Fiber.join(pending)).reason, "conflict");
      assert.deepStrictEqual(yield* connections.list(BOT), []);
    }).pipe(Effect.provide(host)),
  );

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
            [],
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

  it("retains each bot's pending grants when a second bot joins a shared Codex session", () => {
    const stamps = makeBotSessionStamps();
    stamps.reading(BOT, BOT_THREAD, [], ["executor"]);
    stamps.opened(BOT_THREAD, first, true);
    stamps.reading("other", helper, [], ["executor"]);
    stamps.opened(helper, first, false);
    stamps.changed(BOT, "executor", { ...notes, server: "executor" });
    assert.deepStrictEqual(stamps.older(), [{ id: first, botId: BOT, servers: ["executor"] }]);
    stamps.changed("other", "executor", { ...notes, server: "executor" });
    stamps.changed(BOT, "executor", null);
    assert.isTrue(stamps.isOlder(first));
    assert.deepStrictEqual(stamps.older(BOT), []);
  });
  const withMode = (
    connection: MatterBotConnection,
    tool: string,
    mode: "allow" | "ask" | "off",
  ) => ({
    ...connection,
    tools: connection.tools.map((entry) => (entry.name === tool ? { ...entry, mode } : entry)),
  });
  /** Notes with nothing Off, so a whole-server driver gets it. */
  const open = withMode(notes, "clear_notes", "ask");
  const linear: MatterBotConnection = {
    server: "linear",
    tools: [{ name: "list_issues", readOnly: true, mode: "allow" }],
    listError: null,
    updatedAt: "2026-12-06T00:00:00.000Z",
  };
  /** Sessions by id: working ones stay open when asked to close. */
  const fake = (state: Map<ProviderSessionId, "working" | "idle">) => {
    const stamps = makeBotSessionStamps();
    // The bot's saved connections, which the next session reads.
    const saved = new Map<string, MatterBotConnection>([
      [open.server, open],
      [linear.server, linear],
    ]);
    /** A thread of the bot opens a session with the rules as they are now. */
    const start = (threadId: ThreadId, id: ProviderSessionId, perTool = true, fresh = true) => {
      stamps.reading(BOT, threadId, [...saved.values()], ["notes", "linear"], perTool);
      stamps.opened(threadId, id, fresh);
    };
    const older = makeOlderRulesSessions(stamps, {
      isLive: (id) => Effect.succeed(state.has(id)),
      closeIfIdle: (_botId, id) =>
        Effect.sync(() => (state.get(id) === "idle" ? state.delete(id) : false)),
    });
    /** Saves a connection's rules; true while a session still works on older ones. */
    const change = (connection: MatterBotConnection) => {
      saved.set(connection.server, connection);
      return older.changed(BOT, connection.server, connection);
    };
    return { stamps, saved, start, older, change };
  };

  it("tells a rule change from a refresh that changed nothing", () => {
    assert.strictEqual(rulesKey(notes), rulesKey({ ...notes, tools: notes.tools.toReversed() }));
    assert.notStrictEqual(
      rulesKey(notes),
      rulesKey({ ...notes, tools: notes.tools.map((tool) => ({ ...tool, mode: "ask" })) }),
    );
    assert.notStrictEqual(rulesKey(notes), rulesKey(undefined));
  });

  it("a whole-server driver's access is the server or nothing, a per-tool driver's its rules", () => {
    assert.strictEqual(
      accessKey(open, false),
      accessKey(withMode(open, "add_note", "allow"), false),
    );
    assert.notStrictEqual(accessKey(open, false), accessKey(notes, false));
    assert.strictEqual(accessKey(notes, false), accessKey(null, false));
    assert.notStrictEqual(
      accessKey(open, true),
      accessKey(withMode(open, "add_note", "allow"), true),
    );
    assert.notStrictEqual(accessKey(notes, true), accessKey(null, true));
  });

  it.effect("closes idle sessions at once and reports nothing left on older rules", () =>
    Effect.gen(function* () {
      const state = new Map([[first, "idle" as const]]);
      const { start, older, change } = fake(state);
      start(BOT_THREAD, first);
      assert.isFalse(yield* change(notes));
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
      const { start, older, change } = fake(state);
      start(BOT_THREAD, first);
      // A helper thread of the bot has a session of its own.
      start(helper, second);
      assert.isTrue(yield* change(notes));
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
      const { stamps, start, older, change } = fake(state);
      start(BOT_THREAD, first);
      assert.isFalse(stamps.isOlder(first));
      assert.isTrue(yield* change(notes));
      // The next turn's open sees this and closes the session before reusing it.
      assert.isTrue(stamps.isOlder(first));
      start(BOT_THREAD, first);
      assert.isFalse(stamps.isOlder(first));
      assert.isFalse(yield* older.pending(BOT));
    }),
  );

  it.effect("a rule set back while the session works leaves nothing pending", () =>
    Effect.gen(function* () {
      const state = new Map<ProviderSessionId, "working" | "idle">([
        [first, "working"],
        [second, "working"],
      ]);
      const { stamps, start, older, change } = fake(state);
      start(BOT_THREAD, first, false);
      start(helper, second, true);
      // Off leaves notes out of the whole-server session's next one.
      assert.isTrue(yield* change(notes));
      assert.deepStrictEqual(yield* older.pendingServers(BOT), ["notes"]);
      // The original rule again: both sessions already run exactly that.
      assert.isFalse(yield* change(open));
      assert.isFalse(stamps.isOlder(first));
      assert.isFalse(stamps.isOlder(second));
      assert.isFalse(yield* older.pending(BOT));
      assert.deepStrictEqual(yield* older.pendingServers(BOT), []);
      // Still open: nothing closed them, and the next turn reuses them.
      assert.deepStrictEqual([...state.keys()], [first, second]);
      // Removing the connection and granting it again with the same rules is the same access too.
      assert.isTrue(yield* older.changed(BOT, "notes", null));
      assert.deepStrictEqual(yield* older.pendingServers(BOT), ["notes"]);
      assert.isFalse(yield* change(open));
    }),
  );

  it("tracks a grant only for sessions where the server was enabled", () => {
    const stamps = makeBotSessionStamps();
    stamps.reading(BOT, BOT_THREAD, [], ["notes"], false);
    stamps.opened(BOT_THREAD, first, true);
    stamps.reading(BOT, helper, [], [], false);
    stamps.opened(helper, second, true);
    stamps.changed(BOT, "notes", null);
    assert.isFalse(stamps.isOlder(first));
    stamps.changed(BOT, "notes", open);
    assert.isTrue(stamps.isOlder(first));
    assert.isFalse(stamps.isOlder(second));
  });

  it("a session opened after a server was switched off is not older than its last change", () => {
    const stamps = makeBotSessionStamps();
    // A rule saved while notes was on, then notes switched off in Settings (no change is told).
    stamps.changed(BOT, "notes", open);
    stamps.reading(BOT, BOT_THREAD, [open], [], false);
    stamps.opened(BOT_THREAD, first, true);
    assert.isFalse(stamps.isOlder(first));
    assert.deepStrictEqual(stamps.older(BOT), []);
  });

  it("rules read before a change count as older, and a joining thread never renews a session", () => {
    const { stamps, saved } = fake(new Map());
    stamps.reading(BOT, BOT_THREAD, [...saved.values()], ["notes"]);
    saved.set("notes", notes);
    stamps.changed(BOT, "notes", notes);
    stamps.opened(BOT_THREAD, first, true);
    assert.isTrue(stamps.isOlder(first));
    // A helper joins the same live session with the new rules: the session is still older.
    stamps.reading(BOT, helper, [...saved.values()], ["notes", "linear"]);
    stamps.opened(helper, first, false);
    assert.isTrue(stamps.isOlder(first));
    // Only the joining thread could use linear. Revoking it still affects the shared session.
    stamps.changed(BOT, "linear", null);
    assert.deepStrictEqual(stamps.older(BOT), [
      { id: first, botId: BOT, servers: ["notes", "linear"] },
    ]);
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
      const { stamps, start, change } = fake(state);
      start(BOT_THREAD, first, false);
      // An Allow or Ask rule never reaches it.
      assert.isFalse(yield* change(withMode(open, "add_note", "allow")));
      assert.isFalse(stamps.isOlder(first));
      // A helper on a per-tool driver does get that rule.
      start(helper, second, true);
      assert.isTrue(yield* change(open));
      assert.isFalse(stamps.isOlder(first));
      assert.isTrue(stamps.isOlder(second));
      // An Off rule that leaves a server out reaches both.
      assert.isTrue(yield* change(notes));
      assert.isTrue(stamps.isOlder(first));
    }),
  );

  it.effect("names the servers whose change a working session has not seen", () =>
    Effect.gen(function* () {
      const state = new Map([[first, "working" as const]]);
      const { start, older, change } = fake(state);
      start(BOT_THREAD, first, false);
      // An Ask rule on linear never reaches a whole-server session; an Off rule on notes does.
      yield* change(withMode(linear, "list_issues", "ask"));
      assert.deepStrictEqual(yield* older.pendingServers(BOT), []);
      yield* change(notes);
      assert.deepStrictEqual(yield* older.pendingServers(BOT), ["notes"]);
      yield* change(withMode(linear, "list_issues", "off"));
      assert.deepStrictEqual(yield* older.pendingServers(BOT), ["linear", "notes"]);
      // Its next session starts from every change so far.
      state.delete(first);
      assert.deepStrictEqual(yield* older.pendingServers(BOT), []);
      start(BOT_THREAD, second, false);
      state.set(second, "working");
      assert.deepStrictEqual(yield* older.pendingServers(BOT), []);
    }),
  );

  it.effect("a kept session that ended on its own no longer counts", () =>
    Effect.gen(function* () {
      const state = new Map([[first, "working" as const]]);
      const { start, older, change } = fake(state);
      start(BOT_THREAD, first);
      assert.isTrue(yield* change(notes));
      state.delete(first);
      assert.isFalse(yield* older.pending(BOT));
      // A later change with no open session has nothing on older rules.
      assert.isFalse(yield* change(open));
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
        : message.method === "tools/call"
          ? { content: [], structuredContent: message.params, isError: false }
          : message.params.cursor === "next"
            ? { tools: [{ name: "list_notes" }, tools[1]] }
            : { tools: [tools[0]], nextCursor: "next" };
      console.log("a log line that is not JSON-RPC");
      process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: message.id, result }) + "\\n");
    });`;

  const transport = {
    type: "stdio",
    command: process.execPath,
    args: ["-e", server],
    env: [],
  } as const;

  it("keeps the first schema across stdio pages for the host catalog", async () => {
    const tools = await probeMcpTools(transport);
    assert.deepStrictEqual(tools, [
      { name: "list_notes", title: "List notes", readOnly: true, inputSchema: { type: "object" } },
      {
        name: "add_note",
        description: "Saves a note.",
        readOnly: false,
        inputSchema: { type: "object" },
      },
    ]);
    assert.deepStrictEqual(await listConnectorTools(transport), [
      {
        name: "list_notes",
        inputSchema: { type: "object" },
        annotations: { readOnlyHint: true, title: "List notes" },
      },
      { name: "add_note", inputSchema: { type: "object" } },
    ]);
  });

  it("passes the named tool and its arguments over stdio and returns the raw result", async () => {
    const args = { text: "one\ntwo" };
    assert.deepStrictEqual(await callConnectorTool(transport, "add_note", args), {
      content: [],
      structuredContent: { name: "add_note", arguments: args },
      isError: false,
    });
  });

  const failure = (probe: Promise<unknown>) =>
    probe.then(
      () => null,
      (error: unknown) => (isMcpProbeError(error) ? error : null),
    );

  const http = { type: "http", url: "https://connector.invalid/mcp", headers: [] } as const;
  const mockHttp = () =>
    vi
      .spyOn(globalThis, "fetch")
      .mockRejectedValue(new Error("Unexpected request"))
      .mockResolvedValueOnce(
        Response.json(
          { jsonrpc: "2.0", id: 1, result: {} },
          { headers: { "mcp-session-id": "test" } },
        ),
      )
      .mockResolvedValueOnce(new Response(null, { status: 202 }));

  it("rejects incomplete listings instead of replacing saved rules with a partial list", async () => {
    using _requests = mockHttp()
      .mockResolvedValueOnce(
        Response.json({ id: 2, result: { tools: [{ name: "search" }], nextCursor: "next" } }),
      )
      .mockResolvedValueOnce(Response.json({ id: 3, result: {} }));
    assert.strictEqual((await failure(probeMcpTools(http)))?.kind, "failed");
  });

  it("retains the same HTTP session through profile verification and the action", async () => {
    using requests = mockHttp()
      .mockResolvedValueOnce(Response.json({ id: 2, result: { tools: [] } }))
      .mockResolvedValueOnce(Response.json({ id: 3, result: { content: [] } }))
      .mockResolvedValueOnce(Response.json({ id: 4, result: { content: [] } }));
    await withConnectorSession(http, async (session) => {
      await session.listTools();
      await session.callTool("get_profile", {});
      await session.callTool("search_emails", { query: "in:inbox" });
    });
    assert.deepStrictEqual(
      requests.mock.calls.map(([, init]) => new Headers(init?.headers).get("mcp-session-id")),
      [null, "test", "test", "test", "test", "test"],
    );
  });

  it("keeps a sanitized tools/call error through the connector session", async () => {
    using _requests = mockHttp().mockResolvedValueOnce(
      Response.json({
        jsonrpc: "2.0",
        id: 2,
        error: {
          code: -32000,
          message: "Executor timed out. Authorization: Bearer private\nstack trace",
        },
      }),
    );
    const problem = await failure(
      withConnectorSession(http, (session) => session.callTool("execute", {})),
    );
    assert.equal(problem?.message, "Executor timed out. [redacted]");
  });

  it("returns an SSE tool error as data, cancels the open stream and closes the session", async () => {
    const result = {
      content: [{ type: "text", text: "Missing note" }],
      structuredContent: { found: false },
      isError: true,
    };
    const cancel = vi.fn();
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(Buffer.from('data: {"id":9,"result":{}}\n\n'));
        controller.enqueue(
          Buffer.from(`data: ${JSON.stringify({ jsonrpc: "2.0", id: 2, result })}\n\n`),
        );
      },
      cancel,
    });
    using requests = mockHttp().mockResolvedValueOnce(
      new Response(body, { headers: { "content-type": "text/event-stream" } }),
    );
    const args = { id: "unknown" };
    assert.deepStrictEqual(await callConnectorTool(http, "get_note", args), result);
    assert.strictEqual(cancel.mock.calls.length, 1);
    const sent = requests.mock.calls.map(([, init]) => init);
    assert.deepStrictEqual(
      sent.map((init) => init?.method),
      ["POST", "POST", "POST", "DELETE"],
    );
    assert.deepStrictEqual(await new Request(http.url, sent[2]).json(), {
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: { name: "get_note", arguments: args },
    });
    for (const init of sent.slice(1)) {
      assert.strictEqual(new Headers(init?.headers).get("mcp-session-id"), "test");
    }
    assert.isTrue(sent.every((init) => init?.redirect === "error"));
  });

  it.each([307, 421])("never replays a write after HTTP %i", async (status) => {
    let posts = 0;
    await using server = NodeHttp.createServer((request, response) => {
      request.resume();
      posts++;
      if (posts === 1) response.end(JSON.stringify({ jsonrpc: "2.0", id: 1, result: {} }));
      else if (posts === 2) response.writeHead(202).end();
      else response.writeHead(status, { location: "/other" }).end();
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as { port: number };
    const url = `http://127.0.0.1:${port}/mcp`;
    const error = await failure(callConnectorTool({ ...http, url }, "add_note", { text: "once" }));
    assert.strictEqual(error?.kind, "unreachable");
    assert.strictEqual(posts, 3);
  });

  it("propagates caller cancellation while reading a tool response", async () => {
    const controller = new AbortController();
    const reading = Promise.withResolvers<void>();
    const cancel = vi.fn();
    const body = new ReadableStream<Uint8Array>(
      { pull: () => reading.resolve(), cancel },
      { highWaterMark: 0 },
    );
    using _requests = mockHttp().mockResolvedValueOnce(new Response(body));
    const result = callConnectorTool(http, "add_note", {}, controller.signal);
    await reading.promise;
    controller.abort();
    assert.strictEqual(await result.catch((error: unknown) => error), controller.signal.reason);
    assert.strictEqual(cancel.mock.calls.length, 1);
  });

  it("stops reading oversized HTTP and unterminated stdio responses", async () => {
    const oversized = new Uint8Array(8 * 1024 * 1024 + 1);
    using _requests = mockHttp().mockResolvedValueOnce(new Response(oversized));
    const httpError = await failure(listConnectorTools(http));
    const stdioError = await failure(
      listConnectorTools({
        ...transport,
        args: [
          "-e",
          `process.stdin.resume(); process.stdout.write(Buffer.alloc(${oversized.byteLength}))`,
        ],
      }),
    );
    assert.match(httpError?.message ?? "", /too large/);
    assert.match(stdioError?.message ?? "", /too large/);
  });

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
