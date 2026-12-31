import type { RunId } from "@t3tools/contracts/baseSchemas";
import {
  isDelegatedAppThread,
  type OrchestrationV2ThreadProjection,
} from "@t3tools/contracts/orchestrationV2";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import { isOnPaidOverage, exhaustedUsageWindow } from "@t3tools/shared/usageLimits";

import { buildPredictionTranscript, type PredictionMessage } from "./predictionText.ts";

const PREDICTION_CLAUDE_MODEL = "claude-sonnet-5-5";
const FAST_CLAUDE_MODEL = "claude-haiku-5-5";
const SMALL_CODEX_MODEL = /mini|spark|nano|flash/i;
const FAST_CODEX_MODEL = /luna|mini|spark|nano|flash/i;
const PREFERRED_FAST_CODEX_MODEL = "gpt-6-luna";

export type PredictionRouteTier = "default" | "fast";

export type PredictionRoute =
  | { readonly kind: "claude"; readonly instanceId: ProviderInstanceId; readonly model: string }
  | { readonly kind: "codex"; readonly instanceId: ProviderInstanceId; readonly model: string };

const usable = (provider: ServerProvider, nowMs: number, model: string | undefined) =>
  provider.enabled &&
  provider.installed &&
  provider.status !== "error" &&
  provider.status !== "disabled" &&
  provider.auth.status !== "unauthenticated" &&
  !exhaustedUsageWindow(provider, nowMs, model);

/**
 * An account on its own endpoint may belong to someone else, so chats from other accounts never
 * go there. Claude names the endpoint only once its account check is done.
 */
const mayReceiveOtherChats = (provider: ServerProvider) =>
  provider.auth.endpoint === undefined &&
  (provider.driver !== "claudeAgent" || provider.auth.status !== "unknown");

/**
 * Where a prediction may run, best first: Claude instances (the thread's own account first), then
 * a Codex instance with a small model. Excluded instances never appear, and an account on a custom
 * endpoint only serves its own threads. No prediction costs extra unless the user allowed it.
 */
export function predictionRoutes(input: {
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly threadInstanceId: ProviderInstanceId | null;
  readonly excludedInstanceIds: ReadonlyArray<ProviderInstanceId>;
  /** Instances whose credentials are secret references the predictor cannot read. */
  readonly unreadableInstanceIds?: ReadonlySet<ProviderInstanceId> | undefined;
  readonly tier?: PredictionRouteTier | undefined;
  /** Accounts that may go past their included usage for this; none when left out. */
  readonly mayUsePaidOverage?: (instanceId: ProviderInstanceId) => boolean;
  readonly nowMs: number;
}): ReadonlyArray<PredictionRoute> {
  const fast = input.tier === "fast";
  const hasUsage = (provider: ServerProvider, model: string | undefined) =>
    usable(provider, input.nowMs, model) &&
    (input.mayUsePaidOverage?.(provider.instanceId) === true ||
      !isOnPaidOverage(provider, input.nowMs, model ?? null));
  const claudeModel = fast ? FAST_CLAUDE_MODEL : PREDICTION_CLAUDE_MODEL;
  const excluded = new Set<string>(input.excludedInstanceIds);
  const allowed = input.providers.filter(
    (provider) =>
      !excluded.has(provider.instanceId) &&
      !input.unreadableInstanceIds?.has(provider.instanceId) &&
      (provider.instanceId === input.threadInstanceId || mayReceiveOtherChats(provider)),
  );
  const threadFirst = allowed.toSorted(
    (left, right) =>
      Number(right.instanceId === input.threadInstanceId) -
      Number(left.instanceId === input.threadInstanceId),
  );
  const claude = threadFirst
    .filter((provider) => provider.driver === "claudeAgent" && hasUsage(provider, claudeModel))
    .map((provider) => ({
      kind: "claude" as const,
      instanceId: provider.instanceId,
      model: claudeModel,
    }));
  const codex = threadFirst.flatMap((provider) => {
    if (provider.driver !== "codex") return [];
    const model = fast
      ? (provider.models.find(
          (candidate) =>
            candidate.slug === PREFERRED_FAST_CODEX_MODEL &&
            candidate.supportsTextGeneration !== false,
        )?.slug ??
        provider.models.find(
          (candidate) =>
            FAST_CODEX_MODEL.test(candidate.slug) && candidate.supportsTextGeneration !== false,
        )?.slug)
      : provider.models.find(
          (candidate) =>
            SMALL_CODEX_MODEL.test(candidate.slug) && candidate.supportsTextGeneration !== false,
        )?.slug;
    return model !== undefined && hasUsage(provider, model)
      ? [{ kind: "codex" as const, instanceId: provider.instanceId, model }]
      : [];
  });
  return [...claude, ...codex];
}

