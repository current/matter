import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { BackgroundGitWork } from "../../vcs/VcsProcess.ts";
import { makeCommitAnswers, makeSharedGitReads, SharedGitReads } from "./sharedGitReads.ts";

/** How long one sweep steps aside in all for chats that are starting; a held start can last hours. */
const STEP_ASIDE_LIMIT = 60;

class OwnReadsRequired extends Schema.TaggedError<OwnReadsRequired>()("OwnReadsRequired", {}) {}
const isOwnReadsRequired = Schema.is(OwnReadsRequired);

/**
 * Stands before every step that deletes or writes. A worktree that shared answers would let go of
 * is looked at again from the start, with each question put to Git for that worktree alone.
 */
export const requireOwnReads: Effect.Effect<void, OwnReadsRequired> = Effect.flatMap(
  SharedGitReads,
  (shared) => (shared === null ? Effect.void : Effect.fail(new OwnReadsRequired())),
);

export const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const commitAnswers = makeCommitAnswers();
  // Someone who just sent a message waits for these; a running turn waits on its provider.
  const chatIsStarting = sql<{ found: number }>`
    SELECT 1 AS found FROM orchestration_v2_projection_runs
      INDEXED BY orchestration_v2_projection_runs_recovery_idx
    WHERE status IN ('queued', 'preparing', 'starting', 'running', 'waiting')
      AND status IN ('preparing', 'starting')
    LIMIT 1
  `.pipe(
    NodeSqliteClient.readOnly,
    Effect.map((rows) => rows.length > 0),
    Effect.orElseSucceed(() => false),
  );

  const begin = Effect.fn("SweepReads.begin")(function* (trigger: "automatic" | "manual") {
    const shared = yield* makeSharedGitReads(commitAnswers);
    const background = trigger === "automatic";
    let stepsAside = 0;
    const stepAside = Effect.gen(function* () {
      while (stepsAside < STEP_ASIDE_LIMIT && (yield* chatIsStarting)) {
        stepsAside++;
        yield* Effect.sleep("1 second");
      }
    });
    /** Runs one worktree's checks on shared answers, then alone if they found it removable. */
    const screen = <A, E, R>(checks: Effect.Effect<A, E | OwnReadsRequired, R>) =>
      (background ? stepAside : Effect.void).pipe(
        Effect.andThen(
          checks.pipe(
            Effect.provideService(SharedGitReads, shared),
            Effect.provideService(BackgroundGitWork, background),
          ),
        ),
        Effect.catchIf(isOwnReadsRequired, () => checks),
      );
    return { screen };
  });
  return { begin };
});
