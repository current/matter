// oxlint-disable-next-line effecttsgo/node-builtin-import -- NodeHttpServer needs a native HTTP server factory.
import * as NodeHttp from "node:http";
import * as NodeHttpClient from "@effect/platform-node/NodeHttpClient";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as PgClient from "@effect/sql-pg/PgClient";
import * as Drizzle from "drizzle-orm/effect-postgres";
import { migrate } from "drizzle-orm/effect-postgres/migrator";
import * as Clock from "effect/Clock";
import * as Config from "effect/Config";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Redacted from "effect/Redacted";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Headers from "effect/http/Headers";
import * as HttpMiddleware from "effect/http/HttpMiddleware";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as RateLimiter from "effect/persistence/RateLimiter";

import * as AgentActivityPublisher from "./agentActivity/AgentActivityPublisher.ts";
import * as ClerkHttpClient from "./auth/ClerkHttpClient.ts";
import * as IdentityProvider from "./auth/IdentityProvider.ts";
import * as RelayConfiguration from "./Config.ts";
import * as RelayDb from "./db.ts";
import { isManagedEndpointHostname } from "./deploymentConfig.ts";
import * as EnvironmentConnector from "./environments/EnvironmentConnector.ts";
import * as HostRequests from "./environments/HostRequests.ts";
import * as HookForwarder from "./hooks/HookForwarder.ts";
import * as RequestLimits from "./http/RequestLimits.ts";
import * as RelayRuntime from "./runtime.ts";
import * as SharedCache from "./SharedCache.ts";
import * as CloudflareDirect from "./standalone/cloudflareDirect.ts";
import * as DnsRecordAlert from "./standalone/dnsRecordAlert.ts";
import * as InProcessQueues from "./standalone/inProcessQueues.ts";
import * as LocalHookInbox from "./standalone/localHookInbox.ts";
import * as StandaloneEmails from "./standalone/standaloneEmails.ts";
import * as StandaloneKeys from "./standalone/standaloneKeys.ts";
import * as StandaloneTelemetry from "./standalone/standaloneTelemetry.ts";
import * as TunnelDns from "./standalone/tunnelDns.ts";

const NAMESPACE = "matter";

const secret = (name: string) => Config.NonEmptyString(name).pipe(Config.map(Redacted.make));

export const maxTunnelsPerUser = Config.schema(
  Schema.NumberFromString.pipe(Schema.check(Schema.isInt(), Schema.isGreaterThan(0))),
  "RELAY_MAX_TUNNELS_PER_USER",
).pipe(Config.withDefault(100));

const layerDb = Layer.effect(
  RelayDb.RelayDb,
  Effect.gen(function* () {
    const path = yield* Path.Path;
    const migrationsFolder = yield* path.fromFileUrl(
      new URL("../migrations/postgres/", import.meta.url),
    );
    const db = yield* Drizzle.makeWithDefaults();
    yield* migrate(db, { migrationsFolder, migrationsTable: "relay_migrations" });
    return db;
  }),
).pipe(
  Layer.provide(
    PgClient.layerConfig({
      url: secret("DATABASE_URL"),
      maxConnections: Config.succeed(5),
      prepare: Config.succeed(false),
    }),
  ),
);

const layerRateLimiters = Layer.unwrap(
  Effect.gen(function* () {
    const limiter = yield* RateLimiter.RateLimiter;
    const allow =
      (scope: string, { limit, periodSeconds }: { limit: number; periodSeconds: number }) =>
      (key: string) =>
        Effect.isSuccess(
          limiter.consume({
            key: `${scope}:${key}`,
            limit,
            window: Duration.seconds(periodSeconds),
          }),
        );
    return Layer.mergeAll(
      Layer.succeed(HookForwarder.HookRateLimiter, {
        allowHook: allow("hook", HookForwarder.RELAY_HOOK_RATE_LIMIT),
        allowEndpoint: allow("endpoint", HookForwarder.RELAY_HOOK_ENDPOINT_RATE_LIMIT),
      }),
      Layer.succeed(HostRequests.HostRequestRateLimiter, {
        allowCreate: allow("host", HostRequests.HOST_REQUEST_CREATE_RATE_LIMIT),
      }),
      Layer.succeed(EnvironmentConnector.ConnectProofRateLimiter, {
        allow: allow("connect-proof", EnvironmentConnector.CONNECT_PROOF_RATE_LIMIT),
      }),
      Layer.succeed(AgentActivityPublisher.AgentActivityPublishRateLimiter, {
        allow: allow("activity", AgentActivityPublisher.AGENT_ACTIVITY_PUBLISH_RATE_LIMIT),
      }),
      Layer.succeed(RequestLimits.RequestLimiter, {
        allowAccount: allow("account", RequestLimits.ACCOUNT_REQUEST_LIMIT),
        allowComputer: allow("computer", RequestLimits.COMPUTER_REQUEST_LIMIT),
      }),
    );
  }),
).pipe(Layer.provide(RateLimiter.layer), Layer.provide(RateLimiter.layerStoreMemory));

