import {
  isDeliveredProviderTurn,
  type OrchestrationV2AppThread,
  type OrchestrationV2ProviderThread,
  type OrchestrationV2ProviderTurn,
  type OrchestrationV2RunAttempt,
} from "@t3tools/contracts/orchestrationV2";

type Attempt = Pick<OrchestrationV2RunAttempt, "id" | "rootNodeId" | "providerThreadId">;
type Turn = Pick<
  OrchestrationV2ProviderTurn,
  | "nodeId"
  | "providerThreadId"
  | "runAttemptId"
  | "status"
  | "model"
  | "turnTokenUsage"
  | "promptDropped"
>;

// A session snapshot may include other work. Never sum snapshots or spread cost across turns.
export function botSessionCost(
  thread: Pick<OrchestrationV2AppThread, "id" | "activeProviderThreadId">,
  providers: readonly Pick<OrchestrationV2ProviderThread, "id" | "appThreadId" | "contextUsage">[],
) {
  return providers.find(
    (provider) =>
      provider.id === thread.activeProviderThreadId && provider.appThreadId === thread.id,
  )?.contextUsage?.cost;
}

function emptyTotals() {
  return {
    input: null as number | null,
    output: null as number | null,
    turns: 0,
    complete: 0,
  };
}

function addTurn(totals: ReturnType<typeof emptyTotals>, usage: Turn["turnTokenUsage"]) {
  totals.turns++;
  if (!usage || usage.usageStatus === "unavailable") return;
  if (usage.usageStatus === "complete") totals.complete++;
  // Cache reads and writes are in input, reasoning is in output. otherUsage can overlap child turns.
  if (usage.inputTokens !== undefined) totals.input = (totals.input ?? 0) + usage.inputTokens;
  if (usage.outputTokens !== undefined) totals.output = (totals.output ?? 0) + usage.outputTokens;
}

export function botChatUsage(attempts: readonly Attempt[], turns: readonly Turn[]) {
  const roots = new Map(attempts.map((attempt) => [attempt.id, attempt]));
  const total = emptyTotals();
  // A multi-model turn has one set of counters. Keep it together, separate from unknown models.
  const models = new Map<string | null | undefined, ReturnType<typeof emptyTotals>>();
  for (const turn of turns) {
    const usage = turn.turnTokenUsage;
    if (
      turn.status === "running" ||
      turn.status === "pending" ||
      !isDeliveredProviderTurn(turn) ||
      usage?.localCommand ||
      turn.runAttemptId === null
    )
      continue;
    const root = roots.get(turn.runAttemptId);
    if (root?.providerThreadId !== turn.providerThreadId || root.rootNodeId !== turn.nodeId)
      continue;

    const reported = usage?.models;
    const model = reported && reported.length > 1 ? null : (reported?.[0] ?? turn.model);
    const group = models.get(model) ?? emptyTotals();
    addTurn(total, usage);
    addTurn(group, usage);
    models.set(model, group);
  }
  return { total, models };
}
