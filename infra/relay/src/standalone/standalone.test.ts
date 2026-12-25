// oxlint-disable-next-line effecttsgo/node-builtin-import -- Verifies real plain-HTTP NodeHttpServer requests behind a TLS proxy.
import * as NodeHttp from "node:http";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import {
  RelayAccessTokenType,
  RelayDpopTokenExchangeGrantType,
  RelayEnvironmentConnectScope,
  RelayEnvironmentStatusScope,
  RelayJwtSubjectTokenType,
  RelayMobileClientId,
} from "@t3tools/contracts/relay";
import * as ConfigProvider from "effect/ConfigProvider";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as NetAddress from "effect/net/NetAddress";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpEffect from "effect/http/HttpEffect";
import * as HttpMiddleware from "effect/http/HttpMiddleware";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

import * as PGliteRelayDb from "../../testkit/PGliteRelayDb.ts";
import * as Crypto from "../../testkit/story/Crypto.ts";
import * as AccountEmails from "../accounts/AccountEmails.ts";
import * as IdentityProvider from "../auth/IdentityProvider.ts";
import * as RelayConfiguration from "../Config.ts";
import * as Provider from "../environments/ManagedEndpointProvider.ts";
import * as MatterDnsRecords from "../environments/MatterDnsRecords.ts";
import * as RequestLimits from "../http/RequestLimits.ts";
import { makeHttpEffect, maxTunnelsPerUser, withPublicOrigin } from "../standalone.ts";
import * as CloudflareDirect from "./cloudflareDirect.ts";
import * as DnsRecordAlert from "./dnsRecordAlert.ts";
import * as LocalHookInbox from "./localHookInbox.ts";
import * as StandaloneEmails from "./standaloneEmails.ts";
import * as StandaloneKeys from "./standaloneKeys.ts";

const cloudflare = CloudflareDirect.layer({
  apiToken: Redacted.make("test-token"),
  accountId: "account",
  zoneId: "zone",
});

