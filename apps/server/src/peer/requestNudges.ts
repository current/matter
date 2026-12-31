import type { OrchestrationV2DomainEvent } from "@t3tools/contracts/orchestrationV2";
import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";

import type * as EventSink from "../orchestration-v2/EventSink.ts";

/**
 * A queue offered each change that may alter what waits on the user: a domain event `affects`
 * picks, a linked machine's report changing, and every `recheck`. Both sources are subscribed
 * before it returns, so a look taken after it misses no change.
 */
export const requestNudges = Effect.fn("requestNudges")(function* (input: {
  readonly events: EventSink.EventSinkV2["Service"];
  readonly reportChanges: Effect.Effect<Stream.Stream<void>, never, Scope.Scope>;
  readonly affects: (event: OrchestrationV2DomainEvent) => boolean;
  readonly recheck: Duration.Input;
}) {
  const nudged = yield* Queue.sliding<void>(1);
  const reports = yield* input.reportChanges;
  // Events are stored in order: from this sequence on, none is missed.
  const from = yield* input.events.latestSequence().pipe(Effect.orElseSucceed(() => undefined));
  const changes =
    from === undefined
      ? Stream.never
      : input.events.stream({ afterSequence: from }).pipe(
          Stream.filter(({ event }) => input.affects(event)),
          Stream.map(() => undefined),
          // The recheck below still looks.
          Stream.catchCause(() => Stream.never),
        );
  yield* Stream.mergeAll([reports, changes, Stream.tick(input.recheck).pipe(Stream.drop(1))], {
    concurrency: "unbounded",
  }).pipe(
    Stream.runForEach(() => Queue.offer(nudged, undefined)),
    Effect.forkScoped,
  );
  return nudged;
});
