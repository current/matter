import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { BackgroundGitWork } from "../../vcs/VcsProcess.ts";
import * as WorkspaceLease from "../../workspace/workspaceLease.ts";

/** How long one sweep steps aside in all for chats that are starting; a held start can last hours. */
const STEP_ASIDE_LIMIT = 60;

/** An automatic sweep's checks wait while a chat is starting, and use Git's background lane. */
export const makeSweepManners = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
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

  return (trigger: "automatic" | "manual") => {
    let stepsAside = 0;
    const stepAside = Effect.gen(function* () {
      while (stepsAside < STEP_ASIDE_LIMIT && (yield* chatIsStarting)) {
        stepsAside++;
        yield* Effect.sleep("1 second");
      }
    });
    return <A, E, R>(checks: Effect.Effect<A, E, R>) =>
      trigger === "manual"
        ? checks
        : stepAside.pipe(Effect.andThen(checks), Effect.provideService(BackgroundGitWork, true));
  };
});

/** A chat may be waiting for this worktree, so work under its lease skips the background lane. */
export const withWorkspaceLease: typeof WorkspaceLease.withWorkspaceLease = (cwd, work) =>
  WorkspaceLease.withWorkspaceLease(cwd, Effect.provideService(work, BackgroundGitWork, false));
