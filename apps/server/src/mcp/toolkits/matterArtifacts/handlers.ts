import {
  MATTER_ROOM_THREAD_PREFIX,
  OrchestratorMcpFailure,
  type MatterChatArtifactDetail,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { MatterChatArtifacts } from "../../../matter/artifacts/MatterChatArtifacts.ts";
import type { MatterBotError } from "../../../matter/bots/MatterBotStore.ts";
import * as Invocation from "../../McpInvocationContext.ts";
import * as Access from "../../McpToolAccess.ts";
import { loadCaller } from "../../threadAccess.ts";
import { MatterArtifactsToolkit } from "./tools.ts";

const caller = Effect.gen(function* () {
  const { thread } = yield* Invocation.requireThreadScope(
    yield* Invocation.McpInvocationContext,
    "Chat artifacts",
  );
  if (thread.sessionProfile === "bot" || thread.threadId.startsWith(MATTER_ROOM_THREAD_PREFIX))
    return yield* new OrchestratorMcpFailure({
      code: "capability_denied",
      message: "Use bot artifact tools in bot chats.",
    });
  return { threadId: thread.threadId, service: yield* MatterChatArtifacts };
});
const failure = (e: MatterBotError) =>
  new OrchestratorMcpFailure({
    code: "invalid_request",
    message:
      e.reason === "invalid_request" && typeof e.cause === "string"
        ? e.cause
        : `Artifact operation failed (${e.reason}).`,
  });
/** The turn a save belongs to, so the chat shows its card there. */
const activeRun = Effect.map(loadCaller(), ({ caller }) => caller?.activeRunId);
const summary = ({ content: _, ...artifact }: MatterChatArtifactDetail) => ({ artifact });
export const layer = Access.toLayer(MatterArtifactsToolkit, {
  matter_artifact_create: Access.actsAsCaller((input) =>
    Effect.gen(function* () {
      const { service, threadId } = yield* caller;
      const runId = yield* activeRun;
      return summary(yield* service.create(threadId, input, runId).pipe(Effect.mapError(failure)));
    }),
  ),
  matter_artifact_update: Access.actsAsCaller(({ artifactId, ...input }) =>
    Effect.gen(function* () {
      const { service, threadId } = yield* caller;
      const runId = yield* activeRun;
      return summary(
        yield* service.update(threadId, artifactId, input, runId).pipe(Effect.mapError(failure)),
      );
    }),
  ),
  matter_artifact_read: Access.readsAsCaller(({ artifactId, version }) =>
    Effect.gen(function* () {
      const { service, threadId } = yield* caller;
      return {
        artifact: yield* service.read(threadId, artifactId, version).pipe(Effect.mapError(failure)),
      };
    }),
  ),
  matter_artifact_list: Access.readsAsCaller(() =>
    Effect.gen(function* () {
      const { service, threadId } = yield* caller;
      return { artifacts: yield* service.list(threadId).pipe(Effect.mapError(failure)) };
    }),
  ),
});
