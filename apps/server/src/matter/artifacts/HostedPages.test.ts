import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as NodeWorkerThreads from "node:worker_threads";
import { expect, it } from "@effect/vitest";
import { AuthSessionId, EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { MATTER_ARTIFACT_SHARES_PATH } from "@t3tools/contracts/matterChatArtifacts";
import type { MatterBot } from "@t3tools/contracts/matterNativeBots";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import * as Tracer from "effect/Tracer";
import { afterAll, beforeAll, vi } from "vite-plus/test";
import {
  type ShareService,
  startShareService,
} from "../../../../../infra/share/testkit/shareService.ts";
import * as Auth from "../../auth/EnvironmentAuth.ts";
import * as ServerSecretStore from "../../auth/ServerSecretStore.ts";
import * as Addons from "../../bots/AddonConfigService.ts";
import * as Cloud from "../../cloud/config.ts";
import { getOrCreateEnvironmentKeyPairFromSecretStore } from "../../cloud/environmentKeys.ts";
import * as ServerConfig from "../../config.ts";
import * as ServerEnvironment from "../../environment/ServerEnvironment.ts";
import * as Sqlite from "../../persistence/Sqlite.ts";
import * as Settings from "../../serverSettings.ts";
import * as Bots from "../bots/MatterBotService.ts";
import { MatterBotError } from "../bots/MatterBotStore.ts";
import * as BotArtifacts from "../bots/artifacts/MatterBotArtifacts.ts";
import * as BotShares from "../bots/artifacts/MatterBotArtifactShares.ts";
import * as Publisher from "./ArtifactSharePublisher.ts";
import * as SharesHttp from "./artifactSharesHttp.ts";
import * as HostedPages from "./HostedPages.ts";
import * as ChatArtifacts from "./MatterChatArtifacts.ts";
import * as ChatShares from "./MatterChatArtifactShares.ts";
import { prepareWithin } from "./readerPage.ts";

const relay = "https://relay.example.test";
const environmentId = EnvironmentId.make("env-hosted");
const doc = { title: "Report", kind: "doc", content: "First words" } as const;

let service: ShareService;
beforeAll(async () => {
  service = await startShareService();
});
afterAll(() => service.close());

/** The network between this computer, the relay and the page host; `down` cuts the page host off. */
class Network {
  down = false;
  uploads = 0;
  /** Pages the host refuses to end. */
  readonly refused = new Set<string>();
  readonly retired = new Set<string>();
  readonly fetch: typeof globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    if (url.origin === relay) {
      const { cloudUserId } = (await new Response(init?.body).json()) as { cloudUserId: string };
      return Response.json(await service.vouch(cloudUserId, environmentId, this.key));
    }
    if (this.down) throw new TypeError("network is down");
    if (init?.method === "PUT") this.uploads++;
    if (init?.method === "DELETE" && [...this.refused].some((id) => url.pathname.endsWith(id)))
      return Response.json({ error: "not_yours" }, { status: 403 });
    // oxlint-disable-next-line effecttsgo/global-fetch -- this is the fetch the HTTP client is given
    return fetch(input, init);
  };
  key = "";
}

const setup = (network: Network) =>
  Layer.mergeAll(ChatArtifacts.layer, ChatShares.layer, BotArtifacts.layer, BotShares.layer).pipe(
    Layer.provideMerge(Publisher.layer),
    Layer.provideMerge(HostedPages.layer),
    Layer.provideMerge([
      Sqlite.layerMemory,
      Settings.layerTest({}),
      ServerSecretStore.layer,
      FetchHttpClient.layer,
      Layer.sync(HostedPages.ShareHostOrigin, () => service.origin),
      // oxlint-disable-next-line t3code/no-mock-soup-in-tests -- only the environment's ID matters here
      Layer.mock(ServerEnvironment.ServerEnvironment)({
        getEnvironmentId: Effect.succeed(environmentId),
      }),
      // oxlint-disable-next-line t3code/no-mock-soup-in-tests -- a bot identity without a running provider
      Layer.mock(Bots.MatterBotService)({
        get: (id) =>
          network.retired.has(id)
            ? Effect.fail(new MatterBotError({ reason: "not_found" }))
            : Effect.succeed({ id } as MatterBot),
      }),
      // oxlint-disable-next-line t3code/no-mock-soup-in-tests -- a stable enablement stamp for the share
      Layer.mock(Addons.AddonConfigService)({
        manifests: [],
        getEnablement: (id) =>
          Effect.succeed({ id, enabled: true, enablementSource: "user" as const, updatedAt: null }),
      }),
    ]),
    Layer.provideMerge([
      Layer.succeed(FetchHttpClient.Fetch, network.fetch),
      ServerConfig.layerTest(process.cwd(), { prefix: "matter-hosted-" }),
      NodeCrypto.layer,
    ]),
    Layer.provideMerge(NodeServices.layer),
  );