/** The thread itself is working; a prediction would answer a stale turn. */
export const ACTIVE_RUN_STATUSES: ReadonlySet<string> = new Set([
  "preparing",
  "queued",
  "starting",
  "running",
]);

/**
 * The agent's turn is over. A `waiting` run ended its turn but still holds for background work
 * (subagents, checkpoint capture); the user can answer it now, so it predicts like `completed`.
 */
export const TURN_ENDED_RUN_STATUSES: ReadonlySet<string> = new Set(["completed", "waiting"]);

export type PredictionReadiness =
  | { readonly ready: true; readonly transcript: string }
  | {
      readonly ready: false;
      readonly reason:
        | "missing"
        | "delegated"
        | "closed"
        | "not-latest"
        | "busy"
        | "pending-request"
        | "no-transcript";
    };

/**
 * Whether a finished run should get a prediction now: a top-level open thread whose latest run is
 * this one, with nothing queued or running and no question or approval waiting on the user.
 * Background subagents still running don't block it: the user can answer the parent meanwhile.
 */
export function predictionReadiness(
  projection: Pick<
    OrchestrationV2ThreadProjection,
    "thread" | "runs" | "runtimeRequests" | "messages"
  >,
  runId: RunId,
): PredictionReadiness {
  const { thread } = projection;
  if (isDelegatedAppThread(thread)) return { ready: false, reason: "delegated" };
  if (thread.deletedAt !== null || thread.archivedAt !== null) {
    return { ready: false, reason: "closed" };
  }
  const run = projection.runs.find((candidate) => candidate.id === runId);
  if (run === undefined) return { ready: false, reason: "missing" };
  if (projection.runs.some((candidate) => ACTIVE_RUN_STATUSES.has(candidate.status))) {
    return { ready: false, reason: "busy" };
  }
  const latest = projection.runs.reduce((newest, candidate) =>
    candidate.ordinal > newest.ordinal ? candidate : newest,
  );
  if (!TURN_ENDED_RUN_STATUSES.has(run.status) || latest.id !== run.id) {
    return { ready: false, reason: "not-latest" };
  }
  if (projection.runtimeRequests.some((request) => request.status === "pending")) {
    return { ready: false, reason: "pending-request" };
  }
  const transcript = buildPredictionTranscript(
    projection.messages.map((message): PredictionMessage => ({
      role: message.role,
      text: message.text,
      streaming: message.streaming,
      synthetic:
        message.notification !== undefined ||
        message.idleCompaction !== undefined ||
        message.delegatedCompletion !== undefined ||
        message.workflowScript === true,
    })),
  );
  return transcript === null
    ? { ready: false, reason: "no-transcript" }
    : { ready: true, transcript };
}

/** Least-recently-used map; reads refresh an entry's position. */
export class PredictionLru<V> {
  readonly #entries = new Map<string, V>();
  readonly #capacity: number;

  constructor(capacity: number) {
    this.#capacity = capacity;
  }

  get(key: string): V | undefined {
    if (!this.#entries.has(key)) return undefined;
    const value = this.#entries.get(key) as V;
    this.#entries.delete(key);
    this.#entries.set(key, value);
    return value;
  }

  has(key: string): boolean {
    return this.#entries.has(key);
  }

  set(key: string, value: V): void {
    this.#entries.delete(key);
    this.#entries.set(key, value);
    while (this.#entries.size > this.#capacity) {
      const oldest = this.#entries.keys().next().value;
      if (oldest === undefined) break;
      this.#entries.delete(oldest);
    }
  }

  get size(): number {
    return this.#entries.size;
  }
}

export const predictionCacheKey = (threadId: string, runId: string, model: string) =>
  `${threadId}\u0000${runId}\u0000${model}`;

const LATENCY_SAMPLES = 16;
const MIN_SAMPLES_FOR_HEDGE = 3;
const MIN_HEDGE_MS = 2_000;
const MAX_HEDGE_MS = 10_000;

/** Recent successful call latencies, for deciding when a slow call earns one hedged retry. */
export class PredictionLatency {
  readonly #samples: Array<number> = [];

  record(ms: number): void {
    this.#samples.push(ms);
    if (this.#samples.length > LATENCY_SAMPLES) this.#samples.shift();
  }

  /** Twice the median, clamped; undefined until there are enough samples to trust. */
  hedgeAfterMs(): number | undefined {
    if (this.#samples.length < MIN_SAMPLES_FOR_HEDGE) return undefined;
    const sorted = this.#samples.toSorted((left, right) => left - right);
    const middle = Math.floor(sorted.length / 2);
    const median =
      sorted.length % 2 === 0
        ? ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2
        : (sorted[middle] ?? 0);
    return Math.min(MAX_HEDGE_MS, Math.max(MIN_HEDGE_MS, Math.round(median * 2)));
  }
}
