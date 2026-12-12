import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { ThreadId, type MatterBot } from "@t3tools/contracts";
import type {
  ProviderAdapterV2McpApps,
  ProviderAdapterV2SessionRuntime,
} from "@t3tools/provider-core/server/ProviderAdapter";
import * as Option from "effect/Option";
import { ProjectionStoreV2 } from "../../../orchestration-v2/ProjectionStore.ts";
import { ProviderSessionManagerV2 } from "../../../orchestration-v2/ProviderSessionManager.ts";
import { ServerSettingsService } from "../../../serverSettings.ts";
import { MatterBotConnections } from "../connections/MatterBotConnections.ts";
import { makeBotSessionStamps } from "../connections/botSessionRules.ts";
import { discoverGmail, callGmail } from "./gmailConnector.ts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import * as Addons from "../../../bots/AddonConfigService.ts";
import * as Sqlite from "../../../persistence/Sqlite.ts";
import * as Store from "../MatterBotStore.ts";
import * as Gmail from "./MatterBotGmailService.ts";
import { make as makeSources, GmailSources, type GmailSource } from "./gmailSources.ts";
import { MatterBotGmailError } from "./gmailTypes.ts";
import { makeGmailWatch } from "./matterRoutineGmail.ts";

const database = Sqlite.layerMemory.pipe(Layer.provideMerge(NodeServices.layer));
const email = "one@example.test";
const other = "two@example.test";
const botId = "a";
const message = { email, to: "recipient@example.test", subject: "Review", text: "For review" };
const tool = (name: string, ...args: string[]) => ({
  name: "gmail_" + name,
  inputSchema: {
    type: "object",
    properties: Object.fromEntries(args.map((arg) => [arg, { type: "string" }])),
  },
});
function source(address: string, owner?: string) {
  const calls: string[] = [];
  const data = { email: address };
  const connector: GmailSource = {
    source: address,
    connector: "Gmail MCP",
    ...(owner ? { botId: owner } : {}),
    open: () =>
      Effect.succeed((_signal, operation) =>
        operation({
          tools: [
            tool("get_profile"),
            tool("read_email_thread", "thread_id"),
            tool("search_emails", "query", "max_results", "next_page_token"),
            ...(owner
              ? []
              : [
                  tool("create_draft", "to", "subject", "body"),
                  tool("send_email", "to", "subject", "body"),
                ]),
          ],
          call: async (name) => {
            calls.push(name);
            if (name === "gmail_get_profile")
              return { structuredContent: { email_address: data.email } };
            if (name === "gmail_search_emails")
              return { structuredContent: { emails: [], next_page_token: null } };
            throw new Error("unexpected call");
          },
        }),
      ),
  };
  return { connector, data, calls };
}
const makeService = (sources: GmailSource[]) =>
  Gmail.make.pipe(
    Effect.provide(
      Layer.mergeAll(
        Layer.mock(Store.MatterBotStore)({
          get: (id) => Effect.succeed({ id, enabled: true } as MatterBot),
        }),
        Layer.mock(Addons.AddonConfigService)({
          manifests: [],
          isEnabled: () => Effect.succeed(true),
        }),
        Layer.succeed(GmailSources)({ list: () => Effect.succeed(sources) }),
      ),
    ),
  );

it.effect("keeps access per inbox and bot, including when a mailbox is reconnected", () =>
  Effect.gen(function* () {
    const first = source(email),
      second = source(other);
    const service = yield* makeService([first.connector, second.connector]);
    expect((yield* service.discover).accounts.map((row) => row.email)).toEqual([email, other]);
    yield* service.connect(email, email);
    yield* service.connect(other, other);
    expect((yield* Effect.flip(service.search(botId, { email, query: "in:inbox" }))).reason).toBe(
      "forbidden",
    );
    yield* service.access({ email, botId, mode: "read" });
    yield* service.access({ email: other, botId, mode: "send" });
    const watch = yield* makeGmailWatch.pipe(
      Effect.provideService(Gmail.MatterBotGmailService, service),
    );
    expect(yield* watch.granted(botId, email)).toBe(true);
    expect((yield* Effect.flip(service.search(botId, { query: "in:inbox" }))).reason).toBe(
      "invalid_request",
    );
    expect((yield* Effect.flip(service.send(botId, message))).reason).toBe("forbidden");
    expect((yield* Effect.flip(service.draft(botId, message))).reason).toBe("forbidden");
    expect((yield* Effect.flip(service.read("b", { email, threadId: "thread-f:12" }))).reason).toBe(
      "forbidden",
    );
    yield* service.search(botId, { email, query: "in:inbox" });
    expect(second.calls).not.toContain("gmail_search_emails");
    yield* service.access({ email, botId, mode: "draft" });
    expect((yield* Effect.flip(service.send(botId, message))).reason).toBe("forbidden");
    yield* service.access({ email: other, botId, mode: "off" });
    expect((yield* Effect.flip(service.send(botId, { ...message, email: other }))).reason).toBe(
      "forbidden",
    );
    yield* service.disconnect(email);
    yield* service.connect(email, email);
    expect((yield* service.accounts(botId)).accounts).toEqual([]);
  }).pipe(Effect.provide(database)),
);

