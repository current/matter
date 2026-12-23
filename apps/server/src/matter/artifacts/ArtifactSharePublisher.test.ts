import * as FileSystem from "effect/FileSystem";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Path from "effect/Path";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import type { MatterBot } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";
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

it.effect("refreshes only active chat links and keeps a failed refresh retryable in place", () =>
  Effect.gen(function* () {
    const { fetch, calls } = yield* endpoint;
    const artifacts = yield* ChatArtifacts.MatterChatArtifacts;
    const shares = yield* ChatShares.MatterChatArtifactShares;
    const { id } = yield* artifacts.create("thread", first);
    const update = (expectedVersion: number) =>
      artifacts.update("thread", id, {
        ...edit,
        expectedVersion,
        content: `Revision ${expectedVersion + 1}`,
      });
    yield* update(1);
    expect(fetch).not.toHaveBeenCalled();
    const { token: _token, ...link } = yield* shares.create("thread", id, {
      expectedVersion: 2,
      slug: "report",
    });
    const sql = yield* SqlClient.SqlClient;
    yield* sql`UPDATE matter_chat_artifact_shares SET follow_latest=0 WHERE artifact_id=${id}`;
    yield* update(2);
    expect(calls()).toMatchObject(
      ["Revision 2", "Revision 3"].map((content) => ({
        method: "POST",
        body: {
          keys: ["slug/report"],
          expiresAt: link.expiresAt,
          html: expect.stringContaining(content),
        },
      })),
    );
    expect(yield* shares.status("thread", id)).toMatchObject({ ...link, version: 3 });
    fetch.mockRejectedValueOnce(new Error("offline"));
    expect((yield* update(3)).version).toBe(4);
    expect((yield* artifacts.read("thread", id)).content).toBe("Revision 4");
    expect((yield* shares.status("thread", id))?.version).toBe(3);
    yield* shares.refresh("thread", id, 4);
    expect(calls().at(-1)).toMatchObject({
      method: "POST",
      body: {
        keys: ["slug/report"],
        expiresAt: link.expiresAt,
        html: expect.stringContaining("Revision 4"),
      },
    });
    expect(yield* shares.status("thread", id)).toMatchObject({ ...link, version: 4 });
    yield* shares.revoke("thread", id);
    fetch.mockClear();
    yield* update(4);
    expect((yield* Effect.flip(shares.refresh("thread", id, 5))).reason).toBe("not_found");
    expect(fetch).not.toHaveBeenCalled();
    yield* shares.create("thread", id, { expectedVersion: 5, expiresInDays: 1 });
    yield* TestClock.adjust("1 day");
    fetch.mockClear();
    yield* update(5);
    expect(fetch).not.toHaveBeenCalled();
  }).pipe(Effect.provide(services)),
);

