import * as FileSystem from "effect/FileSystem";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Path from "effect/Path";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import type { MatterBot } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { vi } from "vite-plus/test";
import * as Addons from "../../bots/AddonConfigService.ts";
import * as ServerConfig from "../../config.ts";
import * as Sqlite from "../../persistence/Sqlite.ts";
import * as Settings from "../../serverSettings.ts";
import * as Bots from "../bots/MatterBotService.ts";
import * as BotArtifacts from "../bots/artifacts/MatterBotArtifacts.ts";
import * as BotShares from "../bots/artifacts/MatterBotArtifactShares.ts";
import { renderReaderPage } from "../bots/artifacts/artifactReader.ts";
import * as Publisher from "./ArtifactSharePublisher.ts";
import * as ChatShares from "./MatterChatArtifactShares.ts";
import * as ChatArtifacts from "./MatterChatArtifacts.ts";

const domain = "https://share.example.com";
const secret = "MATTER_ARTIFACT_PUBLISH_SECRET";
const first = { title: "Report", kind: "doc", content: "First" } as const;
const edit = { title: "Report", content: "Second", expectedVersion: 1 };
const snapshot = {
  keys: ["slug/report"],
  revision: { ...first, version: 1, followLatest: false },
  expiresAt: null,
};
const dependencies = (customShareDomain: string | null) =>
  Publisher.layer.pipe(
    Layer.provideMerge([
      Settings.layerTest({ customShareDomain }),
      Layer.sync(FetchHttpClient.Fetch, () =>
        vi.fn<typeof globalThis.fetch>(async () => new Response(null, { status: 204 })),
      ),
      ServerConfig.layerTest(process.cwd(), { prefix: "matter-publish-" }),
      NodeCrypto.layer,
    ]),
    Layer.provideMerge(NodeServices.layer),
  );
const services = Layer.mergeAll(
  ChatArtifacts.layer,
  ChatShares.layer,
  BotArtifacts.layer,
  BotShares.layer,
).pipe(
  Layer.provideMerge([
    Sqlite.layerMemory,
    dependencies(domain),
    // oxlint-disable-next-line t3code/no-mock-soup-in-tests -- isolate the owner's lifecycle from provider sessions
    Layer.mock(Bots.MatterBotService)({ get: (id) => Effect.succeed({ id } as MatterBot) }),
    // oxlint-disable-next-line t3code/no-mock-soup-in-tests -- use a stable enablement stamp for the lifetime of the share
    Layer.mock(Addons.AddonConfigService)({
      manifests: [],
      getEnablement: (id) =>
        Effect.succeed({ id, enabled: true, enablementSource: "user" as const, updatedAt: null }),
    }),
  ]),
);
const endpoint = Effect.gen(function* () {
  vi.stubEnv(secret, " test-secret ");
  const fetch = vi.mocked(yield* FetchHttpClient.Fetch);
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      vi.unstubAllEnvs();
    }),
  );
  const calls = () =>
    fetch.mock.calls.map(([url, init]) => ({
      url,
      method: init?.method,
      headers: init?.headers,
      body: JSON.parse(String(init?.body)) as { keys: string[]; html?: string; csp?: string },
    }));
  return { fetch, calls };
});

it.effect("keeps local sharing when there is no domain", () =>
  Effect.gen(function* () {
    const { fetch } = yield* endpoint;
    const publisher = yield* Publisher.ArtifactSharePublisher;
    yield* publisher.publish(snapshot);
    yield* publisher.unpublish(snapshot.keys);
    expect(fetch).not.toHaveBeenCalled();
  }).pipe(Effect.provide(dependencies(null))),
);

it.effect("discovers file secrets at runtime and prefers the environment", () =>
  Effect.gen(function* () {
    const { fetch, calls } = yield* endpoint;
    const config = yield* ServerConfig.ServerConfig;
    const publisher = yield* Publisher.ArtifactSharePublisher;
    vi.stubEnv(secret, " ");
    yield* publisher.publish(snapshot);
    yield* publisher.unpublish(snapshot.keys);
    expect(fetch).not.toHaveBeenCalled();
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    yield* fs.makeDirectory(config.secretsDir, { recursive: true });
    yield* fs.writeFileString(
      path.join(config.secretsDir, "artifact-publish-secret"),
      " file-secret\n",
    );
    yield* publisher.publish(snapshot);
    vi.stubEnv(secret, " env-secret ");
    yield* publisher.unpublish(["", "slug/report", "slug/report"]);
    const [post, del] = calls();
    expect(post).toMatchObject({
      url: domain + "/_matter/publish",
      method: "POST",
      headers: { Authorization: "Bearer file-secret", "Content-Type": "application/json" },
      body: {
        keys: snapshot.keys,
        expiresAt: null,
        ...(yield* renderReaderPage)(snapshot.revision),
      },
    });
    expect(post?.body.html).toContain(
      '<meta name="robots" content="noindex, nofollow, noarchive, nosnippet">',
    );
    expect(post?.body.csp).toContain("style-src 'sha256-");
    expect(del).toMatchObject({
      method: "DELETE",
      headers: { Authorization: "Bearer env-secret" },
      body: { keys: snapshot.keys },
    });
  }).pipe(Effect.provide(dependencies(domain))),
);