it.effect(
  "requires fresh consent for legacy accounts and binds provider connectors to their bot",
  () =>
    Effect.gen(function* () {
      const account = source(email, botId);
      const service = yield* makeService([account.connector]);
      const sql = yield* SqlClient.SqlClient;
      yield* sql`INSERT INTO matter_gmail_accounts(email) VALUES(${email})`;
      yield* sql`INSERT INTO matter_gmail_grants VALUES(${email},${botId},'send')`;
      expect((yield* service.state).accounts).toEqual([{ email, grants: [] }]);
      expect((yield* service.accounts(botId)).accounts).toEqual([]);
      yield* service.connect(email, email);
      expect((yield* service.accounts(botId)).accounts).toEqual([]);
      expect(
        (yield* Effect.flip(service.access({ email, botId: "other", mode: "read" }))).reason,
      ).toBe("forbidden");
      expect((yield* Effect.flip(service.access({ email, botId, mode: "draft" }))).reason).toBe(
        "forbidden",
      );
      yield* service.access({ email, botId, mode: "read" });
      const watch = yield* makeGmailWatch.pipe(
        Effect.provideService(Gmail.MatterBotGmailService, service),
      );
      expect((yield* service.accounts(botId)).accounts).toEqual([{ email, mode: "read" }]);
      expect(yield* watch.granted(botId, email)).toBe(false);
      expect(
        (yield* Effect.flip(service.search(botId, { email, query: "in:inbox" }, "watch"))).reason,
      ).toBe("forbidden");
      expect(
        yield* watch.check(botId, { type: "gmail", email }, null, 1, Effect.succeed(true)),
      ).toHaveProperty("error");
      account.data.email = other;
      expect((yield* Effect.flip(service.search(botId, { query: "in:inbox" }))).reason).toBe(
        "sign_in",
      );
      expect(account.calls).not.toContain("gmail_search_emails");
    }).pipe(Effect.provide(database)),
);

it.effect(
  "reports a failed connector separately and never falls back to another for the same address",
  () =>
    Effect.gen(function* () {
      const first = source(email),
        second = source(email);
      const sources: GmailSource[] = [
        first.connector,
        { ...second.connector, source: "different" },
        {
          source: "offline",
          connector: "Offline",
          open: () => Effect.fail(new MatterBotGmailError({ reason: "sign_in" })),
        },
      ];
      const service = yield* makeService(sources);
      const discovered = yield* service.discover;
      expect(discovered.incomplete).toBe(true);
      expect(discovered.accounts).toHaveLength(2);
      yield* service.connect(email, email);
      yield* service.access({ email, botId, mode: "read" });
      expect((yield* Effect.flip(service.connect(email, "different"))).reason).toBe(
        "invalid_request",
      );
      sources.shift();
      expect((yield* Effect.flip(service.search(botId, { query: "in:inbox" }))).reason).toBe(
        "sign_in",
      );
      expect(second.calls).not.toContain("gmail_search_emails");
    }).pipe(Effect.provide(database)),
);

const sessionSources = Effect.fnUntraced(function* (
  driver: "codex" | "claudeAgent",
  getApps: () => ProviderAdapterV2McpApps | undefined,
) {
  const id = "609aba6a-07fe-4cff-bca4-25e42592f059";
  const mainThreadId = ThreadId.make("matter-bot-" + id);
  const bot = {
    id,
    mainThreadId,
    name: "Rex",
    enabled: true,
    providerInstanceId: driver,
    projectId: null,
  } as MatterBot;

  const registry = yield* makeSources.pipe(
    Effect.provide(
      Layer.mergeAll(
        ServerSettingsService.layerTest(),
        Layer.mock(Store.MatterBotStore)({ list: () => Effect.succeed([bot]) }),
        Layer.mock(MatterBotConnections)({
          sessionRules: makeBotSessionStamps(),
          list: () => Effect.succeed([]),
        }),
        Layer.mock(ProjectionStoreV2)({
          getThreadRecords: () =>
            Effect.succeed({
              thread: { providerInstanceId: driver, activeProviderThreadId: "active" },
              providerThreads: [
                {
                  id: "active",
                  driver,
                  providerSessionId: "session",
                  providerInstanceId: driver,
                  appThreadId: mainThreadId,
                },
              ],
            } as never),
        }),
        Layer.mock(ProviderSessionManagerV2)({
          get: () =>
            Effect.sync(() => {
              const mcpApps = getApps();
              return mcpApps
                ? Option.some({ mcpApps } as ProviderAdapterV2SessionRuntime)
                : Option.none();
            }),
        }),
      ),
    ),
  );
  return { registry, bot };
});

