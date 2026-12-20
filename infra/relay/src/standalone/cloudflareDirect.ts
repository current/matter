import * as Cloudflare from "@alchemy.run/cloudflare";
import * as ZeroTrust from "@distilled.cloud/cloudflare/zero-trust";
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
}) => {
  // These HTTP client builders use FetchHttpClient and the v4 bearer-token API directly.
  const token = { value: Effect.succeed(settings.apiToken) };
  const auth = Cloudflare.Tunnel.makeTunnelAuth({
    ...token,
    accountId: Effect.succeed(settings.accountId),
  });
  const dns = Cloudflare.DNS.dnsReadWriteClient(
    Cloudflare.DNS.makeDnsAuth(token),
    Effect.succeed(settings.zoneId),
  );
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
  return ManagedEndpointProvider.layerCloudflareClients(tunnels, dns, {
    Type: "Node",
    id: "standalone",
    env: {},
    get: () => Effect.undefined,
    set: () => Effect.die("Standalone relay has no Worker bindings"),
  }).pipe(Layer.provide(CloudflareApiPause.layer), Layer.provide(RelayRuntime.layerWebcrypto));
};
