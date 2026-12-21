import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpEffect from "effect/http/HttpEffect";

import * as PGliteRelayDb from "../../testkit/PGliteRelayDb.ts";
import * as IdentityProvider from "../auth/IdentityProvider.ts";
import * as RelayConfiguration from "../Config.ts";
import * as Provider from "../environments/ManagedEndpointProvider.ts";
import { makeHttpEffect, maxTunnelsPerUser } from "../standalone.ts";
import * as CloudflareDirect from "./cloudflareDirect.ts";
import * as LocalHookInbox from "./localHookInbox.ts";
import * as StandaloneKeys from "./standaloneKeys.ts";

const cloudflare = CloudflareDirect.layer({
  apiToken: Redacted.make("test-token"),
  accountId: "account",
  zoneId: "zone",
});

describe("Standalone Matter Connect", () => {
  it.effect("defaults to 100 tunnels per user and accepts only positive integer limits", () =>
    Effect.gen(function* () {
      const read = (env: Record<string, string>) =>
        maxTunnelsPerUser.parse(ConfigProvider.fromUnknown(env));
      expect(yield* read({})).toBe(100);
      expect(yield* read({ RELAY_MAX_TUNNELS_PER_USER: "1" })).toBe(1);
      for (const value of ["0", "-1", "1.5", "invalid"]) {
        expect(yield* Effect.isFailure(read({ RELAY_MAX_TUNNELS_PER_USER: value }))).toBe(true);
      }
    }),
  );

  it.effect("serves health from migrated Postgres with persistent signing material", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const directory = yield* fs.makeTempDirectoryScoped();
      const keys = yield* StandaloneKeys.load(directory);
      const restored = yield* StandaloneKeys.load(directory);
      expect(restored.cloudMintPublicKey).toBe(keys.cloudMintPublicKey);
      expect(Redacted.value(restored.cloudMintPrivateKey)).toBe(
        Redacted.value(keys.cloudMintPrivateKey),
      );
      expect(Redacted.value(restored.apnsDeliveryJobSigningSecret)).toBe(
        Redacted.value(keys.apnsDeliveryJobSigningSecret),
      );
      for (const file of ["cloud-mint.pem", "apns-job-secret"]) {
        expect((yield* fs.stat(`${directory}/${file}`)).mode & 0o777).toBe(0o600);
      }
      const db = yield* PGliteRelayDb.makePgliteRelayDb;
      const issuer = "https://relay.example.test";
      const boundaries = Layer.mergeAll(
        cloudflare,
        Layer.succeed(IdentityProvider.IdentityProvider, {
          verifySessionToken: () => Effect.succeed({ sub: "test" }),
          verifyOAuthToken: () => Effect.succeed({ sub: "test" }),
          getUserEmails: () => Effect.succeed({ primaryEmail: null, verifiedEmails: [] }),
        }),
        RelayConfiguration.layer({
          ...restored,
          relayIssuer: issuer,
          apns: null,
          clerkJwtAudience: "test",
          clerkPublishableKey: "test",
          clerkSecretKey: Redacted.make("test"),
          managedEndpointBaseDomain: "example.test",
          managedEndpointNamespace: "matter",
          managedEndpointCleanupMode: "enabled",
        }),
        FetchHttpClient.layer,
      ).pipe(Layer.provideMerge(db.layer));
      const context = yield* Layer.build(boundaries);
      const handle = yield* makeHttpEffect(directory).pipe(Effect.provide(context));
      const handler = HttpEffect.toWebHandler(handle.pipe(Effect.provide(context)));
      const response = yield* Effect.promise(() => handler(new Request(`${issuer}/health`)));
      expect(response.status).toBe(200);
      expect(yield* Effect.promise(() => response.json())).toEqual({ ok: true, service: "relay" });
    }).pipe(
      Effect.provideService(FetchHttpClient.Fetch, async () =>
        Response.json({ success: true, result: [] }),
      ),
      Effect.provide(NodeServices.layer),
    ),
  );

  it.effect("sends v4 requests and rotates the connector secret before disconnecting", () =>
    Effect.gen(function* () {
      const db = yield* PGliteRelayDb.makePgliteRelayDb;
      const clients = yield* Layer.build(cloudflare.pipe(Layer.provide(db.layer)));
      const tunnels = yield* Provider.ManagedEndpointTunnelClient.pipe(Effect.provide(clients));
      const dns = yield* Provider.ManagedEndpointDnsClient.pipe(Effect.provide(clients));
      const tunnel = { id: "t", name: "matter-test" };
      const cname = {
        type: "CNAME",
        name: "test.example.com",
        content: "t.cfargotunnel.com",
        proxied: true,
        ttl: 1,
      } as const;
      const record = {
        ...cname,
        id: "dns",
        created_on: "2026-01-01",
        modified_on: "2026-01-01",
        meta: {},
        proxiable: true,
      };
      const config = {
        ingress: [
          { hostname: cname.name, service: "http://localhost:8080" },
          { service: "http_status:404" },
        ],
      };
      const replies = [
        tunnel,
        [tunnel],
        tunnel,
        { config },
        { config },
        "connector-token",
        [record, { ...record, name: "other.example.com", id: "other" }],
        record,
        record,
        { id: "dns" },
        tunnel,
        {},
        tunnel,
      ];
      const calls: Array<[string, string, unknown]> = [];
      const mock: typeof fetch = async (input, init) => {
        const request = new Request(input, init);
        expect(request.headers.get("authorization")).toBe("Bearer test-token");
        calls.push([request.method, request.url, request.body ? await request.json() : null]);
        return Response.json({
          success: true,
          result: replies.shift(),
          result_info: { total_count: 1 },
        });
      };
      yield* Effect.gen(function* () {
        expect(yield* tunnels.create({ name: tunnel.name, configSrc: "cloudflare" })).toMatchObject(
          tunnel,
        );
        const page = yield* tunnels.list({
          isDeleted: false,
          includePrefix: "matter-",
          perPage: 10,
        });
        expect(page.resultInfo?.totalCount).toBe(1);
        expect(yield* tunnels.get("t")).toMatchObject(tunnel);
        yield* tunnels.putConfiguration("t", config);
        expect(yield* tunnels.getConfiguration("t")).toMatchObject(config);
        expect(yield* tunnels.getToken("t")).toBe("connector-token");
        expect((yield* dns.listRecords(cname.name)).map((row) => row.id)).toEqual(["dns"]);
        expect(yield* dns.createRecord(cname)).toEqual({ id: "dns" });
        yield* dns.updateRecord("dns", cname);
        yield* dns.deleteRecord("dns");
        yield* tunnels.disconnect("t");
        yield* tunnels.delete("t");
      }).pipe(Effect.provideService(FetchHttpClient.Fetch, mock));
      const api = "https://api.cloudflare.com/client/v4";
      const base = `${api}/accounts/account/cfd_tunnel`;
      const records = `${api}/zones/zone/dns_records`;
      expect(calls).toEqual([
        ["POST", base, { name: tunnel.name, config_src: "cloudflare" }],
        ["GET", `${base}?include_prefix=matter-&is_deleted=false&per_page=10`, null],
        ["GET", `${base}/t`, null],
        ["PUT", `${base}/t/configurations`, { config }],
        ["GET", `${base}/t/configurations`, null],
        ["GET", `${base}/t/token`, null],
        ["GET", `${records}?search=test.example.com`, null],
        ["POST", records, cname],
        ["PUT", `${records}/dns`, cname],
        ["DELETE", `${records}/dns`, null],
        ["PATCH", `${base}/t`, { tunnel_secret: expect.stringMatching(/^[A-Za-z0-9+/]{43}=$/u) }],
        ["DELETE", `${base}/t/connections`, null],
        ["DELETE", `${base}/t`, null],
      ]);
    }),
  );

  it.effect("recovers held hooks after restart and drains only the woken endpoint", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const directory = yield* fs.makeTempDirectoryScoped();
      const first = { endpointKey: "0000000000000001", baseUrl: "https://one.example.test" };
      const second = { endpointKey: "0000000000000002", baseUrl: "https://two.example.test" };
      const hook = {
        id: "delivery",
        receivedAt: DateTime.formatIso(yield* DateTime.now),
        method: "POST",
        rawHookId: "test",
        rawToken: "token",
        hookKey: "test",
        query: "x=1",
        headers: { "content-type": "text/plain" },
        body: new TextEncoder().encode("held_hooks"),
      };
      yield* Effect.scoped(
        Effect.gen(function* () {
          const { service } = yield* LocalHookInbox.make(directory);
          expect(yield* service.hold({ ...first, hook })).toBe(true);
          expect(yield* service.hold({ ...first, hook })).toBe(false);
          expect(yield* service.hold({ ...second, hook })).toBe(true);
        }),
      );
      const { service, drain } = yield* LocalHookInbox.make(directory);
      const sent: Array<[string, string, string | null]> = [];
      const mock: typeof fetch = async (input, init) => {
        const request = new Request(input, init);
        sent.push([
          request.url,
          await request.text(),
          request.headers.get("x-t3-relay-delivery-id"),
        ]);
        return new Response(null, { status: 204 });
      };
      expect(yield* service.wake(first)).toBe(true);
      yield* drain.pipe(Effect.provideService(FetchHttpClient.Fetch, mock));
      expect(sent).toEqual([
        ["https://one.example.test/api/hooks/test/token?x=1", "held_hooks", "delivery"],
      ]);
      expect(yield* service.wake(first)).toBe(false);
      expect(yield* service.wake(second)).toBe(true);
      yield* service.clear(second);
      expect(yield* service.wake(second)).toBe(false);
    }).pipe(Effect.provide(Layer.merge(FetchHttpClient.layer, NodeServices.layer))),
  );
});
