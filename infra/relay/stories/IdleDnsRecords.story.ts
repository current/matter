import { describe, expect, it } from "@effect/vitest";
import { eq } from "drizzle-orm";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";

import * as ManagedEndpointProvider from "../src/environments/ManagedEndpointProvider.ts";
import * as MatterDnsRecords from "../src/environments/MatterDnsRecords.ts";
import { relayManagedEndpointAllocations } from "../src/persistence/schema.ts";
import * as Story from "../testkit/story/Story.ts";

const owner = Story.User.ref("user_idle_records");
const newcomer = Story.User.ref("user_newcomer");
const away = Story.Host.ref("env-away");
const online = Story.Host.ref("env-online");
const late = Story.Host.ref("env-late");

const provider = ManagedEndpointProvider.ManagedEndpointProvider;
const key = (host: Story.HostRef) => ({ userId: owner.userId, environmentId: host.id });

/** The host shuts down and releases its tunnel; the reaper leaves the same state behind. */
const leaves = (host: Story.HostRef) => [
  Story.User.releaseTunnel(owner, host),
  Story.ok({ ok: true }),
];

const sweeps = (expected: { readonly idle: number; readonly low: number }) =>
  Story.do(`sweep frees ${expected.idle} idle, ${expected.low} low`, ({ ctx }) =>
    ctx
      .run(MatterDnsRecords.MatterDnsRecords.use((_) => _.sweep))
      .pipe(Effect.map((freed) => expect(freed).toEqual(expected))),
  );

const hasRecord = (host: Story.HostRef, expected: boolean) =>
  Story.expect(`${host.id} ${expected ? "has" : "has no"} DNS record`, (state) => {
    const { hostname } = state.getLinkedHost(host);
    const names = [...state.ctx.cloudflare.dnsRecords.values()].map((record) => record.name);
    expect(names.filter((name) => name === hostname)).toHaveLength(expected ? 1 : 0);
  });

const quota = (limit: number) =>
  Story.do(`quota ${limit}`, ({ ctx }) => {
    ctx.cloudflare.dnsQuota = limit;
  });

const linked = [
  Story.User.exists(owner),
  Story.User.link(owner, online),
  Story.User.link(owner, away),
];

