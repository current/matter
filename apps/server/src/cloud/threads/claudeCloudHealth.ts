import { claudeCloudAccountInstanceId } from "@t3tools/contracts/matterClaudeCloudInstances";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Latch from "effect/Latch";
import * as PubSub from "effect/PubSub";
import * as Stream from "effect/Stream";

/**
 * A Claude Cloud instance is the same sign-in as its account's own, so it takes that one's health
 * checks and usage reads instead of starting the CLI a second time for the same answer.
 */

/** Longer than a check takes; after it the instance looks for itself. */
const WAIT = "60 seconds";
const USAGE_FRESH_MS = 60_000;

type Health = Pick<ServerProvider, "status" | "auth" | "version" | "installed" | "message">;

class Shared {
  latest: { readonly value: unknown; readonly at: number } | null = null;
  running = false;
  readonly settled = Latch.makeUnsafe(false);
}
const checks = new Map<string, Shared>();
const usage = new Map<string, Shared>();
const sharedFor = (all: Map<string, Shared>, instanceId: string): Shared => {
  const known = all.get(instanceId);
  if (known !== undefined) return known;
  const made = new Shared();
  all.set(instanceId, made);
  return made;
};

const changes = Effect.runSync(PubSub.unbounded<string>());

const reads = ({ status, auth, version, installed, message }: Health) =>
  JSON.stringify([status, auth.status, auth.email, version, installed, message]);

/** Runs a check and keeps its answer for the account's Claude Cloud instance. */
const keep = Effect.fn("claudeCloudHealth.keep")(
  function* <A, E, R>(shared: Shared, check: Effect.Effect<A, E, R>) {
    shared.running = true;
    yield* shared.settled.close;
    const value = yield* check;
    shared.latest = { value, at: yield* Clock.currentTimeMillis };
    return value;
  },
  (effect, shared) =>
    Effect.ensuring(
      effect,
      Effect.suspend(() => {
        shared.running = false;
        return shared.settled.open;
      }),
    ),
);

export const shareClaudeCheck =
  (instanceId: ProviderInstanceId) =>
  <A extends Health, E, R>(check: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
    Effect.gen(function* () {
      const account = claudeCloudAccountInstanceId(instanceId);
      const shared = sharedFor(checks, account ?? instanceId);
      if (account === undefined) {
        const before = shared.latest?.value as A | undefined;
        const found = yield* keep(shared, check);
        if (before !== undefined && reads(before) !== reads(found)) {
          yield* PubSub.publish(changes, instanceId);
        }
        return found;
      }
      yield* shared.settled.await.pipe(Effect.timeoutOption(WAIT));
      return (shared.latest?.value as A | undefined) ?? (yield* check);
    });

/** A read asked of the cloud instance alone is still made, unless the account's is a minute old. */
export const shareClaudeUsage =
  (instanceId: ProviderInstanceId) =>
  <A, E, R>(check: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
    Effect.gen(function* () {
      const account = claudeCloudAccountInstanceId(instanceId);
      const shared = sharedFor(usage, account ?? instanceId);
      if (account === undefined) return yield* keep(shared, check);
      if (shared.running) yield* shared.settled.await.pipe(Effect.timeoutOption(WAIT));
      const { latest } = shared;
      const now = yield* Clock.currentTimeMillis;
      return latest !== null && now - latest.at < USAGE_FRESH_MS
        ? (latest.value as A)
        : yield* check;
    });

/** Fires when an account's check reads differently, such as after a sign-in. */
export const claudeHealthChanges = (account: ProviderInstanceId) =>
  Stream.fromPubSub(changes).pipe(Stream.filter((instanceId) => instanceId === account));
