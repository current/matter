import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { EnvironmentId, type MatterBot } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import { afterAll, beforeAll } from "vite-plus/test";
import {
  type ShareService,
  startShareService,
} from "../../../../../infra/share/testkit/shareService.ts";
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
import * as HostedPages from "./HostedPages.ts";
import * as ChatArtifacts from "./MatterChatArtifacts.ts";
import * as ChatShares from "./MatterChatArtifactShares.ts";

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
  readonly retired = new Set<string>();
  readonly fetch: typeof globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    if (url.origin === relay) {
      const { cloudUserId } = (await new Response(init?.body).json()) as { cloudUserId: string };
      return Response.json(await service.vouch(cloudUserId, environmentId, this.key));
    }
    if (this.down) throw new TypeError("network is down");
    if (init?.method === "PUT") this.uploads++;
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