const signIn = Effect.fnUntraced(function* (account: string, network: Network) {
  const secrets = yield* ServerSecretStore.ServerSecretStore;
  const put = (name: string, value: string) => secrets.set(name, new TextEncoder().encode(value));
  yield* put(Cloud.RELAY_URL_SECRET, relay);
  yield* put(Cloud.RELAY_ENVIRONMENT_CREDENTIAL_SECRET, "credential");
  yield* put(Cloud.CLOUD_LINKED_USER_ID, account);
  network.key = (yield* getOrCreateEnvironmentKeyPairFromSecretStore(secrets)).publicKey;
});
async function open(url: string) {
  const response = await service.open(new URL(url).pathname);
  return { status: response.status, text: await response.text() };
}
const page = (url: string | null) => Effect.promise(() => open(url!));
const idOf = (url: string | null | undefined) => url!.slice(-26);

it("reads a page whole when it has the time, and else shows its source", async () => {
  const read = async (kind: "doc" | "html", content: string, limit?: number) => {
    const page = { kind, title: "Report", content, version: 1, followLatest: true };
    return (await prepareWithin(page, limit)).view;
  };
  const row = "| Item | 12 | open | 2026-01-01 | some words |\n";
  const readTable = async (rows: number) => {
    const table = `| a | b | c | d | e |\n|---|---|---|---|---|\n${row.repeat(rows)}`;
    const view = await read("doc", table, Number.POSITIVE_INFINITY);
    expect(view.type === "doc" && view.body.split("<tr>").length).toBe(rows + 2);
  };
  const readSlow = async (word: string) => {
    // This would take minutes on any computer, and nothing else here waits for it.
    let beats = 0;
    // oxlint-disable-next-line effecttsgo/global-timers -- The event loop itself is what is measured.
    const beat = setInterval(() => beats++, 5);
    const view = await read("doc", `*${word}_ `.repeat(60_000), 500);
    clearInterval(beat);
    expect(beats).toBeGreaterThan(0);
    expect(view.type === "doc" && view.body.startsWith(`<pre><code>*${word}_ `)).toBe(true);
  };
  await readTable(2_000);
  await readSlow("a");
  // Each paragraph opens every tag left open before it, which is more than fits in memory.
  const nested = Array.from({ length: 5_000 }, (_, id) => `<p><b id=${id}>`).join("");
  expect((await read("html", nested)).type).toBe("source");

  // Node before 22.19 can't say how long a thread has worked.
  const thread = NodeWorkerThreads.Worker.prototype;
  const { cpuUsage } = thread;
  const terminate = vi.spyOn(thread, "terminate");
  Object.assign(thread, { cpuUsage: undefined });
  try {
    await readTable(100);
    expect(terminate).not.toHaveBeenCalled();
    await readSlow("b");
    expect(terminate).toHaveBeenCalled();
  } finally {
    Object.assign(thread, { cpuUsage });
    terminate.mockRestore();
  }
});

