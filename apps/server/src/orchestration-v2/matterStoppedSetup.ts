import type { CommandId, ThreadId } from "@t3tools/contracts/baseSchemas";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";

import type { WorktreeSetupTracker } from "../project/WorktreeSetupTracker.ts";
import type { OrchestratorV2DispatchResult } from "./Orchestrator.ts";
import type { ThreadLaunchService } from "./ThreadLaunchService.ts";

/**
 * Set by a caller that prepares the workspace of a run its command leaves `preparing`.
 * Without it, a message after stopped or failed worktree setup stays held until Retry.
 */
export const PreparesStoppedWorktree = Context.Reference<boolean>(
  "t3/orchestration-v2/PreparesStoppedWorktree",
  { defaultValue: () => false },
);

/** Runs a client's command, then prepares the worktree again if its message needs one. */
export const preparingStoppedWorktree = <E, R>(
  services: {
    readonly launches: Pick<ThreadLaunchService["Service"], "prepareRun">;
    readonly tracker: Pick<WorktreeSetupTracker["Service"], "awaitWorkspaceRelease">;
  },
  command: { readonly commandId: CommandId; readonly threadId: ThreadId },
  dispatch: Effect.Effect<OrchestratorV2DispatchResult, E, R>,
): Effect.Effect<OrchestratorV2DispatchResult, E, R> =>
  dispatch.pipe(
    Effect.provideService(PreparesStoppedWorktree, true),
    Effect.tap((result) => {
      const run = result.storedEvents
        .map(({ event }) => (event.type === "run.updated" ? event.payload : undefined))
        .find((payload) => payload?.status === "preparing");
      if (result.replayed || run === undefined) return Effect.void;
      const { commandId, threadId } = command;
      // The stopped preparation can still be removing its checkout.
      return services.tracker
        .awaitWorkspaceRelease(threadId)
        .pipe(
          Effect.andThen(services.launches.prepareRun({ commandId, threadId, runId: run.id })),
          Effect.forkDetach,
        );
    }),
    Effect.uninterruptible,
  );