it.effect("keeps links working that were saved before their tokens were hashed", () =>
  Effect.gen(function* () {
    const { calls } = yield* endpoint;
    const sql = yield* SqlClient.SqlClient;
    const artifacts = yield* ChatArtifacts.MatterChatArtifacts;
    const shares = yield* ChatShares.MatterChatArtifactShares;
    const { id } = yield* artifacts.create("thread", first);
    const { token } = yield* shares.create("thread", id, { expectedVersion: 1 });
    const saved = sql<{ token: string }>`SELECT token FROM matter_chat_artifact_shares`;
    expect((yield* saved)[0]?.token).not.toContain(token);
    yield* sql`UPDATE matter_chat_artifact_shares SET token=${token},publish_key=NULL`;
    // The next launch.
    yield* Layer.build(Layer.fresh(ChatArtifacts.layer));
    expect((yield* saved)[0]?.token).not.toContain(token);
    expect((yield* shares.resolve(token, false)).content).toBe("First");
    yield* shares.revoke("thread", id);
    expect(calls().at(-1)).toMatchObject({ method: "DELETE", body: { keys: ["t/" + token] } });
  }).pipe(Effect.scoped, Effect.provide(services)),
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
      const initial = yield* shares.create("thread", id, { expectedVersion: 1 });
      yield* artifacts.update("thread", id, edit);
      yield* shares.create("thread", id, {
        expectedVersion: 2,
        slug: "report",
        followLatest: true,
        expiresInDays: null,
      });
      yield* artifacts.update("thread", id, { ...edit, expectedVersion: 2, content: "Third" });
      expect(calls().slice(1)).toMatchObject([
        { method: "POST", body: { keys: ["t/" + initial.token], expiresAt: initial.expiresAt } },
        {
          method: "POST",
          body: {
            keys: ["t/" + initial.token],
            expiresAt: initial.expiresAt,
            html: expect.stringContaining("Second"),
          },
        },
        { method: "POST", body: { keys: ["slug/report"], expiresAt: null } },
        { method: "DELETE", body: { keys: ["t/" + initial.token] } },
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
      const link = yield* shares.create("bot", id, { expectedVersion: 1 });
      const keys = ["bot/" + link.token];
      const sql = yield* SqlClient.SqlClient;
      yield* sql`UPDATE matter_bot_artifact_shares SET follow_latest_hash=NULL WHERE artifact_id=${id}`;
      yield* artifacts.write("bot", { ...edit, artifactId: id });
      fetch.mockResolvedValueOnce(new Response(null, { status: 503 }));
      yield* artifacts.writeAsOperator("bot", {
        ...edit,
        artifactId: id,
        expectedVersion: 2,
        content: "Third",
      });
      expect(yield* shares.status("bot", id)).toMatchObject({ version: 2 });
      yield* shares.refresh("bot", id, 3);
      expect(calls()).toMatchObject([
        { method: "POST", body: { keys: ["slug/report"], expiresAt: fixed.expiresAt } },
        { method: "POST", body: { keys } },
        { method: "DELETE", body: { keys: ["slug/report"] } },
        { method: "POST", body: { keys, html: expect.stringContaining("Second") } },
        { method: "POST", body: { keys, html: expect.stringContaining("Third") } },
        {
          method: "POST",
          body: { keys, expiresAt: link.expiresAt, html: expect.stringContaining("Third") },
        },
      ]);
      fetch.mockResolvedValueOnce(new Response(null, { status: 500 }));
      expect((yield* Effect.flip(artifacts.trash("bot", id, 3))).reason).toBe("storage");
      expect(yield* shares.status("bot", id)).toMatchObject({ version: 3 });
      yield* artifacts.trash("bot", id, 3);
      expect(calls().at(-1)).toMatchObject({ method: "DELETE", body: { keys } });
    }).pipe(Effect.provide(services)),
);

it.effect(
  "validates ui artifacts on write and publishes a self-contained light/dark interactive share page",
  () =>
    Effect.gen(function* () {
      const { calls } = yield* endpoint;
      const artifacts = yield* ChatArtifacts.MatterChatArtifacts;
      const shares = yield* ChatShares.MatterChatArtifactShares;

      const badJson = yield* Effect.flip(
        artifacts.create("thread", { title: "Broken", kind: "ui", content: "{not-json" }),
      );
      expect(badJson.reason).toBe("invalid_request");

      const badUrl = yield* Effect.flip(
        artifacts.create("thread", {
          title: "Unsafe Link",
          kind: "ui",
          content: JSON.stringify({
            root: "l",
            elements: {
              l: {
                type: "Link",
                props: { label: "Click", href: "javascript:alert(1)" },
                children: [],
              },
            },
          }),
        }),
      );
      expect(badUrl.reason).toBe("invalid_request");

      const validSpec = JSON.stringify({
        root: "page",
        state: { search: "" },
        elements: {
          page: {
            type: "Page",
            props: { title: "Launch Scorecard", subtitle: "Q4 telemetry" },
            children: ["kpi", "link"],
          },
          kpi: {
            type: "Metric",
            props: { label: "Uptime", value: "99.98%", delta: "+0.03%", trend: "up" },
            children: [],
          },
          link: {
            type: "Link",
            props: { label: "Status", href: "https://status.example.com" },
            children: [],
          },
        },
      });
      const created = yield* artifacts.create("thread", {
        title: "Launch Scorecard",
        kind: "ui",
        content: validSpec,
      });
      expect(created.kind).toBe("ui");

      yield* shares.create("thread", created.id, { expectedVersion: 1, slug: "scorecard" });
      const published = calls().at(-1);
      expect(published?.method).toBe("POST");
      expect(published?.body.keys).toEqual(["slug/scorecard"]);
      expect(published?.body.html).toContain('id="matter-ui-spec"');
      expect(published?.body.html).toContain('id="matter-ui-root"');
      expect(published?.body.html).toContain("prefers-color-scheme:dark");
      expect(published?.body.html).toContain("Launch Scorecard v1.json");
      expect(published?.body.html).toContain("Launch Scorecard");
      expect(published?.body.csp).toContain("default-src 'none'");
      expect(published?.body.csp).toContain("script-src 'sha256-");
      expect(published?.body.csp).toContain("style-src 'sha256-");
    }).pipe(Effect.provide(services)),
);