it.effect.each([
  { driver: "codex", server: "codex_apps" },
  { driver: "claudeAgent", server: "claude.ai Gmail" },
] as const)(
  "routes Gmail only through the owning bot's live $driver session",
  ({ driver, server }) =>
    Effect.gen(function* () {
      const calls: unknown[] = [];
      const claude = driver === "claudeAgent";
      const mcpApps: ProviderAdapterV2McpApps = {
        listTools: (input) => {
          expect(input.server).toBe(server);
          return Effect.succeed(
            claude
              ? [
                  "gmail_get_profile",
                  "gmail_read_thread",
                  "gmail_search_messages",
                  "gmail_create_draft",
                  "gmail_send_message",
                ].map((name) => ({ name, inputSchema: { type: "object" } }))
              : [
                  tool("get_profile"),
                  tool("search_emails", "query", "max_results"),
                  tool("read_email_thread", "thread_id"),
                ],
          );
        },
        callTool: (input) =>
          Effect.sync(() => {
            calls.push([input.server, input.tool, input.arguments]);
            return {
              content: [],
              structuredContent:
                input.tool === "gmail_get_profile" ? { emailAddress: email } : { messages: [] },
            };
          }),
        readResource: () => Effect.succeed({ contents: [] }),
      };
      let live = true;
      const { registry, bot } = yield* sessionSources(driver, () => (live ? mcpApps : undefined));
      const [entry] = yield* registry.list();
      expect(entry?.botId).toBe(bot.id);
      if (!entry) throw new Error("missing connector");
      expect((yield* Effect.flip(entry.open({ ...bot, id: "other" }))).reason).toBe("forbidden");
      const use = yield* entry.open(bot);
      expect(yield* Effect.promise((signal) => use(signal, discoverGmail))).toEqual([
        { email, mode: claude ? "draft" : "read" },
      ]);
      yield* Effect.promise((signal) =>
        use(signal, (client) =>
          callGmail(client, { op: "search", email, query: "in:inbox", offset: 0 }, undefined),
        ),
      );
      expect(calls).toEqual([
        [server, "gmail_get_profile", {}],
        [server, "gmail_get_profile", {}],
        claude
          ? [server, "gmail_search_messages", { q: "in:inbox", maxResults: 50 }]
          : [server, "gmail_search_emails", { query: "in:inbox", max_results: 50 }],
      ]);
      expect(yield* registry.list({ ...bot, mainThreadId: ThreadId.make("unrelated") })).toEqual(
        [],
      );
      live = false;
      expect(yield* registry.list(bot)).toEqual([]);
    }),
);

