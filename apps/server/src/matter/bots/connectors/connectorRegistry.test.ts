import { apiInstall, callApi } from "./httpApiConnector.ts";
import { assert, it, expect } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import { vi } from "vite-plus/test";
import { ServerSecretStore } from "../../../auth/ServerSecretStore.ts";
import { decision, makeGate } from "./botToolGate.ts";
import { googleTools, googleCall, makeGoogle } from "./googleOAuthConnector.ts";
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
  assert.equal(decision(undefined, false), "deny");
  assert.equal(decision({ ...search!, mode: "off" }, false), "deny");
  assert.equal(decision(search, false), "read");
  assert.equal(decision(draft, false), "ask");
  assert.equal(decision(send, false), "ask");
  assert.equal(decision({ ...search!, name: "search_and_delete" }, false), "ask");
  assert.equal(decision({ ...send!, mode: "allow" }, true), "ask");
  assert.equal(decision({ ...send!, mode: "allow" }, false), "write");
  assert.equal(googleTools({ service: "calendar", access: "read" }).length, 2);
});
it.effect("claims a write once across concurrent retries and reordered inputs", () =>
  Effect.gen(function* () {
    const gate = yield* makeGate;
    const claims = yield* Effect.all(
      [gate.claim("run", "send", { a: 1, b: 2 }), gate.claim("run", "send", { b: 2, a: 1 })],
      { concurrency: "unbounded" },
    );
    assert.equal(claims.filter(Boolean).length, 1);
    yield* gate.taint("run");
    assert.isTrue(yield* gate.tainted("run"));
    assert.isFalse(yield* gate.tainted("another"));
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