describe("Spec: DNS records of computers that stay away", () => {
  const story = Story.make({ name: "idle-dns-records" });

  it.effect("frees a record after two weeks and gives the same address back on return", () =>
    story(
      ...linked,
      // Weeks online on one tunnel are not weeks away.
      Story.advance("20 days"),
      sweeps({ idle: 0, low: 0 }),
      leaves(away),
      Story.Host.respondWith(away, { offline: true }),
      Story.advance("13 days"),
      sweeps({ idle: 0, low: 0 }),
      hasRecord(away, true),
      Story.advance("2 days"),
      sweeps({ idle: 1, low: 0 }),
      hasRecord(away, false),
      hasRecord(online, true),
      sweeps({ idle: 0, low: 0 }),

      // Offline, never unauthorized: the client keeps the computer and retries.
      Story.User.exchangeDpop(owner),
      Story.User.checkStatus(owner, away),
      Story.ok({ status: "offline" }),
      Story.User.connect(owner, away),
      Story.status(502),

      Story.Host.recoverTunnel(away),
      Story.response(
        "the address is unchanged and visible before the host hears of it",
        (res, state) => {
          expect(res.status).toBe(200);
          const { endpoint, hostname } = state.getLinkedHost(away);
          expect((res.body as { readonly endpoint: unknown }).endpoint).toEqual(endpoint);
          const dns = state.ctx.cloudflare.calls.filter((call) => call.target === hostname);
          expect(dns.slice(-2).map((call) => call.op)).toEqual(["dns.create", "dns.published"]);
        },
      ),
      hasRecord(away, true),
      sweeps({ idle: 0, low: 0 }),
    ),
  );

  it.effect("recovers from a crash after Cloudflare deleted the record", () => {
    // Cloudflare did it, the relay never heard back: the database still names the record.
    const crashOnDelete = Story.do("next delete loses its answer", ({ ctx }) => {
      ctx.cloudflare.onDnsOp = (op, target) => {
        if (op !== "dns.delete" || target === undefined) return undefined;
        ctx.cloudflare.dnsRecords.delete(target);
        ctx.cloudflare.onDnsOp = undefined;
        return Effect.fail(
          new ManagedEndpointProvider.ManagedEndpointDnsClientError({
            operation: "delete-record",
            dnsRecordId: target,
            cause: new Error("connection reset"),
          }),
        );
      };
    });
    return story(
      ...linked,
      leaves(away),
      Story.advance("15 days"),
      crashOnDelete,
      sweeps({ idle: 0, low: 0 }),
      // Back before the next sweep.
      Story.Host.recoverTunnel(away),
      Story.status(200),
      hasRecord(away, true),

      leaves(away),
      Story.advance("15 days"),
      crashOnDelete,
      sweeps({ idle: 0, low: 0 }),
      sweeps({ idle: 1, low: 0 }),
      Story.Host.recoverTunnel(away),
      Story.status(200),
      hasRecord(away, true),
    );
  });

  it.effect("leaves a computer alone that returns or is unlinked during the sweep", () => {
    let target: ManagedEndpointProvider.ManagedEndpointDeprovisionTarget | null = null;
    return story(
      ...linked,
      Story.User.link(owner, late),
      leaves(away),
      Story.advance("1 minute"),
      leaves(late),
      Story.advance("15 days"),
      Story.do("an unlink of the first reads its row; the second returns mid-sweep", ({ ctx }) =>
        Effect.gen(function* () {
          target = yield* ctx.run(provider.use((_) => _.prepareDeprovision(key(away))));
          ctx.cloudflare.onDnsOp = (op) => {
            if (op !== "dns.delete") return undefined;
            ctx.cloudflare.onDnsOp = undefined;
            return Effect.gen(function* () {
              const updatedAt = DateTime.formatIso(yield* DateTime.now);
              yield* Effect.promise(() =>
                ctx.db
                  .update(relayManagedEndpointAllocations)
                  .set({ updatedAt })
                  .where(eq(relayManagedEndpointAllocations.environmentId, late.id)),
              );
            });
          };
        }),
      ),
      sweeps({ idle: 1, low: 0 }),
      hasRecord(away, false),
      hasRecord(late, true),
      Story.do("the unlink still removes its row", ({ ctx }) =>
        ctx
          .run(provider.use((_) => _.deprovision({ ...key(away), target })))
          .pipe(Effect.map((removed) => expect(removed).toBe(true))),
      ),
    );
  });

  it.effect(
    "frees the longest away first when records run low, and refuses links with a reason",
    () =>
      story(
        ...linked,
        Story.User.link(owner, late),
        leaves(away),
        Story.advance("1 day"),
        leaves(late),
        Story.advance("2 hours"),
        // Three of three records used; 80% of that is two.
        quota(3),
        sweeps({ idle: 0, low: 2 }),
        hasRecord(online, true),
        hasRecord(away, false),
        hasRecord(late, false),

        // The reserve is for computers that return, not for new links.
        quota(2),
        Story.do("no Cloudflare calls yet", ({ ctx }) => {
          ctx.cloudflare.calls.length = 0;
        }),
        Story.User.exists(newcomer),
        Story.User.startLink(newcomer),
        Story.ok(),
        Story.User.completeLink(newcomer, Story.Host.ref("env-new")),
        Story.status(503),
        Story.response("says why, and made nothing", (res, { ctx }) => {
          expect(res.body).toMatchObject({ provisioningStage: "check-dns-capacity" });
          expect(ctx.cloudflare.calls.map((call) => call.op)).not.toContain("tunnel.create");
          return Effect.promise(() =>
            ctx.db
              .select()
              .from(relayManagedEndpointAllocations)
              .where(eq(relayManagedEndpointAllocations.userId, newcomer.userId)),
          ).pipe(Effect.map((rows) => expect(rows).toEqual([])));
        }),
        Story.Host.recoverTunnel(late),
        Story.status(200),
        hasRecord(late, true),

        // Full to the last record: a return waits for the next sweep, and the app keeps retrying.
        Story.Host.recoverTunnel(away),
        Story.status(500),
        quota(3),
        Story.Host.recoverTunnel(away),
        Story.status(200),
        hasRecord(away, true),
        hasRecord(online, true),
      ),
  );
});