const SHARED_CACHE_ENTRIES = 10_000;

/** The Worker's isolates share Cloudflare's cache; this relay is one process, so memory does. */
export const layerSharedCache = Layer.sync(SharedCache.SharedCache, () => {
  const entries = new Map<string, { readonly value: string; readonly expiresAt: number }>();
  return {
    get: Effect.fnUntraced(function* (key) {
      const entry = entries.get(key);
      if (entry === undefined) return undefined;
      if (entry.expiresAt > (yield* Clock.currentTimeMillis)) return entry.value;
      entries.delete(key);
      return undefined;
    }),
    put: Effect.fnUntraced(function* (key, value, ttlSeconds) {
      const expiresAt = (yield* Clock.currentTimeMillis) + ttlSeconds * 1_000;
      entries.delete(key);
      entries.set(key, { value, expiresAt });
      // The oldest entry goes first, so accounts that never come back can't fill the process.
      const oldest = entries.keys().next();
      if (entries.size > SHARED_CACHE_ENTRIES && !oldest.done) entries.delete(oldest.value);
    }),
  };
});

const parsePublicOrigin = (value: string | URL) => {
  const origin = value instanceof URL ? value : URL.parse(value);
  if (!origin || origin.protocol !== "https:" || origin.href !== origin.origin + "/") {
    return Effect.die("RELAY_PUBLIC_ORIGIN must be an HTTPS origin without a path");
  }
  return Effect.succeed(origin);
};

/**
 * Anchors incoming plain-HTTP requests behind TLS termination to the validated
 * public origin so `HttpServerRequest.toURL` resolves canonical HTTPS URLs
 * regardless of proxy `X-Forwarded-*` chains or `Host` header tampering.
 */
export const withPublicOrigin = (origin: URL) => {
  const protocol = origin.protocol === "https:" ? ("https" as const) : ("http" as const);
  return <A, E, R>(
    httpEffect: Effect.Effect<A, E, HttpServerRequest.HttpServerRequest | R>,
  ): Effect.Effect<A, E, HttpServerRequest.HttpServerRequest | R> =>
    Effect.flatMap(HttpServerRequest.HttpServerRequest, (request) =>
      httpEffect.pipe(
        Effect.provideService(
          HttpServerRequest.HttpServerRequest,
          request.modify({
            protocol,
            headers: Headers.set(request.headers, "host", origin.host),
          }),
        ),
      ),
    );
};

export const makeHttpEffect = Effect.fn("Standalone.makeHttpEffect")(function* (directory: string) {
  const { relayIssuer } = yield* RelayConfiguration.RelayConfiguration;
  const publicOrigin = yield* parsePublicOrigin(relayIssuer);
  const queues = yield* InProcessQueues.make;
  const runtime = yield* Layer.build(
    RelayRuntime.layerRelayRuntime.pipe(
      Layer.provideMerge(
        Layer.mergeAll(
          queues.layer,
          LocalHookInbox.layer(directory),
          StandaloneEmails.layer,
          StandaloneTelemetry.layer,
          layerSharedCache,
          layerRateLimiters,
        ),
      ),
    ),
  );
  yield* queues.start.pipe(Effect.provide(runtime));
  yield* DnsRecordAlert.check(directory).pipe(
    Effect.repeat(Schedule.spaced("1 hour")),
    Effect.forkScoped,
    Effect.provide(runtime),
  );
  const app = RelayRuntime.layerRelayHttpApp.pipe(Layer.provide(Layer.succeedContext(runtime)));
  const handle = yield* RelayRuntime.makeRelayHttpEffect(app);
  return handle.pipe(withPublicOrigin(publicOrigin), Effect.provide(runtime));
});

