import { and, asc, eq, isNotNull, lte } from "drizzle-orm";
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
export const IDLE_DAYS = 14;
// Below this share of the zone's quota only IDLE_DAYS counts. From it on, the computers away
// longest lose their record first, however recent.
const LOW_SHARE = 0.8;
const LOW_IDLE_HOURS = 1;
/** Kept free for computers that return, so a new link never takes the record one of them needs. */
export const RESERVED_RECORDS = 10;
const SWEEP_LIMIT = 50;

/**
 * Frees the DNS record of a linked computer that has been away for a while. The zone's record
 * quota, not the tunnel quota, caps how many computers can be linked. Provisioning makes the
 * record again under the same hostname, so links, guest links and webhooks keep working.
 */
export class MatterDnsRecords extends Context.Service<
  MatterDnsRecords,
  {
    readonly sweep: Effect.Effect<{ readonly idle: number; readonly low: number }>;
    /** False when this allocation needs a new record and none can be had. */
    readonly makeRoom: (input: ManagedEndpointAllocation) => Effect.Effect<boolean>;
  }
>()("t3code-relay/environments/MatterDnsRecords") {}

// A released tunnel is deleted, so its computer is offline and no client is connected. Coming back
// touches updatedAt before anything else (`reserve`) and clears tunnelReleasedAt.
const awaySince = (cutoff: string) =>
  and(
    isNotNull(allocation.dnsRecordId),
    lte(allocation.tunnelReleasedAt, cutoff),
    lte(allocation.updatedAt, cutoff),
  );

const make = Effect.gen(function* () {
  const db = yield* RelayDb.RelayDb;
  const dns = yield* ManagedEndpointProvider.ManagedEndpointDnsClient;

  const cutoff = (ago: { readonly days?: number; readonly hours?: number }) =>
    Effect.map(DateTime.now, (now) => DateTime.formatIso(DateTime.subtract(now, ago)));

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

  const free = Effect.fn("relay.matter_dns_records.free")(function* (
    row: {
      readonly userId: string;
      readonly environmentId: string;
      readonly dnsRecordId: string | null;
    },
    idleSince: string,
  ) {
    const { dnsRecordId } = row;
    if (dnsRecordId === null) return false;
    const owned = and(
      eq(allocation.userId, row.userId),
      eq(allocation.environmentId, row.environmentId),
      eq(allocation.dnsRecordId, dnsRecordId),
    );
    return yield* db.$client
      .withTransaction(
        Effect.gen(function* () {
          // The lock makes a returning computer's `reserve` wait and then see the record gone;
          // one that reserved first no longer matches `awaySince`.
          const claimed = yield* db
            .select({ environmentId: allocation.environmentId })
            .from(allocation)
            .where(and(owned, awaySince(idleSince)))
            .for("update", { skipLocked: true });
          if (claimed.length === 0) return false;
          // Cloudflare first: a crash before the commit leaves an id that is gone, which both the
          // next sweep and provisioning accept. The other order would leak the record.
          yield* ManagedEndpointProvider.ignoreNotFound(dns.deleteRecord(dnsRecordId));
          // The generation stays, so an unlink that already read this row still owns its teardown.
          yield* db.update(allocation).set({ dnsRecordId: null }).where(owned);
          return true;
        }),
      )
      .pipe(
        // One failing record must not keep the ones after it.
        Effect.catch((error) =>
          Effect.logWarning("Could not free an idle DNS record", {
            environmentId: row.environmentId,
            dnsRecordId,
            error: error.message,
          }).pipe(Effect.as(false)),
        ),
      );
  });

  const freeOldest = Effect.fnUntraced(function* (idleSince: string, limit: number) {
    const rows = yield* db
      .select({
        userId: allocation.userId,
        environmentId: allocation.environmentId,
        dnsRecordId: allocation.dnsRecordId,
      })
      .from(allocation)
      .where(awaySince(idleSince))
      .orderBy(asc(allocation.tunnelReleasedAt))
      .limit(limit)
      .pipe(
        Effect.catch((error) =>
          Effect.logWarning("Could not list idle DNS records", { error: error.message }).pipe(
            Effect.as([]),
          ),
        ),
      );
    const freed = yield* Effect.forEach(rows, (row) => free(row, idleSince));
    return freed.filter(Boolean).length;
  });

  return MatterDnsRecords.of({
    sweep: Effect.gen(function* () {
      const idle = yield* freeOldest(yield* cutoff({ days: IDLE_DAYS }), SWEEP_LIMIT);
      const quota = yield* usage;
      if (quota === null) return { idle, low: 0 };
      const over = quota.used - Math.floor(quota.limit * LOW_SHARE);
      if (over < 0) return { idle, low: 0 };
      const low = yield* freeOldest(
        yield* cutoff({ hours: LOW_IDLE_HOURS }),
        Math.min(over + 1, SWEEP_LIMIT),
      );
      yield* Effect.logWarning("DNS records are running low", { ...quota, freed: low });
      return { idle, low };
    }).pipe(Effect.withSpan("relay.matter_dns_records.sweep")),
    makeRoom: Effect.fn("relay.matter_dns_records.make_room")(function* (input) {
      if (input.dnsRecordId !== null) return true;
      const quota = yield* usage;
      if (quota === null) return true;
      const reserved = input.tunnelId === null ? RESERVED_RECORDS : 0;
      if (quota.used < quota.limit - reserved) return true;
      if ((yield* freeOldest(yield* cutoff({ hours: LOW_IDLE_HOURS }), 1)) > 0) return true;
      yield* Effect.logWarning("Refused a tunnel: no DNS record left", quota);
      return false;
    }),
  });
});

export const layer = Layer.effect(MatterDnsRecords, make);