it.effect("takes a deleted chat's pages down, including a page its subagent shared", () =>
  Effect.gen(function* () {
    const { fetch, calls } = yield* endpoint;
    const sql = yield* SqlClient.SqlClient;
    const artifacts = yield* ChatArtifacts.MatterChatArtifacts;
    const shares = yield* ChatShares.MatterChatArtifactShares;
    const thread = (id: string, payload: object) =>
      sql`INSERT INTO orchestration_v2_projection_threads (thread_id,project_id,title,default_provider,
        provider_instance_id,runtime_mode,interaction_mode,created_at,updated_at,payload_json)
        VALUES(${id},'p','t','codex','codex','full-access','default','','',${JSON.stringify(payload)})`;
    yield* thread("chat", {});
    yield* thread("child", {
      lineage: { parentThreadId: "chat", relationshipToParent: "subagent" },
    });
    yield* thread("kept", {});
    yield* thread("guest", { guestShare: { id: "one", expiresAt: null } });
    yield* thread("ended", { guestShare: { id: "two", expiresAt: "1969-01-01T00:00:00.000Z" } });
    const share = (threadId: string, slug: string) =>
      artifacts
        .create(threadId, first)
        .pipe(
          Effect.flatMap(({ id }) => shares.create(threadId, id, { expectedVersion: 1, slug })),
        );
    yield* share("chat", "gone");
    yield* share("child", "gone-too");
    yield* share("kept", "kept");
    expect(new Set(yield* shares.linkedChats())).toEqual(
      new Set(["chat", "child", "kept", "guest"]),
    );

    yield* sql`UPDATE orchestration_v2_projection_threads SET deleted_at='now' WHERE thread_id='chat'`;
    for (const slug of ["gone", "gone-too"])
      expect(yield* Effect.flip(shares.resolve(slug, true))).toMatchObject({ reason: "not_found" });
    expect(yield* shares.resolve("kept", true)).toMatchObject({ title: "Report" });

    fetch.mockResolvedValueOnce(new Response(null, { status: 503 }));
    yield* Effect.flip(shares.revokeDeletedChats());
    yield* shares.revokeDeletedChats();
    expect(calls().at(-1)).toMatchObject({
      method: "DELETE",
      body: { keys: ["slug/gone", "slug/gone-too"] },
    });
    const sent = calls().length;
    yield* shares.revokeDeletedChats();
    expect(calls()).toHaveLength(sent);
    expect(new Set(yield* shares.linkedChats())).toEqual(new Set(["kept", "guest"]));

    expect(yield* shares.purgeDeletedChats()).toEqual(new Set(["chat"]));
    expect((yield* artifacts.list()).map((artifact) => artifact.threadId).toSorted()).toEqual([
      "child",
      "kept",
    ]);
    expect(yield* sql`SELECT DISTINCT artifact_id FROM matter_chat_artifact_versions`).toHaveLength(
      2,
    );
  }).pipe(Effect.provide(services)),
);
