import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Dns from "@distilled.cloud/cloudflare/dns";
import * as ZeroTrust from "@distilled.cloud/cloudflare/zero-trust";
import * as Alchemy from "alchemy";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as Redacted from "effect/Redacted";

import * as CloudflareApiPause from "../environments/CloudflareApiPause.ts";
import * as ManagedEndpointProvider from "../environments/ManagedEndpointProvider.ts";
import * as RelayRuntime from "../runtime.ts";

export const layer = (settings: {
  readonly apiToken: Redacted.Redacted<string>;
  readonly accountId: string;
  readonly zoneId: string;
  readonly published?: ManagedEndpointProvider.ManagedEndpointDnsClient["Service"]["published"];
}) => {
  // These HTTP client builders use FetchHttpClient and the v4 bearer-token API directly.
  const token = { value: Effect.succeed(settings.apiToken) };
  const auth = Cloudflare.Tunnel.makeTunnelAuth({
    ...token,
    accountId: Effect.succeed(settings.accountId),
  });
  const dnsAuth = Cloudflare.DNS.makeDnsAuth(token);
  const dns = Cloudflare.DNS.dnsReadWriteClient(dnsAuth, Effect.succeed(settings.zoneId));
  const tunnels = {
    ...Cloudflare.Tunnel.readWriteClient(auth),
    disconnect: Effect.fn("Cloudflare.Tunnel.disconnect")(function* (
      tunnelId: string,
      tunnelSecret: string,
    ) {
      const target = { accountId: settings.accountId, tunnelId };
      yield* auth.authorize(ZeroTrust.patchTunnelCloudflared({ ...target, tunnelSecret }));
      yield* auth.authorize(ZeroTrust.deleteTunnelCloudflaredConnection(target));
    }),
  };
  // The shared gate supplies a runtime context for Worker bindings. Direct clients need no bindings.
  const runtimeContext: Alchemy.BaseRuntimeContext = {
    Type: "Node",
    id: "standalone",
    env: {},
    get: () => Effect.undefined,
    set: () => Effect.die("Standalone relay has no Worker bindings"),
  };
  const usage = dnsAuth.authorize(Dns.getUsageZone({ zoneId: settings.zoneId })).pipe(
    Effect.timeout("8 seconds"),
    Effect.map(({ recordUsage, recordQuota }) => ({ used: recordUsage, limit: recordQuota })),
    Effect.mapError(
      (cause) =>
        new ManagedEndpointProvider.ManagedEndpointDnsClientError({
          operation: "read-usage",
          cause,
        }),
    ),
    Effect.provideService(Alchemy.RuntimeContext, runtimeContext),
  );
  const clients = ManagedEndpointProvider.layerCloudflareClients(tunnels, dns, runtimeContext).pipe(
    Layer.provide(CloudflareApiPause.layer),
    Layer.provide(RelayRuntime.layerWebcrypto),
  );
  const { published } = settings;
  const layerDns = Layer.effect(
    ManagedEndpointProvider.ManagedEndpointDnsClient,
    Effect.map(ManagedEndpointProvider.ManagedEndpointDnsClient, (client) => ({
      ...client,
      usage,
      ...(published ? { published } : {}),
    })),
  );
  return layerDns.pipe(Layer.provideMerge(clients));
};
