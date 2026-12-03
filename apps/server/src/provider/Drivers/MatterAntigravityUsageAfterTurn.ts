import * as Effect from "effect/Effect";
import * as FiberHandle from "effect/FiberHandle";

/** Long enough for a parent and the subagents it waits on to finish before one read. */
const TURN_DEBOUNCE = "30 seconds";

/**
 * Asks for a usage read 30 seconds after the last of a burst of turns, so Antigravity's limits
 * stay current while agents work with no client watching (health checks run only while one does).
 * `refreshUsage` runs upstream's health check, which spawns nothing and reads `agy usage` at most
 * once per 5 minutes.
 */
export const makeMatterAntigravityUsageAfterTurn = Effect.fn(
  "MatterAntigravityUsageAfterTurn.make",
)(function* <E>(refreshUsage: Effect.Effect<void, E>) {
  const scope = yield* Effect.scope;
  const wait = yield* FiberHandle.make();
  const read = refreshUsage.pipe(Effect.ignoreCause({ log: true }));
  // The read runs on its own fiber, so a later turn restarts only the wait.
  return FiberHandle.run(
    wait,
    Effect.sleep(TURN_DEBOUNCE).pipe(Effect.andThen(Effect.forkIn(read, scope))),
  ).pipe(Effect.asVoid);
});