const sendPlainHttpRequest = (input: {
  readonly port: number;
  readonly method: string;
  readonly path: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body?: string;
}) =>
  Effect.promise(
    () =>
      new Promise<{ readonly status: number; readonly body: string }>((resolve, reject) => {
        const req = NodeHttp.request(
          {
            host: "127.0.0.1",
            port: input.port,
            method: input.method,
            path: input.path,
            headers: input.headers,
          },
          (res) => {
            const chunks: Array<Buffer> = [];
            res.on("data", (chunk: Buffer) => chunks.push(chunk));
            res.on("end", () =>
              resolve({
                status: res.statusCode ?? 0,
                body: Buffer.concat(chunks).toString("utf8"),
              }),
            );
          },
        );
        req.on("error", reject);
        if (input.body !== undefined) {
          req.write(input.body);
        }
        req.end();
      }),
  );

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
      for (const file of ["cloud-mint.pem", "apns-job-secret", "connector-token-key"]) {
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

      const list = Effect.promise(async () => {
        const headers = { authorization: "Bearer test" };
        return (await handler(new Request(`${issuer}/v1/environments`, { headers }))).status;
      });
      const { limit } = RequestLimits.ACCOUNT_REQUEST_LIMIT;
      const statuses = yield* Effect.all(Array.from({ length: limit }, () => list));
      expect(new Set(statuses)).toEqual(new Set([200]));
      expect(yield* list).toBe(429);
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

  it.effect("mails once each time the DNS records pass 70% of the zone's limit", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const directory = yield* fs.makeTempDirectoryScoped();
      const sent: Array<string> = [];
      let used = 0;
      let mailDown = false;
      const check = (count: number) => {
        used = count;
        return DnsRecordAlert.check(directory).pipe(
          Effect.provide(
            Layer.mergeAll(
              Layer.succeed(MatterDnsRecords.MatterDnsRecords, {
                usage: Effect.sync(() => ({ used, limit: 200 })),
                sweep: Effect.succeed({ idle: 0, low: 0 }),
                hasRoom: () => Effect.succeed(true),
              }),
              AccountEmails.layer({
                from: "noreply@mail.example.com",
                send: ({ to, subject }) =>
                  mailDown
                    ? new AccountEmails.AccountEmailFailed({ cause: "mail is down" })
                    : Effect.sync(() => sent.push(`${to}: ${subject}`)),
              }),
            ),
          ),
          Effect.provideService(
            ConfigProvider.ConfigProvider,
            ConfigProvider.fromUnknown({ RELAY_ALERT_EMAIL: "owner@example.com" }),
          ),
        );
      };
      yield* check(140);
      expect(sent).toEqual([]);
      mailDown = true;
      yield* check(141);
      mailDown = false;
      yield* check(141);
      yield* check(150);
      // Back under the line, but not far enough to count as a new crossing.
      yield* check(135);
      yield* check(145);
      expect(sent).toEqual(["owner@example.com: Matter Connect: 141 of 200 DNS records used"]);
      yield* check(120);
      yield* check(142);
      expect(sent).toHaveLength(2);
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("mails the deletion notice through Cloudflare's REST API", () =>
    Effect.gen(function* () {
      const calls: Array<unknown> = [];
      const mock: typeof fetch = async (input, init) => {
        const request = new Request(input, init);
        calls.push([request.url, request.headers.get("authorization"), await request.json()]);
        return Response.json(
          { success: calls.length === 1 },
          { status: calls.length === 1 ? 200 : 429 },
        );
      };
      yield* Effect.gen(function* () {
        const emails = yield* AccountEmails.AccountEmails;
        yield* emails.sendDeletionNotice({ to: "person@example.com" });
        expect(
          yield* Effect.isFailure(emails.sendDeletionNotice({ to: "person@example.com" })),
        ).toBe(true);
      }).pipe(
        Effect.provide(StandaloneEmails.layer.pipe(Layer.provide(FetchHttpClient.layer))),
        Effect.provideService(FetchHttpClient.Fetch, mock),
        Effect.provideService(
          ConfigProvider.ConfigProvider,
          ConfigProvider.fromUnknown({
            CLOUDFLARE_MAIL_TOKEN: "mail-token",
            CLOUDFLARE_ACCOUNT_ID: "account",
            RELAY_TUNNEL_ZONE_NAME: "example.com",
          }),
        ),
      );
      expect(calls[0]).toEqual([
        "https://api.cloudflare.com/client/v4/accounts/account/email/sending/send",
        "Bearer mail-token",
        expect.objectContaining({
          from: { address: "noreply@mail.example.com", name: "Matter" },
          to: "person@example.com",
          reply_to: "support@matter.pm",
        }),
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

  it.effect(
    "resolves canonical HTTPS public origin and verifies DPoP over plain HTTP behind a reverse proxy",
    () =>
      Effect.gen(function* () {
        const issuer = "https://connect.example.com";
        const publicOrigin = new URL(issuer);

        // 1. Verify HttpServerRequest.toURL resolves the canonical HTTPS public origin on a real
        // plain-HTTP NodeHttpServer request with mismatched X-Forwarded-* hops and spoofed Host.
        const inspectServer = yield* NodeHttpServer.make(() => NodeHttp.createServer(), {
          host: "127.0.0.1",
          port: 0,
        });
        const inspectPort = NetAddress.isInetAddress(inspectServer.address)
          ? inspectServer.address.port
          : 0;
        expect(inspectPort).toBeGreaterThan(0);

        yield* inspectServer
          .serve(
            Effect.gen(function* () {
              const request = yield* HttpServerRequest.HttpServerRequest;
              const resolved = HttpServerRequest.toURL(request);
              return HttpServerResponse.jsonUnsafe({
                url: Option.isSome(resolved) ? resolved.value.href : null,
              });
            }).pipe(withPublicOrigin(publicOrigin)),
          )
          .pipe(Effect.provideService(HttpMiddleware.TracerDisabledWhen, () => true));

        const inspected = yield* sendPlainHttpRequest({
          port: inspectPort,
          method: "POST",
          path: "/v1/client/dpop-token",
          headers: {
            host: "spoofed.example.test",
            "x-forwarded-for": "1.2.3.4, 5.6.7.8",
            "x-forwarded-proto": "https",
          },
        });
        expect(inspected.status).toBe(200);
        expect(JSON.parse(inspected.body)).toEqual({
          url: `${issuer}/v1/client/dpop-token`,
        });

        // 2. Verify full standalone DPoP token exchange succeeds over plain HTTP behind a proxy
        // and rejects both http:// and spoofed-Host proofs.
        const fs = yield* FileSystem.FileSystem;
        const directory = yield* fs.makeTempDirectoryScoped();
        const keys = yield* StandaloneKeys.load(directory);
        const db = yield* PGliteRelayDb.makePgliteRelayDb;
        const boundaries = Layer.mergeAll(
          cloudflare,
          Layer.succeed(IdentityProvider.IdentityProvider, {
            verifySessionToken: () => Effect.succeed({ sub: "user_mobile", aud: "test" }),
            verifyOAuthToken: () => Effect.succeed({ sub: "user_mobile" }),
            getUserEmails: () => Effect.succeed({ primaryEmail: null, verifiedEmails: [] }),
          }),
          RelayConfiguration.layer({
            ...keys,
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
        const relayServer = yield* NodeHttpServer.make(() => NodeHttp.createServer(), {
          host: "127.0.0.1",
          port: 0,
        });
        const relayPort = NetAddress.isInetAddress(relayServer.address)
          ? relayServer.address.port
          : 0;
        expect(relayPort).toBeGreaterThan(0);

        yield* relayServer
          .serve(handle.pipe(Effect.provide(context)))
          .pipe(Effect.provideService(HttpMiddleware.TracerDisabledWhen, () => true));

        const dpopKey = Crypto.makeTestDpopKey();
        const now = yield* DateTime.now;
        const iat = Math.floor(now.epochMilliseconds / 1_000);
        const formBody = new URLSearchParams({
          grant_type: RelayDpopTokenExchangeGrantType,
          subject_token: "clerk-session-jwt",
          subject_token_type: RelayJwtSubjectTokenType,
          requested_token_type: RelayAccessTokenType,
          resource: issuer,
          scope: `${RelayEnvironmentConnectScope} ${RelayEnvironmentStatusScope}`,
          client_id: RelayMobileClientId,
        }).toString();

        const validRes = yield* sendPlainHttpRequest({
          port: relayPort,
          method: "POST",
          path: "/v1/client/dpop-token",
          headers: {
            host: publicOrigin.host,
            "content-type": "application/x-www-form-urlencoded",
            "x-forwarded-for": "1.2.3.4, 5.6.7.8",
            "x-forwarded-proto": "https",
            dpop: dpopKey.signProof({
              method: "POST",
              url: `${issuer}/v1/client/dpop-token`,
              iat,
            }),
          },
          body: formBody,
        });
        expect(validRes.status).toBe(200);
        expect(JSON.parse(validRes.body)).toMatchObject({
          token_type: "DPoP",
          access_token: expect.any(String),
        });

        const httpProofRes = yield* sendPlainHttpRequest({
          port: relayPort,
          method: "POST",
          path: "/v1/client/dpop-token",
          headers: {
            host: publicOrigin.host,
            "content-type": "application/x-www-form-urlencoded",
            "x-forwarded-for": "1.2.3.4, 5.6.7.8",
            "x-forwarded-proto": "https",
            dpop: dpopKey.signProof({
              method: "POST",
              url: "http://connect.example.com/v1/client/dpop-token",
              iat,
            }),
          },
          body: formBody,
        });
        expect(httpProofRes.status).toBe(401);

        const spoofedHostRes = yield* sendPlainHttpRequest({
          port: relayPort,
          method: "POST",
          path: "/v1/client/dpop-token",
          headers: {
            host: "spoofed.example.test",
            "content-type": "application/x-www-form-urlencoded",
            "x-forwarded-for": "1.2.3.4, 5.6.7.8",
            "x-forwarded-proto": "https",
            dpop: dpopKey.signProof({
              method: "POST",
              url: "https://spoofed.example.test/v1/client/dpop-token",
              iat,
            }),
          },
          body: formBody,
        });
        expect(spoofedHostRes.status).toBe(401);
      }).pipe(
        Effect.provideService(FetchHttpClient.Fetch, async () =>
          Response.json({ success: true, result: [] }),
        ),
        Effect.provide(NodeServices.layer),
      ),
  );
});