it.live("uploads a chat's page only when asked, and keeps its address through edits", () => {
  const network = new Network();
  return Effect.gen(function* () {
    const artifacts = yield* ChatArtifacts.MatterChatArtifacts;
    const shares = yield* ChatShares.MatterChatArtifactShares;
    const { id } = yield* artifacts.create("thread", doc);
    const ask = { expectedVersion: 1, host: "matter", slug: "report" } as const;
    expect((yield* Effect.flip(shares.create("thread", id, ask))).reason).toBe("share_sign_in");
    yield* signIn("owner", network);
    // A request that doesn't name the page host never reaches it, whatever the setting says.
    yield* shares.create("thread", id, { expectedVersion: 1 });
    yield* artifacts.update("thread", id, {
      title: doc.title,
      content: "Draft",
      expectedVersion: 1,
    });
    expect(network.uploads).toBe(0);

    const { hostedUrl, token } = yield* shares.create("thread", id, { ...ask, expectedVersion: 2 });
    expect(token).toBe("");
    expect(hostedUrl).toMatch(new RegExp(`^${service.origin}/report-[a-z2-7]{26}$`));
    expect((yield* page(hostedUrl)).text).toContain("Draft");
    yield* artifacts.update("thread", id, {
      title: doc.title,
      content: "Edited",
      expectedVersion: 2,
    });
    expect((yield* page(hostedUrl)).text).toContain("Edited");
    const renamed = yield* shares.create("thread", id, {
      expectedVersion: 3,
      host: "matter",
      slug: "results",
    });
    expect((yield* page(hostedUrl)).status).toBe(404);
    expect((yield* page(renamed.hostedUrl)).text).toContain("Edited");
    yield* artifacts.trash("thread", id);
    expect((yield* page(renamed.hostedUrl)).status).toBe(404);
  }).pipe(Effect.provide(setup(network)));
});

it.live("says a link is up or ended only once the page host agrees, and catches up later", () => {
  const network = new Network();
  return Effect.gen(function* () {
    yield* signIn("traveller", network);
    const artifacts = yield* ChatArtifacts.MatterChatArtifacts;
    const shares = yield* ChatShares.MatterChatArtifactShares;
    const { id } = yield* artifacts.create("thread", doc);
    const ask = { expectedVersion: 1, host: "matter" } as const;
    network.down = true;
    const failed = yield* Effect.flip(shares.create("thread", id, ask));
    expect(failed.reason).toBe("share_unreachable");
    expect(yield* shares.status("thread", id)).toBeNull();
    network.down = false;
    const { hostedUrl } = yield* shares.create("thread", id, ask);

    network.down = true;
    yield* artifacts.update("thread", id, {
      title: doc.title,
      content: "Later",
      expectedVersion: 1,
    });
    expect((yield* Effect.flip(shares.revoke("thread", id))).reason).toBe("share_unreachable");
    expect(yield* shares.status("thread", id)).toMatchObject({ hostedUrl, version: 1 });
    network.down = false;
    yield* shares.reconcileHosted();
    expect((yield* page(hostedUrl)).text).toContain("Later");

    // Signed out, it can still be ended.
    const secrets = yield* ServerSecretStore.ServerSecretStore;
    yield* secrets.remove(Cloud.CLOUD_LINKED_USER_ID);
    yield* shares.revoke("thread", id);
    expect((yield* page(hostedUrl)).status).toBe(404);
  }).pipe(Effect.provide(setup(network)));
});

it.live("takes down pages whose link is gone here: a retired bot's, or a lost row's", () => {
  const network = new Network();
  return Effect.gen(function* () {
    yield* signIn("operator", network);
    const sql = yield* SqlClient.SqlClient;
    const artifacts = yield* ChatArtifacts.MatterChatArtifacts;
    const shares = yield* ChatShares.MatterChatArtifactShares;
    const botArtifacts = yield* BotArtifacts.MatterBotArtifacts;
    const botShares = yield* BotShares.MatterBotArtifactShares;
    const ask = { expectedVersion: 1, host: "matter" } as const;
    const kept = yield* artifacts.create("thread", doc);
    const lost = yield* artifacts.create("thread", doc);
    const own = yield* botArtifacts.writeAsOperator("bot", doc);
    const keptUrl = (yield* shares.create("thread", kept.id, ask)).hostedUrl;
    const lostUrl = (yield* shares.create("thread", lost.id, ask)).hostedUrl;
    const botUrl = (yield* botShares.create("bot", own.id, ask)).url!;
    yield* shares.reconcileHosted();
    expect((yield* page(botUrl)).text).toContain("First words");
    expect((yield* botShares.status("bot", own.id))?.url).toBe(botUrl);

    yield* sql`DELETE FROM matter_chat_artifact_shares WHERE artifact_id=${lost.id}`;
    network.retired.add("bot");
    yield* shares.reconcileHosted();
    expect((yield* page(lostUrl)).status).toBe(404);
    expect((yield* page(botUrl)).status).toBe(404);
    expect((yield* page(keptUrl)).status).toBe(200);
  }).pipe(Effect.provide(setup(network)));
});

