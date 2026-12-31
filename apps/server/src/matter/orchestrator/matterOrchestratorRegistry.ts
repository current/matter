import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import * as Effect from "effect/Effect";

/**
 * MatterOrchestratorService keeps these while it runs, so runtime policy and turn starts read
 * Orchestrate mode without depending on the service (upstream tests run without it).
 */
const enabledThreads = new Set<string>();
let turnContext: ((threadId: ThreadId, messageId: string) => Effect.Effect<string>) | null = null;

export const isMatterOrchestratorThread = (threadId: string): boolean =>
  enabledThreads.has(threadId);

export function setMatterOrchestratorThread(threadId: string, enabled: boolean): void {
  if (enabled) enabledThreads.add(threadId);
  else enabledThreads.delete(threadId);
}

export function registerMatterOrchestrator(
  context: ((threadId: ThreadId, messageId: string) => Effect.Effect<string>) | null,
  threadIds: ReadonlyArray<string> = [],
): void {
  turnContext = context;
  enabledThreads.clear();
  for (const id of threadIds) enabledThreads.add(id);
}

/** The hidden per-turn orchestrator block of a thread in Orchestrate mode; "" otherwise. */
export const matterOrchestratorTurnContext = (
  threadId: ThreadId,
  messageId: string,
  skip: boolean,
) =>
  skip || turnContext === null || !enabledThreads.has(threadId)
    ? Effect.succeed("")
    : turnContext(threadId, messageId).pipe(Effect.orElseSucceed(() => ""));
