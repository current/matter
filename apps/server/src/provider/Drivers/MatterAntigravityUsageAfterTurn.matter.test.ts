import { assert, describe, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as TestClock from "effect/testing/TestClock";

import { makeMatterAntigravityUsageAfterTurn } from "./MatterAntigravityUsageAfterTurn.ts";

describe("makeMatterAntigravityUsageAfterTurn", () => {
  it.effect("reads once, 30 seconds after the last of a burst of turns", () =>
    Effect.gen(function* () {
      const reads = yield* Queue.unbounded<void>();
      const afterTurn = yield* makeMatterAntigravityUsageAfterTurn(
        Queue.offer(reads, undefined).pipe(Effect.asVoid),
      );
      yield* afterTurn;
      yield* TestClock.adjust("20 seconds");
      yield* afterTurn;
      yield* TestClock.adjust("29 seconds");
      assert.strictEqual(yield* Queue.size(reads), 0);
      yield* TestClock.adjust("1 second");
      yield* Queue.take(reads);
      yield* TestClock.adjust("5 minutes");
      assert.strictEqual(yield* Queue.size(reads), 0);
    }).pipe(Effect.scoped),
  );

  it.effect("lets a read finish when another turn ends during it", () =>
    Effect.gen(function* () {
      const started = yield* Queue.unbounded<void>();
      const gate = yield* Deferred.make<void>();
      const finished = yield* Deferred.make<void>();
      const afterTurn = yield* makeMatterAntigravityUsageAfterTurn(
        Queue.offer(started, undefined).pipe(
          Effect.andThen(Deferred.await(gate)),
          Effect.andThen(Deferred.succeed(finished, undefined)),
          Effect.asVoid,
        ),
      );
      yield* afterTurn;
      yield* TestClock.adjust("30 seconds");
      yield* Queue.take(started);
      yield* afterTurn;
      yield* Deferred.succeed(gate, undefined);
      yield* Deferred.await(finished);
    }).pipe(Effect.scoped),
  );
});
