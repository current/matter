import * as NodeDns from "node:dns";
import type * as NodeNet from "node:net";

import * as Effect from "effect/Effect";

const NO_ADDRESS = new Set(["ENOTFOUND", "ENODATA"]);
const PUBLISH_WAIT = "5 seconds";

/** A missing name's error; `classifyTransportFailure` reads it as a tunnel that is down. */
const notPublished = (hostname: string) =>
  Object.assign(new Error(`Tunnel address ${hostname} is not published`), {
    code: "ETUNNELUNPUBLISHED",
  });

/**
 * Looks tunnel hostnames up at the zone's own nameservers. A resolver that is asked while a
 * computer's record is gone keeps "not found" for the zone's negative TTL, 30 minutes on
 * Cloudflare's free plan, long after the computer is back.
 */
export const make = (options: {
  readonly zoneName: string;
  readonly isTunnel: (hostname: string) => boolean;
}) => {
  let servers: Promise<ReadonlyArray<string>> | undefined;
  const nameservers = () =>
    (servers ??= NodeDns.promises
      .resolveNs(options.zoneName)
      .then((names) => Promise.all(names.map((name) => NodeDns.promises.resolve4(name))))
      .then((addresses) => addresses.flat())
      .catch((cause: unknown) => {
        servers = undefined;
        throw cause;
      }));

  /** Addresses once every nameserver that answers has the name, else `null`. */
  const addresses = async (hostname: string) => {
    const answers = await Promise.all(
      (await nameservers()).map((server) => {
        const resolver = new NodeDns.promises.Resolver({ timeout: 1_500, tries: 1 });
        resolver.setServers([server]);
        return resolver
          .resolve4(hostname)
          .catch((error: NodeJS.ErrnoException) => (NO_ADDRESS.has(error.code ?? "") ? null : []));
      }),
    );
    if (answers.includes(null)) return null;
    const found = [...new Set(answers.flatMap((answer) => answer ?? []))];
    if (found.length === 0) throw new Error(`No nameserver of ${options.zoneName} answered`);
    return found;
  };

  const lookup: NodeNet.LookupFunction = (hostname, lookupOptions, callback) => {
    if (!options.isTunnel(hostname)) {
      NodeDns.lookup(hostname, lookupOptions, callback);
      return;
    }
    addresses(hostname).then(
      (found) => {
        if (found === null) callback(notPublished(hostname), "");
        else if (lookupOptions.all)
          callback(
            null,
            found.map((address) => ({ address, family: 4 })),
          );
        else callback(null, found[0]!, 4);
      },
      // The nameservers can't be asked (UDP blocked, say); the usual resolver still can.
      () => NodeDns.lookup(hostname, lookupOptions, callback),
    );
  };

  /** Waits until the nameservers show a new record; gives up quietly so a slow zone still links. */
  const published = (hostname: string) =>
    Effect.promise(() => addresses(hostname).catch(() => null)).pipe(
      Effect.tap((found) => (found === null ? Effect.sleep("200 millis") : Effect.void)),
      Effect.repeat({ until: (found) => found !== null }),
      Effect.timeoutOption(PUBLISH_WAIT),
      Effect.asVoid,
      Effect.withSpan("relay.tunnel_dns.published"),
    );

  return { lookup, published };
};