it.live(
  "lets go of a link that was stopped from another computer, whatever is edited later",
  () => {
    const network = new Network();
    return Effect.gen(function* () {
      yield* signIn("two-computers", network);
      const laptop = service.computer("two-computers", "laptop");
      const stopThere = (url: string | null) =>
        Effect.promise(async () =>
          expect((await laptop.send("DELETE", `/v1/pages/${idOf(url)}`)).status).toBe(200),
        );
      const artifacts = yield* ChatArtifacts.MatterChatArtifacts;
      const shares = yield* ChatShares.MatterChatArtifactShares;
      const botArtifacts = yield* BotArtifacts.MatterBotArtifacts;
      const botShares = yield* BotShares.MatterBotArtifactShares;
      const ask = { host: "matter", slug: "report" } as const;
      const edit = { title: doc.title, content: "Later words" };

      const { id } = yield* artifacts.create("thread", doc);
      const own = yield* botArtifacts.writeAsOperator("bot", doc);
      const { hostedUrl } = yield* shares.create("thread", id, { ...ask, expectedVersion: 1 });
      const botUrl = (yield* botShares.create("bot", own.id, { ...ask, expectedVersion: 1 })).url!;
      yield* stopThere(hostedUrl);
      yield* stopThere(botUrl);
      yield* artifacts.update("thread", id, { ...edit, expectedVersion: 1 });
      yield* botArtifacts.writeAsOperator("bot", {
        ...edit,
        artifactId: own.id,
        expectedVersion: 1,
      });
      yield* shares.reconcileHosted();
      for (const url of [hostedUrl, botUrl]) expect((yield* page(url)).status).toBe(404);
      expect(yield* shares.status("thread", id)).toBeNull();
      expect(yield* botShares.status("bot", own.id)).toBeNull();

      // Shared again under the same name, before this computer heard that the link was stopped.
      const again = yield* shares.create("thread", id, { ...ask, expectedVersion: 2 });
      yield* stopThere(again.hostedUrl);
      const last = yield* shares.create("thread", id, { ...ask, expectedVersion: 2 });
      expect((yield* page(last.hostedUrl)).text).toContain("Later words");
      expect((yield* page(again.hostedUrl)).status).toBe(404);
    }).pipe(Effect.provide(setup(network)));
  },
);

it.live("takes down and updates the other pages when the host refuses one", () => {
  const network = new Network();
  return Effect.gen(function* () {
    yield* signIn("one-refused", network);
    const sql = yield* SqlClient.SqlClient;
    const artifacts = yield* ChatArtifacts.MatterChatArtifacts;
    const shares = yield* ChatShares.MatterChatArtifactShares;
    const ask = { expectedVersion: 1, host: "matter" } as const;
    const made = [];
    for (let count = 0; count < 3; count++) {
      const { id } = yield* artifacts.create("thread", doc);
      made.push({ id, url: (yield* shares.create("thread", id, ask)).hostedUrl });
    }
    const [refused, other, edited] = made as [(typeof made)[0], (typeof made)[0], (typeof made)[0]];
    network.down = true;
    yield* artifacts.update("thread", edited.id, {
      title: doc.title,
      content: "Edited",
      expectedVersion: 1,
    });
    network.down = false;
    network.refused.add(idOf(refused.url));
    yield* sql`DELETE FROM matter_chat_artifact_shares WHERE artifact_id!=${edited.id}`;
    expect((yield* Effect.flip(shares.reconcileHosted())).reason).toBe("share_sign_in");
    expect((yield* page(other.url)).status).toBe(404);
    expect((yield* page(edited.url)).text).toContain("Edited");
    network.refused.clear();
    yield* shares.reconcileHosted();
    expect((yield* page(refused.url)).status).toBe(404);
  }).pipe(Effect.provide(setup(network)));
});

