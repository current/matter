import { MATTER_ROOM_THREAD_PREFIX } from "@t3tools/contracts/matterBotRooms";
import type { MatterChatArtifactDetail } from "@t3tools/contracts/matterChatArtifacts";
import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import * as Effect from "effect/Effect";
import { artifactPage, foldPage, unfoldPage } from "../../../matter/artifacts/artifactPage.ts";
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
        : e.reason === "limit"
          ? "This chat has no room for more: it holds 128 artifacts, and 64 MB for each one's versions."
          : `Artifact operation failed (${e.reason}).`,
  });
/** The turn a save belongs to, so the chat shows its card there, and the files it may use. */
const writer = Effect.map(loadCaller(), ({ caller, limits }) => ({
  runId: caller?.activeRunId,
  files: limits.runtimeMode === "full-access" ? ("any" as const) : { folders: [] },
}));
const summary = ({ content: _, ...artifact }: MatterChatArtifactDetail) => ({ artifact });
export const layer = Access.toLayer(MatterArtifactsToolkit, {
  matter_artifact_create: Access.actsAsCaller((input) =>
    Effect.gen(function* () {
      const { service, threadId } = yield* caller;
      const { runId, files } = yield* writer;
      const { kind, title } = input;
      const content = yield* artifactPage(input, files).pipe(
        Effect.flatMap((page) => unfoldPage(page, 0, () => Effect.die("no versions"))),
      );
      return summary(
        yield* service
          .create(threadId, { kind, title, content }, runId)
          .pipe(Effect.mapError(failure)),
      );
    }),
  ),
  matter_artifact_update: Access.actsAsCaller((input) =>
    Effect.gen(function* () {
      const { service, threadId } = yield* caller;
      const { runId, files } = yield* writer;
      const { artifactId, title, expectedVersion } = input;
      const read = (version?: number) =>
        service.read(threadId, artifactId, version).pipe(Effect.mapError(failure));
      const { kind, version } = yield* read();
      const content = yield* artifactPage({ ...input, kind }, files).pipe(
        Effect.flatMap((page) => unfoldPage(page, version, read)),
      );
      return summary(
        yield* service
          .update(threadId, artifactId, { title, content, expectedVersion }, runId)
          .pipe(Effect.mapError(failure)),
      );
    }),
  ),
  matter_artifact_read: Access.readsAsCaller(({ artifactId, version }) =>
    Effect.gen(function* () {
      const { service, threadId } = yield* caller;
      return {
        artifact: yield* service
          .read(threadId, artifactId, version)
          .pipe(Effect.map(foldPage), Effect.mapError(failure)),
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
