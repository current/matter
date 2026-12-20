import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { ServerConfig } from "../../../config.ts";
import * as Layer from "effect/Layer";

import {
  MatterBotConnections,
  layer as connectionLayer,
} from "../connections/MatterBotConnections.ts";
import { makeSecrets } from "./secretRequest.ts";
import { buildSchema, introspectionFromSchema } from "graphql";
import { validateApiConnectorDraft } from "@t3tools/shared/matterBotConnections";
import { apiInstall, callApi } from "./httpApiConnector.ts";
import { assert, it, expect } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import { vi } from "vite-plus/test";
import { AuthSessionId, type MatterBot } from "@t3tools/contracts";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import { HttpRouter } from "effect/http";
import { EnvironmentAuth } from "../../../auth/EnvironmentAuth.ts";
import { AddonConfigService } from "../../../bots/AddonConfigService.ts";
import { ProviderSessionManagerV2 } from "../../../orchestration-v2/ProviderSessionManager.ts";
import { ServerSettingsService } from "../../../serverSettings.ts";
import { MatterBotCardService } from "../cards/MatterBotCardService.ts";
import { MatterBotStore } from "../MatterBotStore.ts";
import { layer as routes } from "../connections/matterBotConnectionsHttp.ts";
import { layer as secretsLayer, ServerSecretStore } from "../../../auth/ServerSecretStore.ts";
import { decision, makeGate, makeRunProvenance } from "./botToolGate.ts";
import { GoogleConnector, googleTools, googleCall, makeGoogle } from "./googleOAuthConnector.ts";
import { catalog, scopeTool, prefix } from "./lazyToolCatalog.ts";

