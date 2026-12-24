import {
  type OrchestrationV2DomainEvent,
  type OrchestrationV2ExecutionNode,
  type OrchestrationV2ProviderThread,
  type OrchestrationV2Run,
  type OrchestrationV2RunAttempt,
  type OrchestrationV2TurnItem,
} from "@t3tools/contracts";
import * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";
import type * as DateTime from "effect/DateTime";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

/**
 * Claude can open a turn by itself, for background work that ended, before a run shows it. A guest
 * who can't see that work must not start beside it, or its words and approvals land in their turn.
 */
const isProtocolError = Schema.is(ProviderAdapter.ProviderAdapterProtocolError);

export const isWakeRunningError = (error: unknown): boolean =>
  (isProtocolError(error) && error.reason === "wake_running") ||
  (Predicate.hasProperty(error, "cause") && isWakeRunningError(error.cause));

/** Puts a run the provider refused before its prompt back at the head of the queue. */
export function returnToQueueEvents(input: {
  readonly run: OrchestrationV2Run;
  readonly attempt: OrchestrationV2RunAttempt;
  readonly rootNode: OrchestrationV2ExecutionNode;
  readonly providerThread: OrchestrationV2ProviderThread;
  readonly turnItems: ReadonlyArray<OrchestrationV2TurnItem>;
  readonly now: DateTime.Utc;
}): ReadonlyArray<Omit<OrchestrationV2DomainEvent, "id">> {
  const { run, attempt, rootNode, providerThread, now } = input;
  const scope = {
    threadId: run.threadId,
    runId: run.id,
    providerInstanceId: run.providerInstanceId,
    occurredAt: now,
  };
  const prompt = input.turnItems.find(
    (item) => item.type === "user_message" && item.messageId === run.userMessageId,
  );
  return [
    {
      ...scope,
      type: "provider-thread.updated",
      payload: { ...providerThread, status: "idle", updatedAt: now },
    },
    {
      ...scope,
      type: "run-attempt.updated",
      nodeId: rootNode.id,
      payload: { ...attempt, status: "pending", startedAt: null },
    },
    {
      ...scope,
      type: "node.updated",
      nodeId: rootNode.id,
      payload: { ...rootNode, status: "pending", startedAt: null },
    },
    ...(prompt?.type === "user_message"
      ? [
          {
            ...scope,
            type: "turn-item.updated" as const,
            payload: {
              ...prompt,
              inputIntent: "queued_turn" as const,
              status: "pending" as const,
              startedAt: null,
              completedAt: null,
              updatedAt: now,
            },
          },
        ]
      : []),
    {
      ...scope,
      type: "run.updated",
      nodeId: rootNode.id,
      payload: { ...run, status: "queued", queuePosition: 1, startedAt: null },
    },
  ];
}