const main = Effect.gen(function* () {
  const host = yield* Config.NonEmptyString("HOST").pipe(Config.withDefault("127.0.0.1"));
  const port = yield* Config.Port("PORT").pipe(Config.withDefault(3888));
  const directory = yield* Config.NonEmptyString("RELAY_DATA_DIR");
  const origin = yield* parsePublicOrigin(yield* Config.URL("RELAY_PUBLIC_ORIGIN"));
  const zoneName = yield* Config.NonEmptyString("RELAY_TUNNEL_ZONE_NAME");
  const tunnelDns = TunnelDns.make({
    zoneName,
    isTunnel: (hostname) =>
      hostname.startsWith(`${NAMESPACE}-`) && isManagedEndpointHostname(hostname, zoneName),
  });
  const cloudflare = CloudflareDirect.layer({
    apiToken: yield* secret("CLOUDFLARE_API_TOKEN"),
    accountId: yield* Config.NonEmptyString("CLOUDFLARE_ACCOUNT_ID"),
    zoneId: yield* Config.NonEmptyString("CLOUDFLARE_TUNNEL_ZONE_ID"),
    published: tunnelDns.published,
  });
  const apnsEnabled = yield* Config.Boolean("APNS_ENABLED").pipe(Config.withDefault(false));
  const fcmServiceAccount = Option.getOrUndefined(
    yield* Config.option(secret("FCM_SERVICE_ACCOUNT")),
  );
  const clerkWebhookSigningSecret = Option.getOrUndefined(
    yield* Config.option(secret("CLERK_WEBHOOK_SIGNING_SECRET")),
  );
  const shareOrigin = Option.getOrUndefined(yield* Config.option(Config.URL("RELAY_SHARE_ORIGIN")));
  const config = RelayConfiguration.layer({
    ...(shareOrigin ? { shareOrigin: (yield* parsePublicOrigin(shareOrigin)).origin } : {}),
    relayIssuer: origin.origin,
    managedEndpointBaseDomain: zoneName,
    managedEndpointNamespace: NAMESPACE,
    defaultManagedTunnelLimit: yield* maxTunnelsPerUser,
    managedEndpointCleanupMode: "enabled",
    legacyManagedEndpointCleanupMode: "off",
    clerkPublishableKey: yield* Config.NonEmptyString("CLERK_PUBLISHABLE_KEY"),
    clerkSecretKey: yield* secret("CLERK_SECRET_KEY"),
    clerkJwtAudience: yield* Config.NonEmptyString("CLERK_JWT_AUDIENCE"),
    ...(clerkWebhookSigningSecret ? { clerkWebhookSigningSecret } : {}),
    ...(fcmServiceAccount ? { fcmServiceAccount } : {}),
    apns: apnsEnabled
      ? {
          environment: yield* Config.schema(RelayConfiguration.ApnsEnvironment, "APNS_ENVIRONMENT"),
          teamId: yield* Config.NonEmptyString("APNS_TEAM_ID"),
          keyId: yield* Config.NonEmptyString("APNS_KEY_ID"),
          bundleId: yield* Config.NonEmptyString("APNS_BUNDLE_ID"),
          privateKey: yield* secret("APNS_PRIVATE_KEY"),
        }
      : null,
    ...(yield* StandaloneKeys.load(directory)),
  });
  const boundaries = Layer.mergeAll(
    IdentityProvider.layerClerk.pipe(
      Layer.provide(ClerkHttpClient.layer),
      Layer.provide(RelayRuntime.layerWebcrypto),
    ),
    cloudflare,
  ).pipe(
    Layer.provideMerge(
      NodeHttpClient.layerUndiciOptions({ allowH2: true, connect: { lookup: tunnelDns.lookup } }),
    ),
    Layer.provideMerge(layerDb),
    Layer.provideMerge(config),
  );
  const context = yield* Layer.build(boundaries);
  const handle = yield* makeHttpEffect(directory).pipe(Effect.provide(context));
  const server = yield* NodeHttpServer.make(() => NodeHttp.createServer(), { host, port });
  yield* server
    .serve(handle.pipe(Effect.provide(context)))
    .pipe(Effect.provideService(HttpMiddleware.TracerDisabledWhen, () => true));
  yield* Effect.logInfo("Matter Connect relay listening", { host, port });
  return yield* Effect.never;
});

if (import.meta.main) {
  main.pipe(Effect.scoped, Effect.provide(NodeServices.layer), NodeRuntime.runMain);
}