it.effect("discovers both Claude Gmail tool sets and uses only the selected live connector", () =>
  Effect.gen(function* () {
    const legacy = {
      server: "claude.ai Gmail",
      id: "home",
      tools: [
        "gmail_get_profile",
        "gmail_read_thread",
        "gmail_search_messages",
        "gmail_create_draft",
      ],
    };
    const work = {
      server: "claude.ai Gmail 1234abcd",
      id: "work",
      tools: ["search_threads", "get_thread", "send_message"],
    };
    let connectors = [legacy, work];
    let owner = email;
    let lists = 0;
    const calls: unknown[] = [];
    const { registry, bot } = yield* sessionSources("claudeAgent", () => ({
      listTools: () => Effect.die("never fall back to an unverified server"),
      readResource: () => Effect.die("unexpected resource"),
      listClaudeGmailConnectors: () =>
        Effect.sync(() => {
          lists++;
          return connectors;
        }),
      callTool: ({ server, tool, arguments: args, expectedClaudeGmailConnectorId: id }) =>
        Effect.sync(() => {
          calls.push([id, server, tool]);
          const structuredContent =
            tool === "gmail_get_profile"
              ? { email: other }
              : tool === "gmail_search_messages"
                ? { messages: [] }
                : tool === "search_threads"
                  ? { threads: [{ id: "check" }] }
                  : tool === "get_thread"
                    ? {
                        id: args.threadId,
                        viewUrl: "https://mail.google.com/mail/?authuser=" + owner,
                        messages: [],
                      }
                    : { error: "uncertain" };
          return { content: [], structuredContent };
        }),
    }));
    const [entry] = yield* registry.list();
    if (!entry) throw new Error("missing connector");
    expect(lists).toBe(0);
    const use = yield* entry.open(bot);
    const discover = Effect.promise((signal) => use(signal, discoverGmail));
    expect(yield* discover).toEqual([
      { email: other, linkId: "home", mode: "draft" },
      { email, linkId: "work", mode: "send" },
    ]);
    const legacyProfile = ["home", legacy.server, "gmail_get_profile"];
    const check = (server: string) => [
      ["work", server, "search_threads"],
      ["work", server, "get_thread"],
    ];
    expect(calls.splice(0)).toEqual([legacyProfile, ...check(work.server)]);
    yield* Effect.promise((signal) =>
      use(signal, (client) =>
        callGmail(client, { op: "search", email: other, query: "in:inbox", offset: 0 }, "home"),
      ),
    );
    expect(calls.splice(0)).toEqual([
      legacyProfile,
      ["home", legacy.server, "gmail_search_messages"],
    ]);
    owner = other;
    yield* Effect.promise((signal) =>
      expect(use(signal, discoverGmail)).rejects.toMatchObject({ reason: "sign_in" }),
    );
    calls.length = 0;
    const expectSendFailure = (reason: "sign_in" | "delivery_unknown") =>
      Effect.gen(function* () {
        const current = yield* entry.open(bot);
        yield* Effect.promise((signal) =>
          expect(
            current(signal, (client) => callGmail(client, { op: "send", ...message }, "work")),
          ).rejects.toMatchObject({ reason }),
        );
      });
    yield* expectSendFailure("sign_in");
    expect(calls.splice(0)).toEqual(check(work.server));
    owner = email;
    const renamed = "claude.ai Gmail cabba9e0";
    connectors = [{ ...work, server: renamed }, legacy];
    yield* expectSendFailure("delivery_unknown");
    expect(calls.splice(0)).toEqual([...check(renamed), ["work", renamed, "send_message"]]);
    connectors = [{ ...work, id: "replacement" }, legacy];
    yield* expectSendFailure("sign_in");
    expect(calls).toEqual([]);
  }),
);

it.effect("runs a host-only inbox check in the same stdio process that verified the account", () =>
  Effect.gen(function* () {
    const tools = [
      tool("get_profile"),
      tool("search_emails", "query"),
      tool("read_email_thread", "thread_id"),
    ];
    const script = `
      let verified = false;
      require("node:readline").createInterface({input:process.stdin}).on("line",line=>{
        const {id, method, params}=JSON.parse(line);
        if (id===undefined) return;
        let result={};
        if(method==="tools/list") result={tools:${JSON.stringify(tools)}};
        if(method==="tools/call"){
          if(params.name==="gmail_get_profile"){
            verified=true;
            result={structuredContent:{email:"one@example.test"}};
          } else if(verified && params.name==="gmail_search_emails" && params.arguments.query==="in:inbox"){
            result={structuredContent:{emails:[]}};
          } else result={isError:true};
        }
        console.log(JSON.stringify({jsonrpc:"2.0",id,result}));
      });`;
    const transport = {
      type: "stdio",
      command: process.execPath,
      args: ["-e", script],
      env: [],
    } as const;
    const registry = yield* makeSources.pipe(
      Effect.provide(
        Layer.mergeAll(
          ServerSettingsService.layerTest({
            mcpServers: {
              "gmail-work": { enabled: true, transport },
              "gmail-old": { enabled: false, transport },
              notes: { enabled: true, transport },
            },
          }),
          Layer.mock(Store.MatterBotStore)({ list: () => Effect.succeed([]) }),
          Layer.mock(MatterBotConnections)({
            sessionRules: makeBotSessionStamps(),
            list: () => Effect.succeed([]),
          }),
          Layer.mock(ProjectionStoreV2)({}),
          Layer.mock(ProviderSessionManagerV2)({ get: () => Effect.succeedNone }),
        ),
      ),
    );
    const sources = yield* registry.list();
    expect(sources.map((entry) => entry.connector)).toEqual(["gmail-work"]);
    const mail = yield* makeService(sources);
    const { accounts } = yield* mail.discover;
    expect(accounts).toMatchObject([{ email, connector: "gmail-work", maxMode: "read" }]);
    yield* mail.connect(email, accounts[0]!.source);
    yield* mail.access({ email, botId, mode: "read" });
    expect(yield* mail.search(botId, { email, query: "in:inbox" })).toEqual({
      email,
      results: [],
      nextOffset: null,
    });
  }).pipe(Effect.provide(database)),
);