it.effect(
  "replaces chat snapshots, refreshes following links and keeps failed deletes retryable",
  () =>
    Effect.gen(function* () {
      const { fetch, calls } = yield* endpoint;
      const artifacts = yield* ChatArtifacts.MatterChatArtifacts;
      const shares = yield* ChatShares.MatterChatArtifactShares;
      const { id } = yield* artifacts.create("thread", first);
      fetch.mockResolvedValueOnce(new Response(null, { status: 503 }));
      expect((yield* Effect.flip(shares.create("thread", id, { expectedVersion: 1 }))).reason).toBe(
        "storage",
      );
      expect(yield* shares.status("thread", id)).toBeNull();
      const fixed = yield* shares.create("thread", id, { expectedVersion: 1 });
      yield* artifacts.update("thread", id, edit);
      expect(calls()).toHaveLength(2);
      yield* shares.create("thread", id, {
        expectedVersion: 2,
        slug: "report",
        followLatest: true,
        expiresInDays: null,
      });
      yield* artifacts.update("thread", id, { ...edit, expectedVersion: 2, content: "Third" });
      expect(calls().slice(1)).toMatchObject([
        { method: "POST", body: { keys: ["t/" + fixed.token], expiresAt: fixed.expiresAt } },
        { method: "POST", body: { keys: ["slug/report"], expiresAt: null } },
        { method: "DELETE", body: { keys: ["t/" + fixed.token] } },
        { method: "POST", body: { keys: ["slug/report"], html: expect.stringContaining("Third") } },
      ]);
      fetch.mockRejectedValueOnce(new Error("offline"));
      expect((yield* Effect.flip(shares.revoke("thread", id))).reason).toBe("storage");
      expect(yield* shares.status("thread", id)).toMatchObject({ slug: "report" });
      yield* shares.revoke("thread", id);
      expect(yield* shares.status("thread", id)).toBeNull();
      expect(calls().at(-1)).toMatchObject({ method: "DELETE", body: { keys: ["slug/report"] } });
      const next = yield* shares.create("thread", id, { expectedVersion: 3 });
      yield* artifacts.trash("thread", id, 3);
      expect(calls().at(-1)).toMatchObject({
        method: "DELETE",
        body: { keys: ["t/" + next.token] },
      });
    }).pipe(Effect.provide(services)),
);

it.effect(
  "refreshes bot token links for both writers and removes the remote key before trash",
  () =>
    Effect.gen(function* () {
      const { calls, fetch } = yield* endpoint;
      const artifacts = yield* BotArtifacts.MatterBotArtifacts;
      const shares = yield* BotShares.MatterBotArtifactShares;
      const { id } = yield* artifacts.write("bot", first);
      const fixed = yield* shares.create("bot", id, { expectedVersion: 1, slug: "report" });
      const link = yield* shares.create("bot", id, { expectedVersion: 1, followLatest: true });
      const keys = ["bot/" + link.token];
      yield* artifacts.write("bot", { ...edit, artifactId: id });
      yield* artifacts.writeAsOperator("bot", {
        ...edit,
        artifactId: id,
        expectedVersion: 2,
        content: "Third",
      });
      expect(calls()).toMatchObject([
        { method: "POST", body: { keys: ["slug/report"], expiresAt: fixed.expiresAt } },
        { method: "POST", body: { keys } },
        { method: "DELETE", body: { keys: ["slug/report"] } },
        { method: "POST", body: { keys, html: expect.stringContaining("Second") } },
        { method: "POST", body: { keys, html: expect.stringContaining("Third") } },
      ]);
      fetch.mockResolvedValueOnce(new Response(null, { status: 500 }));
      expect((yield* Effect.flip(artifacts.trash("bot", id, 3))).reason).toBe("storage");
      expect(yield* shares.status("bot", id)).toMatchObject({ version: 3 });
      yield* artifacts.trash("bot", id, 3);
      expect(calls().at(-1)).toMatchObject({ method: "DELETE", body: { keys } });
    }).pipe(Effect.provide(services)),
);
