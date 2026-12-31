import type { MatterOrchestratorAsk } from "@t3tools/contracts/matterOrchestrator";
import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import * as Effect from "effect/Effect";

import * as MatterOrchestratorService from "../../../matter/orchestrator/MatterOrchestratorService.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { MatterOrchestratorToolkit } from "./tools.ts";

const toFailure = (error: MatterOrchestratorService.MatterOrchestratorError) =>
  error.reason === "not_found"
    ? new OrchestratorMcpFailure({
        code: "invalid_request",
        message: `No ask has messageId ${error.detail ?? ""}. Call matter_ask_list for ids.`,
      })
    : new OrchestratorMcpFailure({
        code: "orchestration_error",
        message: "The ask ledger could not be read or saved.",
      });

const summarize = (ask: MatterOrchestratorAsk) => ({
  messageId: ask.messageId,
  text: ask.text,
  state: ask.state,
  taskId: ask.taskId,
  childThreadId: ask.childThreadId,
  note: ask.note,
  createdAt: ask.createdAt,
});

/** The calling thread, which must be in Orchestrate mode to keep a ledger. */
const orchestratorThread = Effect.gen(function* () {
  const scope = yield* McpInvocationContext.McpInvocationContext;
  const service = yield* MatterOrchestratorService.MatterOrchestratorService;
  const threadId = scope.thread?.threadId;
  const state =
    threadId === undefined ? null : yield* service.get(threadId).pipe(Effect.mapError(toFailure));
  if (threadId === undefined || state === null || !state.enabled)
    return yield* new OrchestratorMcpFailure({
      code: "invalid_request",
      message: "This thread is not in Orchestrate mode, so it keeps no ask ledger.",
    });
  return { service, state };
});

export const layer = McpToolAccess.toLayer(MatterOrchestratorToolkit, {
  matter_ask_list: McpToolAccess.readsAsCaller(({ includeClosed }) =>
    Effect.gen(function* () {
      const { state } = yield* orchestratorThread;
      return {
        asks: state.asks
          .filter(
            (ask) => includeClosed === true || (ask.state !== "done" && ask.state !== "dropped"),
          )
          .map(summarize),
      };
    }),
  ),
  matter_ask_update: McpToolAccess.actsAsCaller(({ messageId, ...update }) =>
    Effect.gen(function* () {
      const { service, state } = yield* orchestratorThread;
      const ask = yield* service
        .updateAsk(state.threadId, messageId, update)
        .pipe(Effect.mapError(toFailure));
      return { ask: summarize(ask) };
    }),
  ),
  matter_thread_orchestrate: McpToolAccess.writesThreads(
    ({ threadId }) => [threadId],
    ({ threadId, enabled }) =>
      Effect.gen(function* () {
        const scope = yield* McpInvocationContext.McpInvocationContext;
        // A lead may not lift its own restriction, and a subagent's thread does the work.
        if (scope.thread?.threadId === threadId)
          return yield* new OrchestratorMcpFailure({
            code: "invalid_request",
            message: "Only the user can change Orchestrate mode on your own thread.",
          });
        const threads = yield* ThreadManagementService.ThreadManagementService;
        const target = yield* threads
          .getThreadShell(threadId)
          .pipe(Effect.orElseSucceed(() => null));
        if (target === null || target.deletedAt !== null)
          return yield* new OrchestratorMcpFailure({
            code: "invalid_request",
            message: `No thread ${threadId}.`,
          });
        if (target.lineage.relationshipToParent === "subagent")
          return yield* new OrchestratorMcpFailure({
            code: "invalid_request",
            message: "A subagent's thread does the work itself; Orchestrate is for lead threads.",
          });
        const service = yield* MatterOrchestratorService.MatterOrchestratorService;
        const state = yield* service.setEnabled(threadId, enabled).pipe(Effect.mapError(toFailure));
        return { threadId: state.threadId, enabled: state.enabled };
      }),
  ),
});