it.live("shows and stops the account's other pages only for whoever manages access", () => {
  const network = new Network();
  return Effect.gen(function* () {
    yield* signIn("scoped", network);
    const shares = yield* ChatShares.MatterChatArtifactShares;
    const artifacts = yield* ChatArtifacts.MatterChatArtifacts;
    const { id } = yield* artifacts.create("thread", doc);
    const { hostedUrl } = yield* shares.create("thread", id, {
      expectedVersion: 1,
      host: "matter",
    });
    const elsewhere = service.newId();
    yield* Effect.promise(() => service.computer("scoped", "laptop").publish(elsewhere));

    const { handler, dispose } = HttpRouter.toWebHandler(
      SharesHttp.layer.pipe(
        Layer.provideMerge(
          // oxlint-disable-next-line t3code/no-mock-soup-in-tests -- two principals without an auth server
          Layer.mock(Auth.EnvironmentAuth)({
            authenticateHttpRequest: ({ headers }) =>
              Effect.succeed({
                sessionId: AuthSessionId.make("test"),
                subject: "test",
                method: "bearer-access-token" as const,
                scopes: [
                  "orchestration:operate" as const,
                  "orchestration:read" as const,
                  ...(headers.authorization === "manager" ? ["access:write" as const] : []),
                ],
              }),
          }),
        ),
        Layer.provide(
          Layer.succeedContext(yield* Effect.context<Layer.Success<ReturnType<typeof setup>>>()),
        ),
      ),
      { disableLogger: true },
    );
    yield* Effect.addFinalizer(() => Effect.promise(dispose));
    const send = (method: string, query: string, authorization: string) =>
      Effect.promise(async () => {
        const url = `https://app.example.test${MATTER_ARTIFACT_SHARES_PATH}${query}`;
        const response = await handler(new Request(url, { method, headers: { authorization } }));
        return { status: response.status, text: await response.text() };
      });
    const other = `page:${elsewhere}`;
    expect((yield* send("GET", "", "manager")).text).toContain(other);
    const seen = yield* send("GET", "", "operator");
    expect(seen.text).toContain(`chat:${id}`);
    expect(seen.text).not.toContain(elsewhere);
    expect((yield* send("DELETE", `?key=${other}`, "operator")).status).toBe(403);
    // Stops what the list showed them, which is this computer's.
    expect((yield* send("DELETE", "?all=true", "operator")).status).toBe(200);
    expect((yield* page(hostedUrl)).status).toBe(404);
    expect((yield* Effect.promise(() => service.open(`/${elsewhere}`))).status).toBe(200);
    expect((yield* send("DELETE", "?all=true", "manager")).status).toBe(200);
    expect((yield* Effect.promise(() => service.open(`/${elsewhere}`))).status).toBe(404);
  }).pipe(Effect.scoped, Effect.provide(setup(network)));
});

it.live("keeps page addresses out of traces, also when a request fails", () => {
  const network = new Network();
  const spans: Tracer.NativeSpan[] = [];
  const tracer = Tracer.make({
    span: (options) => {
      const span = new Tracer.NativeSpan(options);
      spans.push(span);
      return span;
    },
  });
  return Effect.gen(function* () {
    yield* signIn("traced", network);
    const artifacts = yield* ChatArtifacts.MatterChatArtifacts;
    const shares = yield* ChatShares.MatterChatArtifactShares;
    const { id } = yield* artifacts.create("thread", doc);
    const { hostedUrl } = yield* shares.create("thread", id, {
      expectedVersion: 1,
      host: "matter",
    });
    network.down = true;
    const failure = yield* Effect.flip(shares.revoke("thread", id));
    network.down = false;
    yield* shares.revoke("thread", id);
    const written = spans.map(({ name, attributes, events, status }) =>
      [
        name,
        ...attributes.values(),
        JSON.stringify(events, (_, value) => (typeof value === "bigint" ? "" : value)),
        status._tag === "Ended" && status.exit._tag === "Failure"
          ? Cause.pretty(status.exit.cause)
          : "",
      ].join(" "),
    );
    written.push(Cause.pretty(Cause.fail(failure)));
    expect(spans.map(({ name }) => name)).toContain("HostedPages.end");
    for (const text of written) expect(text).not.toContain(idOf(hostedUrl));
  }).pipe(Effect.withTracer(tracer), Effect.provide(setup(network)));
});