it("switches at 21 and resolves only an exact account inside the current grant", () => {
  const entries = Array.from({ length: 21 }, (_, i) =>
    scopeTool("account" + i, { name: "search_messages", mode: "allow", readOnly: true }),
  );
  const direct = catalog(entries.slice(0, 20));
  assert.equal(new Set(direct.tools.map((t) => t.name)).size, 20);
  const lazy = catalog(entries);
  assert.deepEqual(
    lazy.tools.map((t) => t.name),
    ["search_tools", "load_tool", "execute_tool"].map((n) => prefix + n),
  );
  const id = entries[20]!.id;
  assert.isUndefined(direct.resolve(id, {}));
  assert.isUndefined(lazy.resolve(id, {}));
  assert.deepEqual(lazy.resolve(prefix + "execute_tool", { id, arguments: { q: "mail" } }), {
    entry: entries[20]!,
    args: { q: "mail" },
  });
  assert.isUndefined(lazy.resolve(prefix + "execute_tool", { id: "forged", arguments: {} }));
  assert.include(JSON.stringify(lazy.resolve(prefix + "search_tools", { group: "account20" })), id);
  assert.include(JSON.stringify(lazy.resolve(prefix + "load_tool", { id })), id);
});
it("blocks missing and off tools, distinguishes vetted reads, and asks after external content", () => {
  const [search, , draft, send] = googleTools({ service: "gmail", access: "write" });
  assert.equal(decision(undefined, { tainted: false }), "deny");
  assert.equal(decision({ ...search!, mode: "off" }, { tainted: false }), "deny");
  assert.equal(decision(search, { tainted: false }), "read");
  assert.equal(decision(draft, { tainted: false }), "ask");
  assert.equal(decision(send, { tainted: false }), "ask");
  assert.equal(decision({ ...search!, name: "search_and_delete" }, { tainted: false }), "ask");
  assert.equal(decision({ ...send!, mode: "allow" }, { tainted: true }), "ask");
  assert.equal(decision({ ...send!, mode: "allow" }, { tainted: false }), "write");
  assert.equal(googleTools({ service: "calendar", access: "read" }).length, 2);
});
it.effect(
  "replays one durable occurrence, preserves intentional repeats and recovers interrupted calls",
  () =>
    Effect.gen(function* () {
      const gate = yield* makeGate;
      const entry = scopeTool("mail", { name: "send", readOnly: false, mode: "allow" });
      const call = {
        bot: "bot",
        run: "run",
        entry,
        args: { a: 1, b: 2 },
        binding: "v1",
        outside: false,
      };
      const key = gate.occurrence("thread", "a", "run", entry.id, call.args);
      const second = gate.occurrence("thread", "a", "run", entry.id, { b: 2, a: 1 });
      assert.notEqual(key, second);
      assert.equal(gate.occurrence("thread", "retry", "run", entry.id, { b: 2, a: 1 }), key);
      let sends = 0;
      const invoke = Effect.sync(() => ({ sent: ++sends }));
      const never = () => Effect.die("Unexpected approval");
      assert.deepEqual(yield* gate.execute(call, key, invoke, never), { sent: 1 });
      assert.deepEqual(yield* gate.execute(call, key, invoke, never), { sent: 1 });
      assert.equal(sends, 1);
      const claims = yield* Effect.all([gate.reserve(second, false), gate.reserve(second, false)], {
        concurrency: "unbounded",
      });
      assert.equal(claims.filter(Boolean).length, 1);
      const provenance = yield* makeRunProvenance;
      yield* provenance.taint("guest");
      assert.equal((yield* gate.policy({ ...call, run: "guest" })).action, "ask");
      assert.equal((yield* gate.lookup(second))?.state, "executing");
      const restarted = yield* makeGate;
      assert.equal((yield* restarted.lookup(second))?.state, "uncertain");
      assert.isTrue(yield* Effect.isFailure(restarted.execute(call, second, invoke, never)));
      assert.deepEqual(yield* restarted.execute(call, key, invoke, never), { sent: 1 });
      assert.equal(sends, 1);
    }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
);
it.effect(
  "reuses the approval, scopes a persistent grant, and taints approved results like direct results",
  () =>
    Effect.gen(function* () {
      const gate = yield* makeGate;
      const entry = scopeTool("mail", { name: "search", mode: "allow", readOnly: true });
      const call = {
        bot: "bot",
        entry,
        run: "run",
        args: { url: "https://example.org/info" },
        binding: "v1",
        outside: true,
      };
      const invoke = Effect.succeed({ content: ["outside"] });
      const never = () => Effect.die("Duplicate approval");
      const card = yield* gate.execute(call, "key", invoke, () =>
        Effect.succeed({ id: "c", kind: "confirm", revision: 1 } as never),
      );
      assert.deepEqual(yield* gate.execute(call, "key", invoke, never), card);
      assert.isFalse(yield* gate.tainted(call.run));
      yield* gate.execute(call, "key", invoke, never, { cardId: "c", always: true });
      assert.isTrue(yield* gate.tainted(call.run));
      assert.equal((yield* gate.policy({ ...call, run: "other" })).action, "read");
      assert.equal(
        (yield* gate.policy({ ...call, run: "other", args: { url: "https://else.org" } })).action,
        "ask",
      );
      assert.equal(
        (yield* gate.policy({ ...call, entry: { ...entry, server: "calendar" } })).action,
        "ask",
      );
      yield* gate.saveRule("bot", "mail", "", "", "", "deny");
      assert.equal((yield* gate.policy(call, true)).action, "deny");
    }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
);
it.effect("binds PKCE to a bot, encrypts grants, refreshes once, and disconnects", () =>
  Effect.gen(function* () {
    const files = new Map<string, Uint8Array>();
    const put = (name: string, data: Uint8Array) =>
      Effect.sync(() => {
        files.set(name, data);
      });
    const google = yield* makeGoogle.pipe(
      Effect.provide(NodeServices.layer),
      Effect.provideService(ServerSecretStore, {
        get: (name) => Effect.sync(() => Option.fromUndefinedOr(files.get(name))),
        set: put,
        create: put,
        getOrCreateRandom: () => Effect.succeed(new Uint8Array(32)),
        remove: (name) =>
          Effect.sync(() => {
            files.delete(name);
          }),
      }),
      Effect.provideService(HostProcess.Environment, {
        MATTER_GOOGLE_CLIENT_ID: "client",
        MATTER_GOOGLE_CLIENT_SECRET: "fake",
        MATTER_GOOGLE_REDIRECT_URI: "https://example.org/oauth",
      }),
    );
    const url = new URL(yield* google.start("bot", { service: "gmail", access: "read" }));
    const state = url.searchParams.get("state")!;
    assert.equal(url.searchParams.get("code_challenge_method"), "S256");
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({ access_token: "expired", refresh_token: "private-refresh", expires_in: 1 }),
      )
      .mockResolvedValueOnce(
        Response.json({ email_verified: true, email: "test@example.org", sub: "1" }),
      )
      .mockResolvedValueOnce(Response.json({ access_token: "renewed", expires_in: 3600 }));
    vi.stubGlobal("fetch", fetcher);
    try {
      assert.isTrue(yield* Effect.isFailure(google.finish("other", state, "code")));
      const { server } = yield* google.finish("bot", state, "code");
      assert.isTrue(yield* Effect.isFailure(google.finish("bot", state, "code")));
      assert.deepEqual(
        yield* Effect.all([google.access("bot", server), google.access("bot", server)], {
          concurrency: "unbounded",
        }),
        ["renewed", "renewed"],
      );
      assert.equal(fetcher.mock.calls.length, 3);
      assert.notInclude(Buffer.concat([...files.values()]).toString(), "private-refresh");
      yield* google.disconnect("bot", server);
      assert.isTrue(yield* Effect.isFailure(google.access("bot", server)));
    } finally {
      vi.unstubAllGlobals();
    }
  }),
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
      const connections = yield* MatterBotConnections;
      const { handler, dispose } = HttpRouter.toWebHandler(
        routes.pipe(
          Layer.provide([
            Layer.succeed(ServerSecretStore, store),
            Layer.succeed(GoogleConnector, google),
            Layer.succeed(MatterBotConnections, connections),
            Layer.mock(MatterBotStore)({
              get: (id) => Effect.succeed({ id, enabled: true } as MatterBot),
            }),
            Layer.mock(MatterBotCardService)({ settleConnect: () => Effect.void }),
            Layer.mock(AddonConfigService)({ isEnabled: () => Effect.succeed(true) }),
            Layer.mock(ServerSettingsService)({}),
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
          new Request("http://host.example/api/mattr/native-bots/scout/connections/google/start", {
            method: "POST",
            headers: {
              host: "host.example",
              "x-forwarded-proto": "https",
              "content-type": "application/json",
            },
            body: JSON.stringify({ service: "gmail", access: "read" }),
          }),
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
      assert.notInclude(html, "private-code");
      assert.notInclude(html, state);
      assert.equal(
        (requests.mock.calls[0]?.[1]?.body as URLSearchParams).get("redirect_uri"),
        redirect,
      );
      assert.equal((yield* connections.list("scout"))[0]?.server, "Google/gmail/ada@example.org/1");
      assert.equal((yield* callback(state)).status, 400);
      assert.equal(requests.mock.calls.length, 2);
    }).pipe(
      Effect.provide(Layer.merge(connectionLayer, secretsLayer)),
      Effect.provide(NodeCrypto.layer),
      Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" })),
      Effect.provide(ServerConfig.layerTest(".", { prefix: "google-test-" })),
      Effect.provideService(HostProcess.Environment, {}),
      Effect.provide(NodeServices.layer),
    ),
);
it("sends Google calls only to the selected REST operations, without redirects", async () => {
  const fetcher = vi.fn(async (_url: string, _init: RequestInit) => Response.json({ id: "ok" }));
  vi.stubGlobal("fetch", fetcher);
  try {
    for (const service of ["gmail", "calendar"] as const)
      for (const tool of googleTools({ service, access: "write" })) {
        const keys = Object.keys(tool.inputSchema?.properties as object);
        const args = Object.fromEntries(
          keys.map((k) => [k, k === "to" ? "a@example.org" : "example"]),
        );
        assert.deepEqual(await googleCall("token", tool.name, args), { id: "ok" });
      }
    assert.deepEqual(
      fetcher.mock.calls.map(([, init]) => init.method),
      ["GET", "GET", "POST", "POST", "GET", "GET", "POST", "PATCH"],
    );
    assert.isTrue(fetcher.mock.calls.every(([, init]) => init.redirect === "error"));
    assert.include(fetcher.mock.calls[3]![0], "/messages/send");
    await expect(
      googleCall("token", "gmail_send_email", {
        to: "a@example.org",
        subject: "a\nBcc: other",
        text: "hello",
      }),
    ).rejects.toThrow();
    assert.equal(fetcher.mock.calls.length, 8);
  } finally {
    vi.unstubAllGlobals();
  }
});

it("imports bounded JSON/YAML operations and rejects unsafe destinations and query overrides", async () => {
  const config = {
    url: "https://example.org",
    auth: "bearer",
    credential: "private-key",
    format: "openapi",
    document: "paths:\n  /notes:\n    get:\n      operationId: list_notes",
  } as const;
  const installed = apiInstall(config);
  assert.equal(installed.tools[0]?.name, "list_notes");
  assert.notInclude(JSON.stringify(installed.tools), config.credential);
  assert.throws(() => apiInstall({ ...config, url: "https://127.0.0.1/" }));
  assert.throws(() => apiInstall({ ...config, url: "https://169.254.169.254/" }));
  assert.throws(() => apiInstall({ ...config, auth: "header", name: "Host" }));
  const paths = Object.fromEntries(
    Array.from({ length: 101 }, (_, i) => ["/notes" + i, { post: {} }]),
  );
  assert.throws(() => apiInstall({ ...config, document: JSON.stringify({ paths }) }));
  await expect(
    callApi(
      config,
      "list_notes",
      { query: { access_token: "secret" } },
      new AbortController().signal,
    ),
  ).rejects.toThrow();
});

it("prepares identical bounded schemas on either side of the lazy threshold and ranks names over descriptions", () => {
  const tool = scopeTool("inbox", {
    name: "list_threads",
    mode: "allow",
    readOnly: true,
    inputSchema: {
      type: "object",
      properties: { count: { type: "integer", default: 5 } },
      additionalProperties: false,
    },
  });
  const rest = Array.from({ length: 20 }, (_, i) =>
    scopeTool("other", {
      name: "get_" + i,
      description: "list threads",
      mode: "allow",
      readOnly: true,
    }),
  );
  const lazy = catalog([...rest, tool]),
    direct = catalog([tool]);
  const call = (args: Record<string, unknown>) =>
    lazy.resolve(prefix + "execute_tool", { id: tool.id, arguments: args });
  assert.deepEqual(call({}), direct.resolve(tool.id, {}));
  assert.deepEqual(call({}), { entry: tool, args: { count: 5 } });
  for (const args of [{ count: "x" }, { extra: 1 }]) {
    assert.isUndefined(call(args));
    assert.isUndefined(direct.resolve(tool.id, args));
  }
  assert.deepEqual(lazy.resolve(prefix + "search_tools", { query: "list threads", limit: 1 }), {
    result: [{ id: tool.id, name: tool.name, group: "inbox", description: undefined }],
  });
  assert.isEmpty(catalog([{ ...tool, inputSchema: { description: "x".repeat(100001) } }]).tools);
});
it("derives typed OpenAPI path/query/body schemas and fixed GraphQL operations from SDL and introspection", () => {
  const config = { url: "https://example.org/api", auth: "none" } as const;
  const open = apiInstall({
    ...config,
    format: "openapi",
    document: JSON.stringify({
      paths: {
        "/notes/{id}": {
          parameters: [{ in: "path", name: "id", schema: { type: "integer" } }],
          post: {
            operationId: "edit",
            parameters: [{ in: "query", name: "notify", schema: { type: "boolean" } }],
            requestBody: {
              required: true,
              content: { "application/json": { schema: { $ref: "#/components/schemas/Note" } } },
            },
          },
        },
      },
      components: {
        schemas: {
          Note: { type: "object", properties: { text: { type: "string" } }, required: ["text"] },
        },
      },
    }),
  });
  const tool = scopeTool(open.server, open.tools[0]!);
  assert.isDefined(
    catalog([tool]).resolve(tool.id, {
      path: { id: 1 },
      query: { notify: true },
      body: { text: "hello" },
    }),
  );
  assert.isUndefined(catalog([tool]).resolve(tool.id, { path: { id: "wrong" }, body: {} }));
  const sdl =
    "input Note { text: String! } type Query { note(id: ID!): String } type Mutation { edit(note: Note!): Boolean! }";
  for (const document of [
    sdl,
    JSON.stringify({ data: introspectionFromSchema(buildSchema(sdl)) }),
  ]) {
    const draft = validateApiConnectorDraft({
      ...config,
      format: "graphql",
      document,
      name: "",
      credential: "",
    });
    if (!draft.ok) throw new Error(draft.error);
    const api = apiInstall(draft.value);
    assert.deepEqual(
      api.tools.map((t) => [t.name, t.readOnly]),
      [
        ["query_note", true],
        ["mutation_edit", false],
      ],
    );
    const edit = scopeTool(api.server, api.tools[1]!);
    assert.isDefined(catalog([edit]).resolve(edit.id, { note: { text: "hello" } }));
    assert.isUndefined(catalog([edit]).resolve(edit.id, { note: { text: false } }));
    assert.include(api.operations.get(edit.name)?.query, "edit(note:$note)");
  }
});

it.effect(
  "keeps API credentials out of grants and replaces and removes the encrypted value",
  () => {
    const files = new Map<string, Uint8Array>();

    const put = (name: string, data: Uint8Array) => Effect.sync(() => void files.set(name, data));
    return Effect.gen(function* () {
      const service = yield* makeSecrets;
      const connections = yield* MatterBotConnections;
      const input = { destination: "https://example.org/v1", action: "save" } as const;
      const { server } = yield* service.resolve("bot", input);
      assert.isTrue(yield* Effect.isFailure(service.apply("bot", input)));
      yield* service.apply("bot", input, "private-value");
      assert.notInclude(Buffer.concat([...files.values()]).toString(), "private-value");
      expect(yield* connections.list("bot")).not.toContainEqual(
        expect.objectContaining({ credential: "private-value" }),
      );
      assert.isTrue(yield* Effect.isFailure(service.apply("bot", input, "again")));
      const replacement = { destination: server, action: "replace" } as const;
      assert.isTrue(yield* Effect.isFailure(service.apply("other", replacement, "other-value")));
      const current = yield* service.resolve("bot", replacement);
      yield* service.apply("bot", replacement, "new-value", current.revision);
      assert.isTrue(
        yield* Effect.isFailure(service.apply("bot", replacement, "stale-value", current.revision)),
      );
      expect((yield* service.resolve("bot", replacement)).config).toMatchObject({
        credential: "new-value",
      });
      yield* service.apply("bot", { destination: server, action: "remove" });
      assert.isEmpty([...files]);
      assert.isEmpty(yield* connections.list("bot"));
    }).pipe(
      Effect.provide(
        connectionLayer.pipe(
          Layer.provide(NodeSqliteClient.layer({ filename: ":memory:" })),
          Layer.provide(ServerConfig.layerTest(".", { prefix: "connector-test-" })),
          Layer.provide(NodeServices.layer),
        ),
      ),
      Effect.provideService(ServerSecretStore, {
        get: (key) => Effect.succeed(Option.fromUndefinedOr(files.get(key))),
        set: put,
        create: put,
        getOrCreateRandom: () => Effect.succeed(new Uint8Array(32)),
        remove: (key) => Effect.sync(() => void files.delete(key)),
      }),
    );
  },
);

it.effect(
  "replays only live approvals and treats an explicit provider error as a failed effect",
  () =>
    Effect.gen(function* () {
      const gate = yield* makeGate;
      const entry = scopeTool("notes", { name: "post_note", mode: "ask", readOnly: false });
      const call = { bot: "bot", run: "r", args: {}, outside: false, binding: "1", entry };
      const draft = { id: "d", kind: "email_draft", revision: 1 } as const;
      const ask = () => Effect.succeed(draft as never);
      const invoke = Effect.succeed({ isError: false, content: [] });
      yield* gate.execute(call, "key", invoke, ask);
      yield* gate.expire(draft.id);
      expect(yield* Effect.isFailure(gate.execute(call, "key", invoke, ask))).toBe(true);
      yield* gate.refresh({ ...draft, revision: 2 } as never, true);
      expect(yield* gate.execute(call, "key", invoke, ask)).toMatchObject({
        matterCard: { revision: 2 },
      });
      yield* gate.execute(call, "key", invoke, ask, { cardId: draft.id, always: false });
      expect(yield* gate.tainted("r")).toBe(false);
      const failure = Effect.succeed({ isError: true, content: ["problem"] });
      expect(
        yield* Effect.isFailure(
          gate.execute({ ...call, entry: { ...entry, mode: "allow" } }, "error", failure, ask),
        ),
      ).toBe(true);
      expect((yield* gate.lookup("error"))?.state).toBe("failed");
      expect(yield* gate.tainted("r")).toBe(true);
    }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
);
