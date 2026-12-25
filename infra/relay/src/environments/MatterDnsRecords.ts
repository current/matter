import { and, eq, isNotNull, lte } from "drizzle-orm";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as RelayDb from "../db.ts";
import { relayManagedEndpointAllocations as allocation } from "../persistence/schema.ts";
import type { ManagedEndpointAllocation } from "./ManagedEndpointAllocations.ts";
import * as ManagedEndpointProvider from "./ManagedEndpointProvider.ts";

// A computer that returns to a missing record waits about 4 s longer (measured: Cloudflare's
// nameservers show a new record after 3-4.5 s). Two weeks keeps that off weekends and most trips.
const IDLE_DAYS = 14;
// Below this share of the zone's quota only IDLE_DAYS counts. From it on, the computers away
// longest lose their record first, however recent.
const LOW_SHARE = 0.8;
const LOW_IDLE_HOURS = 1;
/** Kept free for computers that return, so a new link never takes the record one of them needs. */
const RESERVED_RECORDS = 10;

/**
 * Frees the DNS record of a linked computer that has been away for a while. The zone's record
 * quota, not the tunnel quota, caps how many computers can be linked. Provisioning makes the
 * record again under the same hostname, so links, guest links and webhooks keep working.
 */
export class MatterDnsRecords extends Context.Service<
  MatterDnsRecords,
  {
    readonly sweep: Effect.Effect<{ readonly idle: number; readonly low: number }>;
    /** Null when the zone's quota can't be read. */
    readonly usage: Effect.Effect<{ readonly used: number; readonly limit: number } | null>;
    /** False when this allocation needs a new record and none can be had. */
    readonly hasRoom: (input: ManagedEndpointAllocation) => Effect.Effect<boolean>;
  }
>()("t3code-relay/environments/MatterDnsRecords") {}

interface AwayRecord {
  readonly userId: string;
  readonly environmentId: string;
  readonly tunnelId: string;
  readonly dnsRecordId: string;
  readonly updatedAt: string;
  readonly leftAt: string;
}

const make = Effect.gen(function* () {
  const db = yield* RelayDb.RelayDb;
  const dns = yield* ManagedEndpointProvider.ManagedEndpointDnsClient;
  const tunnels = yield* ManagedEndpointProvider.ManagedEndpointTunnelClient;

  const readUsage: Effect.Effect<
    { readonly used: number; readonly limit: number } | null,
    ManagedEndpointProvider.ManagedEndpointDnsClientError
  > = dns.usage ?? Effect.succeed(null);
  const usage = readUsage.pipe(
    Effect.catch((error) =>
      Effect.logWarning("Could not read the DNS record quota", { error: error.message }).pipe(
        Effect.as(null),
      ),
    ),
  );

  /** Computers whose tunnel is deleted, so offline with no client connected, longest away first. */
  const listAway = Effect.fnUntraced(function* (cutoff: string) {
    // Every return writes updatedAt, so a newer one can't have been away that long.
    const rows = yield* db
      .select({
        userId: allocation.userId,
        environmentId: allocation.environmentId,
        tunnelId: allocation.tunnelId,
        dnsRecordId: allocation.dnsRecordId,
        updatedAt: allocation.updatedAt,
      })
      .from(allocation)
      .where(
        and(
          isNotNull(allocation.tunnelId),
          isNotNull(allocation.dnsRecordId),
          lte(allocation.updatedAt, cutoff),
        ),
      )
      .pipe(
        Effect.catch((error) =>
          Effect.logWarning("Could not list DNS records", { error: error.message }).pipe(
            Effect.as([]),
          ),
        ),
      );
    const away = yield* Effect.forEach(
      rows,
      ({ tunnelId, dnsRecordId, ...row }) =>
        tunnelId === null || dnsRecordId === null
          ? Effect.succeed([])
          : tunnels.get(tunnelId).pipe(
              // Only Cloudflare knows when a tunnel went: a release leaves no time in the row.
              Effect.map((tunnel) => tunnel.deletedAt ?? null),
              Effect.catch((error) =>
                // Forgotten altogether, so gone for long.
                Effect.succeed(
                  ManagedEndpointProvider.isManagedEndpointNotFound(error.cause)
                    ? row.updatedAt
                    : null,
                ),
              ),
              Effect.map((leftAt): ReadonlyArray<AwayRecord> =>
                leftAt !== null && leftAt <= cutoff
                  ? [{ ...row, tunnelId, dnsRecordId, leftAt }]
                  : [],
              ),
            ),
      { concurrency: 4 },
    );
    return away.flat().toSorted((a, b) => (a.leftAt < b.leftAt ? -1 : 1));
  });

  const free = Effect.fn("relay.matter_dns_records.free")(function* (away: AwayRecord) {
    const { dnsRecordId, environmentId } = away;
    const unchanged = and(
      eq(allocation.userId, away.userId),
      eq(allocation.environmentId, environmentId),
      eq(allocation.tunnelId, away.tunnelId),
      eq(allocation.dnsRecordId, dnsRecordId),
      eq(allocation.updatedAt, away.updatedAt),
    );
    return yield* db.$client
      .withTransaction(
        Effect.gen(function* () {
          // A return starts by writing updatedAt (`reserve`). If it came first, this finds nothing;
          // if it comes now, it waits for this lock and then sees that the record is gone.
          const claimed = yield* db
            .select({ environmentId: allocation.environmentId })
            .from(allocation)
            .where(unchanged)
            .for("update", { skipLocked: true });
          if (claimed.length === 0) return false;
          // Cloudflare first: a crash before the commit leaves an id that is gone, which both the
          // next sweep and provisioning accept. The other order would leak the record.
          yield* ManagedEndpointProvider.ignoreNotFound(dns.deleteRecord(dnsRecordId));
          // The generation stays, so an unlink that already read this row still owns its teardown.
          yield* db.update(allocation).set({ dnsRecordId: null }).where(unchanged);
          return true;
        }),
      )
      .pipe(
        // One failing record must not keep the ones after it.
        Effect.catch((error) =>
          Effect.logWarning("Could not free a DNS record", {
            environmentId,
            dnsRecordId,
            error: error.message,
          }).pipe(Effect.as(false)),
        ),
      );
  });
  const freeAll = (away: ReadonlyArray<AwayRecord>) =>
    Effect.map(Effect.forEach(away, free), (freed) => freed.filter(Boolean).length);

  return MatterDnsRecords.of({
    usage,
    sweep: Effect.gen(function* () {
      const now = yield* DateTime.now;
      const idleCutoff = DateTime.formatIso(DateTime.subtract(now, { days: IDLE_DAYS }));
      const lowCutoff = DateTime.formatIso(DateTime.subtract(now, { hours: LOW_IDLE_HOURS }));
      const quota = yield* usage;
      const over = quota === null ? -1 : quota.used - Math.floor(quota.limit * LOW_SHARE);
      const away = yield* listAway(over < 0 ? idleCutoff : lowCutoff);
      const idle = yield* freeAll(away.filter(({ leftAt }) => leftAt <= idleCutoff));
      if (quota === null || over < 0) return { idle, low: 0 };
      const low = yield* freeAll(
        away.filter(({ leftAt }) => leftAt > idleCutoff).slice(0, Math.max(0, over + 1 - idle)),
      );
      yield* Effect.logWarning("DNS records are running low", { ...quota, freed: idle + low });
      return { idle, low };
    }).pipe(Effect.withSpan("relay.matter_dns_records.sweep")),
    hasRoom: Effect.fn("relay.matter_dns_records.has_room")(function* (input) {
      if (input.dnsRecordId !== null) return true;
      const quota = yield* usage;
      const reserved = input.tunnelId === null ? RESERVED_RECORDS : 0;
      if (quota === null || quota.used < quota.limit - reserved) return true;
      yield* Effect.logWarning("Refused a tunnel: no DNS record left", quota);
      return false;
    }),
  });
});

export const layer = Layer.effect(MatterDnsRecords, make);
