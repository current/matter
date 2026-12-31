import type { RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type {
  MatterLiveStatusEntry,
  MatterLiveStatusEvent,
} from "@t3tools/contracts/matterLiveStatus";
import type {
  OrchestrationV2DomainEvent,
  OrchestrationV2Run,
} from "@t3tools/contracts/orchestrationV2";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import {
  analyzeCurrentRunIntent,
  extractModelToolSummary,
  extractProgressIntentLine,
  extractReasoningIntentLine,
} from "@t3tools/shared/matterLiveIntent";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as PubSub from "effect/PubSub";
import * as Stream from "effect/Stream";

import * as Orchestrator from "../../orchestration-v2/Orchestrator.ts";
import * as ProjectionStore from "../../orchestration-v2/ProjectionStore.ts";
import * as ThreadViewers from "../../orchestration-v2/ThreadViewers.ts";
import { forkParked } from "../../serverActivation.ts";
import * as ServerSettings from "../../serverSettings.ts";
import * as MatterPredictionRunner from "../composerPredictions/MatterPredictionRunner.ts";
import {
  buildLiveStatusDigest,
  liveStatusTask,
  sanitizeLiveStatusPhrase,
} from "./liveStatusDigest.ts";

/** Zero-waste Tier 2 narration thresholds. */
const LIVE_STATUS_DWELL_MS = 6_000;
const LIVE_STATUS_COOLDOWN_MS = 20_000;
const LIVE_STATUS_MIN_LOW_LEVEL_TOOLS = 2;
const LIVE_STATUS_MAX_CONCURRENT_HOST = 2;
const LIVE_STATUS_DEFAULT_DAILY_CAP = 60;
const LIVE_STATUS_MAX_DAILY_CAP = 200;
const CALL_TIMEOUT = Duration.seconds(12);
const SNAPSHOT_ROW_LIMIT = 80;
const SNAPSHOT_USER_TURN_LIMIT = 2;
const MAX_STORED_ENTRIES = 128;
const MAX_ACTIVE_LOW_LEVEL_TOOLS = 64;
const LIVE_STATUS_MAX_LAST_ATTEMPT_ENTRIES = 500;

export function pruneLastAttemptMap(
  map: Map<ThreadId, number>,
  nowMs: number,
  cooldownMs = LIVE_STATUS_COOLDOWN_MS,
  maxEntries = LIVE_STATUS_MAX_LAST_ATTEMPT_ENTRIES,
): void {
  for (const [key, attemptedAt] of map) {
    if (nowMs - attemptedAt >= cooldownMs) {
      map.delete(key);
    }
  }
  for (const key of map.keys()) {
    if (map.size <= maxEntries) break;
    map.delete(key);
  }
}

interface ActiveRunTrack {
  readonly runId: RunId;
  readonly ordinal: number;
  readonly startedAtMs: number;
  readonly providerInstanceId: ProviderInstanceId | null;
  hasStickyHeading: boolean;
  readonly lowLevelToolIds: Set<string>;
  readonly activeLowLevelTools: Map<string, number>;
}

interface PendingWork {
  readonly runId: RunId;
  fiber?: Fiber.Fiber<void>;
}

export interface MatterLiveStatusNarratorOptions {
  readonly dailyCap?: number | undefined;
  readonly maxLastAttemptEntries?: number | undefined;
}

/**
 * Tier 2 live status narrator: calls one fast model after >=6s dwell on watched runs lacking
 * Tier 1 intent, with 20s cooldown, fingerprint dedupe, concurrency/daily caps, and immediate abort.
 */
export class MatterLiveStatusNarrator extends Context.Service<
  MatterLiveStatusNarrator,
  {
    readonly observe: (event: OrchestrationV2DomainEvent) => Effect.Effect<void>;
    readonly list: () => Effect.Effect<ReadonlyArray<MatterLiveStatusEntry>>;
    readonly events: () => Stream.Stream<MatterLiveStatusEvent>;
  }
>()("t3/matter/liveStatus/MatterLiveStatusNarrator") {}

const utcDayKey = (nowMs: number) => DateTime.formatIsoDateUtc(DateTime.makeUnsafe(nowMs));

const clampDailyCap = (value: number | undefined): number => {
  if (value === undefined || !Number.isFinite(value)) return LIVE_STATUS_DEFAULT_DAILY_CAP;
  return Math.max(1, Math.min(LIVE_STATUS_MAX_DAILY_CAP, Math.floor(value)));
};

const makeNarrator = Effect.fn("MatterLiveStatusNarrator.make")(function* (
  options: MatterLiveStatusNarratorOptions = {},
) {
  const projectionStore = yield* ProjectionStore.ProjectionStoreV2;
  const settingsService = yield* ServerSettings.ServerSettingsService;
  const runner = yield* MatterPredictionRunner.MatterPredictionRunner;
  const threadViewers = yield* ThreadViewers.ThreadViewers;
  const scope = yield* Effect.scope;
  const pubsub = yield* PubSub.unbounded<MatterLiveStatusEvent>();

  const dailyCap = clampDailyCap(options.dailyCap);
  const maxLastAttemptEntries = Math.max(
    1,
    Math.floor(options.maxLastAttemptEntries ?? LIVE_STATUS_MAX_LAST_ATTEMPT_ENTRIES),
  );
  let dailyWindow = { day: "", count: 0 };
  let hostInFlight = 0;
  let sseWatchers = 0;

  const entries = new Map<ThreadId, MatterLiveStatusEntry>();
  const activeRuns = new Map<ThreadId, ActiveRunTrack>();
  const scheduledTimers = new Map<ThreadId, PendingWork>();
  const inFlightByThread = new Map<ThreadId, PendingWork>();
  const lastAttemptAtByThread = new Map<ThreadId, number>();
  const lastNarratedFingerprintByThread = new Map<
    ThreadId,
    { readonly runId: RunId; readonly fingerprint: string }
  >();

  const recordLastAttempt = (threadId: ThreadId, nowMs: number) => {
    lastAttemptAtByThread.delete(threadId);
    lastAttemptAtByThread.set(threadId, nowMs);
    pruneLastAttemptMap(
      lastAttemptAtByThread,
      nowMs,
      LIVE_STATUS_COOLDOWN_MS,
      maxLastAttemptEntries,
    );
  };

  const recordNarratedFingerprint = (threadId: ThreadId, runId: RunId, fingerprint: string) => {
    lastNarratedFingerprintByThread.delete(threadId);
    lastNarratedFingerprintByThread.set(threadId, { runId, fingerprint });
    for (const key of lastNarratedFingerprintByThread.keys()) {
      if (lastNarratedFingerprintByThread.size <= MAX_STORED_ENTRIES) break;
      lastNarratedFingerprintByThread.delete(key);
    }
  };

  const nowMillis = DateTime.now.pipe(Effect.map(DateTime.toEpochMillis));

  const isEnabled = settingsService.getSettings.pipe(
    Effect.map((settings) => settings.matterLiveStatusNarrationEnabled === true),
    Effect.orElseSucceed(() => false),
  );

  const isWatched = (threadId: ThreadId) => sseWatchers > 0 || threadViewers.isViewed(threadId);

  const hasDailyBudget = (nowMs: number): boolean => {
    const today = utcDayKey(nowMs);
    if (dailyWindow.day !== today) {
      dailyWindow = { day: today, count: 0 };
    }
    return dailyWindow.count < dailyCap;
  };

  const consumeDailyBudget = (nowMs: number): boolean => {
    const today = utcDayKey(nowMs);
    if (dailyWindow.day !== today) {
      dailyWindow = { day: today, count: 0 };
    }
    if (dailyWindow.count >= dailyCap) return false;
    dailyWindow.count += 1;
    return true;
  };

  const publishUpsert = (entry: MatterLiveStatusEntry) =>
    Effect.suspend(() => {
      entries.delete(entry.threadId);
      entries.set(entry.threadId, entry);
      for (const key of entries.keys()) {
        if (entries.size <= MAX_STORED_ENTRIES) break;
        entries.delete(key);
      }
      return PubSub.publish(pubsub, { type: "upsert", entry }).pipe(Effect.asVoid);
    });

  const publishClear = (threadId: ThreadId) =>
    Effect.suspend(() => {
      if (!entries.delete(threadId)) return Effect.void;
      return PubSub.publish(pubsub, { type: "clear", threadId }).pipe(Effect.asVoid);
    });

  const cancelTimer = (threadId: ThreadId) =>
    Effect.suspend(() => {
      const timer = scheduledTimers.get(threadId);
      scheduledTimers.delete(threadId);
      return timer?.fiber === undefined
        ? Effect.void
        : Effect.forkIn(Fiber.interrupt(timer.fiber), scope).pipe(Effect.asVoid);
    });

  const cancelInFlight = (threadId: ThreadId) =>
    Effect.suspend(() => {
      const running = inFlightByThread.get(threadId);
      inFlightByThread.delete(threadId);
      return running?.fiber === undefined
        ? Effect.void
        : Effect.forkIn(Fiber.interrupt(running.fiber), scope).pipe(Effect.asVoid);
    });

  // Untraced helper shared by observe and evaluateAndNarrate.
  const stopAndClear = Effect.fnUntraced(function* (threadId: ThreadId) {
    const existing = activeRuns.get(threadId);
    if (existing !== undefined) {
      existing.lowLevelToolIds.clear();
      existing.activeLowLevelTools.clear();
    }
    activeRuns.delete(threadId);
    lastNarratedFingerprintByThread.delete(threadId);
    yield* cancelTimer(threadId);
    yield* cancelInFlight(threadId);
    yield* publishClear(threadId);
  });

  // Re-verifies enabled flag, active watchers, run liveness, and Tier 1 intent across async hops.
  const recheckNarrationEligibility = Effect.fnUntraced(function* (
    threadId: ThreadId,
    runId: RunId,
  ): Effect.fn.Return<boolean> {
    if (!(yield* isEnabled)) return false;
    if (!isWatched(threadId)) return false;
    const current = activeRuns.get(threadId);
    if (current === undefined || current.runId !== runId || current.hasStickyHeading) return false;

    const freshSnapshot = yield* projectionStore
      .getThreadSnapshotWindow(threadId, {
        rowLimit: SNAPSHOT_ROW_LIMIT,
        userTurnLimit: SNAPSHOT_USER_TURN_LIMIT,
        deferWork: false,
      })
      .pipe(Effect.option);
    if (Option.isNone(freshSnapshot)) return false;
    const freshProjection = freshSnapshot.value.projection;
    if (freshProjection.thread.deletedAt !== null || freshProjection.thread.archivedAt !== null) {
      yield* publishClear(threadId);
      return false;
    }
    const freshRun = freshProjection.runs.find((candidate) => candidate.id === runId);
    if (freshRun === undefined || freshRun.status !== "running") {
      yield* publishClear(threadId);
      return false;
    }
    if (freshProjection.runtimeRequests.some((request) => request.status === "pending")) {
      return false;
    }
    const freshAnalysis = analyzeCurrentRunIntent({
      items: freshProjection.turnItems,
      runId,
      title: freshProjection.thread.title,
    });
    if (freshAnalysis.isUnattendedRun && !threadViewers.isViewed(threadId)) return false;
    if (freshAnalysis.hasStrongIntent) {
      yield* publishClear(threadId);
      return false;
    }
    if (!(yield* isEnabled)) return false;
    if (!isWatched(threadId)) return false;
    const latest = activeRuns.get(threadId);
    return latest !== undefined && latest.runId === runId && !latest.hasStickyHeading;
  });

  const evaluateAndNarrate = Effect.fn("MatterLiveStatusNarrator.narrate")(function* (
    threadId: ThreadId,
    runId: RunId,
  ) {
    const track = activeRuns.get(threadId);
    if (track === undefined || track.runId !== runId || track.hasStickyHeading) return;
    if (!isWatched(threadId)) return;
    if (!(yield* isEnabled)) return;
    if (inFlightByThread.has(threadId)) return;
    if (hostInFlight >= LIVE_STATUS_MAX_CONCURRENT_HOST) return;

    const nowMs = yield* nowMillis;
    if (!hasDailyBudget(nowMs)) {
      return yield* Effect.annotateCurrentSpan("matter.live_status.outcome", "daily-cap");
    }

    const elapsedMs = nowMs - track.startedAtMs;
    if (elapsedMs < LIVE_STATUS_DWELL_MS) return;

    const lastAttempt = lastAttemptAtByThread.get(threadId);
    if (lastAttempt !== undefined && nowMs - lastAttempt < LIVE_STATUS_COOLDOWN_MS) return;

    const snapshot = yield* projectionStore
      .getThreadSnapshotWindow(threadId, {
        rowLimit: SNAPSHOT_ROW_LIMIT,
        userTurnLimit: SNAPSHOT_USER_TURN_LIMIT,
        deferWork: false,
      })
      .pipe(Effect.option);
    if (Option.isNone(snapshot)) return;
    const projection = snapshot.value.projection;
    if (projection.thread.deletedAt !== null || projection.thread.archivedAt !== null) {
      return yield* stopAndClear(threadId);
    }
    const run = projection.runs.find((candidate) => candidate.id === runId);
    if (run === undefined || run.status !== "running") {
      return yield* stopAndClear(threadId);
    }
    if (projection.runtimeRequests.some((request) => request.status === "pending")) {
      return yield* Effect.annotateCurrentSpan("matter.live_status.outcome", "pending-request");
    }

    const analysis = analyzeCurrentRunIntent({
      items: projection.turnItems,
      runId,
      title: projection.thread.title,
    });

    // Unattended cron/scheduled/compaction/workflow runs spend zero tokens unless explicitly viewed.
    if (analysis.isUnattendedRun && !threadViewers.isViewed(threadId)) {
      return yield* Effect.annotateCurrentSpan("matter.live_status.outcome", "unattended");
    }

    // Tier 1 already has real intent: spend ZERO tokens and clear any stale Tier 2 narration.
    if (analysis.hasStrongIntent) {
      yield* publishClear(threadId);
      return yield* Effect.annotateCurrentSpan("matter.live_status.outcome", "tier1-intent");
    }

    const hasLongRunningGeneric =
      analysis.hasActiveLowLevelTool &&
      analysis.activeLowLevelToolStartedAtMs !== null &&
      nowMs - analysis.activeLowLevelToolStartedAtMs >= LIVE_STATUS_DWELL_MS;

    if (analysis.lowLevelToolCount < LIVE_STATUS_MIN_LOW_LEVEL_TOOLS && !hasLongRunningGeneric) {
      return yield* Effect.annotateCurrentSpan("matter.live_status.outcome", "below-burst-gate");
    }

    if (analysis.toolFingerprint.length === 0) return;
    const prevFingerprint = lastNarratedFingerprintByThread.get(threadId);
    if (
      prevFingerprint !== undefined &&
      prevFingerprint.runId === runId &&
      prevFingerprint.fingerprint === analysis.toolFingerprint
    ) {
      return yield* Effect.annotateCurrentSpan("matter.live_status.outcome", "unchanged-tools");
    }

    const lastUserMessage = [...projection.messages]
      .reverse()
      .find(
        (message) =>
          message.role === "user" &&
          message.notification === undefined &&
          message.idleCompaction === undefined &&
          message.delegatedCompletion === undefined &&
          message.workflowScript !== true &&
          message.text.trim().length > 0,
      );

    const digest = buildLiveStatusDigest({
      title: projection.thread.title,
      lastUserPrompt: lastUserMessage?.text,
      toolItems: analysis.recentToolItems,
    });
    if (digest === null) return;

    const routes = yield* runner.routes({
      threadInstanceId: run.providerInstanceId,
      tier: "fast",
    });
    const primary = routes[0];
    if (primary === undefined) {
      return yield* Effect.annotateCurrentSpan("matter.live_status.outcome", "no-route");
    }

    // Re-check enabled, watcher presence, and Tier 1 intent strictly right before launching the model call.
    if (!(yield* recheckNarrationEligibility(threadId, runId))) {
      return yield* Effect.annotateCurrentSpan("matter.live_status.outcome", "stale-before-call");
    }

    // Final synchronous slot + cap check right before launching the one-shot call.
    if (
      !isWatched(threadId) ||
      inFlightByThread.has(threadId) ||
      hostInFlight >= LIVE_STATUS_MAX_CONCURRENT_HOST ||
      activeRuns.get(threadId)?.runId !== runId ||
      activeRuns.get(threadId)?.hasStickyHeading === true
    ) {
      return;
    }
    const callNowMs = yield* nowMillis;
    if (!consumeDailyBudget(callNowMs)) {
      return yield* Effect.annotateCurrentSpan("matter.live_status.outcome", "daily-cap");
    }

    recordLastAttempt(threadId, callNowMs);
    recordNarratedFingerprint(threadId, runId, analysis.toolFingerprint);

    const work: PendingWork = { runId };
    inFlightByThread.set(threadId, work);
    hostInFlight += 1;

    const callFiber = yield* runner
      .run({ route: primary, threadId, task: liveStatusTask(digest) })
      .pipe(
        Effect.timeoutOption(CALL_TIMEOUT),
        Effect.option,
        Effect.flatMap((result) =>
          Effect.gen(function* () {
            const raw = Option.isSome(result) ? Option.getOrNull(result.value) : null;
            const phrase = sanitizeLiveStatusPhrase(raw);
            if (phrase === null) return;
            // Discard returned phrase if disabled, unwatched, run ended, or Tier 1 intent arrived in flight.
            if (!(yield* recheckNarrationEligibility(threadId, runId))) return;
            const now = yield* DateTime.now;
            yield* publishUpsert({
              threadId,
              runId,
              phrase,
              updatedAt: DateTime.formatIso(now),
            });
          }),
        ),
        Effect.catchCause((cause) =>
          Cause.hasInterruptsOnly(cause)
            ? Effect.void
            : Effect.logDebug("Matter live status narration failed", cause),
        ),
        Effect.ensuring(
          Effect.sync(() => {
            hostInFlight = Math.max(0, hostInFlight - 1);
            if (inFlightByThread.get(threadId) === work) {
              inFlightByThread.delete(threadId);
            }
          }),
        ),
        Effect.forkIn(scope),
      );
    work.fiber = callFiber;
  });

  const scheduleCheck = (threadId: ThreadId, track: ActiveRunTrack, nowMs: number) =>
    Effect.suspend(() => {
      if (track.hasStickyHeading || !isWatched(threadId) || inFlightByThread.has(threadId)) {
        return Effect.void;
      }
      const existing = scheduledTimers.get(threadId);
      if (existing !== undefined && existing.runId === track.runId) {
        return Effect.void;
      }
      const dwellRemaining = Math.max(0, LIVE_STATUS_DWELL_MS - (nowMs - track.startedAtMs));
      const lastAttempt = lastAttemptAtByThread.get(threadId);
      const cooldownRemaining =
        lastAttempt === undefined
          ? 0
          : Math.max(0, LIVE_STATUS_COOLDOWN_MS - (nowMs - lastAttempt));
      let earliestActiveToolMs: number | null = null;
      for (const startedMs of track.activeLowLevelTools.values()) {
        if (earliestActiveToolMs === null || startedMs < earliestActiveToolMs) {
          earliestActiveToolMs = startedMs;
        }
      }
      const toolDwellRemaining =
        track.lowLevelToolIds.size >= LIVE_STATUS_MIN_LOW_LEVEL_TOOLS
          ? 0
          : earliestActiveToolMs !== null
            ? Math.max(0, LIVE_STATUS_DWELL_MS - (nowMs - earliestActiveToolMs))
            : null;
      if (toolDwellRemaining === null) return Effect.void;

      const delayMs = Math.max(dwellRemaining, cooldownRemaining, toolDwellRemaining);
      const pending: PendingWork = { runId: track.runId };
      return cancelTimer(threadId).pipe(
        Effect.andThen(Effect.sync(() => scheduledTimers.set(threadId, pending))),
        Effect.andThen(
          (delayMs > 0 ? Effect.sleep(Duration.millis(delayMs)) : Effect.void).pipe(
            Effect.andThen(evaluateAndNarrate(threadId, track.runId)),
            Effect.catchCause((cause) =>
              Cause.hasInterruptsOnly(cause)
                ? Effect.void
                : Effect.logDebug("Matter live status check failed", cause),
            ),
            Effect.ensuring(
              Effect.sync(() => {
                if (scheduledTimers.get(threadId) === pending) {
                  scheduledTimers.delete(threadId);
                }
              }),
            ),
            Effect.forkIn(scope),
          ),
        ),
        Effect.tap((fiber) =>
          Effect.sync(() => {
            pending.fiber = fiber;
          }),
        ),
        Effect.asVoid,
      );
    });

  const trackActiveRun = (run: OrchestrationV2Run, nowMs: number) =>
    Effect.suspend(() => {
      const existing = activeRuns.get(run.threadId);
      if (existing !== undefined && existing.runId === run.id) return Effect.void;
      if (existing !== undefined && existing.ordinal > run.ordinal) return Effect.void;
      const startedAtMs = run.startedAt !== null ? DateTime.toEpochMillis(run.startedAt) : nowMs;
      activeRuns.set(run.threadId, {
        runId: run.id,
        ordinal: run.ordinal,
        startedAtMs,
        providerInstanceId: run.providerInstanceId,
        hasStickyHeading: false,
        lowLevelToolIds: new Set(),
        activeLowLevelTools: new Map(),
      });
      lastNarratedFingerprintByThread.delete(run.threadId);
      return cancelTimer(run.threadId).pipe(
        Effect.andThen(cancelInFlight(run.threadId)),
        Effect.andThen(publishClear(run.threadId)),
      );
    });

  // Untraced so per-delta domain events add zero span overhead.
  const observe = Effect.fnUntraced(function* (event: OrchestrationV2DomainEvent) {
    switch (event.type) {
      case "run.created":
      case "run.updated": {
        const run = event.payload;
        if (run.status === "running") {
          const nowMs = yield* nowMillis;
          return yield* trackActiveRun(run, nowMs);
        }
        const existing = activeRuns.get(run.threadId);
        if (existing !== undefined && existing.ordinal <= run.ordinal) {
          return yield* stopAndClear(run.threadId);
        }
        return;
      }
      case "turn-item.updated": {
        const item = event.payload;
        const track = activeRuns.get(item.threadId);
        if (track === undefined || (item.runId !== null && item.runId !== track.runId)) return;
        const active =
          item.status === "running" || item.status === "pending" || item.status === "waiting";

        if (item.type === "reasoning") {
          if (!track.hasStickyHeading && extractReasoningIntentLine(item.text) !== null) {
            track.hasStickyHeading = true;
            yield* cancelTimer(item.threadId);
            yield* cancelInFlight(item.threadId);
            yield* publishClear(item.threadId);
          }
          return;
        }

        if (item.type === "todo_list") {
          const runningStep = item.steps.find((step) => step.status === "running");
          if (runningStep && extractProgressIntentLine(runningStep.text) !== null) {
            yield* cancelTimer(item.threadId);
            yield* cancelInFlight(item.threadId);
            yield* publishClear(item.threadId);
          }
          return;
        }

        if (item.type === "assistant_message" || item.type === "proposed_plan") {
          if (active || item.streaming) {
            yield* cancelTimer(item.threadId);
            yield* cancelInFlight(item.threadId);
            yield* publishClear(item.threadId);
          }
          return;
        }

        if (
          item.type === "command_execution" ||
          item.type === "dynamic_tool" ||
          item.type === "file_change" ||
          item.type === "file_search" ||
          item.type === "web_search" ||
          item.type === "subagent"
        ) {
          const modelSummary = extractModelToolSummary(item);
          if (active && modelSummary !== null) {
            yield* cancelTimer(item.threadId);
            yield* cancelInFlight(item.threadId);
            yield* publishClear(item.threadId);
            return;
          }
          if (modelSummary === null) {
            if (track.lowLevelToolIds.size < LIVE_STATUS_MIN_LOW_LEVEL_TOOLS) {
              track.lowLevelToolIds.add(item.id);
            }
            const nowMs = yield* nowMillis;
            if (item.type === "command_execution" || item.type === "dynamic_tool") {
              if (active) {
                const startedMs = DateTime.toEpochMillis(item.startedAt ?? item.updatedAt);
                if (
                  !track.activeLowLevelTools.has(item.id) &&
                  track.activeLowLevelTools.size < MAX_ACTIVE_LOW_LEVEL_TOOLS
                ) {
                  track.activeLowLevelTools.set(item.id, startedMs);
                }
              } else {
                track.activeLowLevelTools.delete(item.id);
              }
            }
            yield* scheduleCheck(item.threadId, track, nowMs);
          }
        }
        return;
      }
      case "runtime-request.updated": {
        if (event.payload.status === "pending") {
          yield* cancelTimer(event.threadId);
          yield* cancelInFlight(event.threadId);
        }
        return;
      }
      case "thread.archived":
      case "thread.deleted":
      case "thread.settled":
        return yield* stopAndClear(event.threadId);
      default:
        return;
    }
  });

  const list = () => Effect.sync(() => [...entries.values()]);

  const events = (): Stream.Stream<MatterLiveStatusEvent> =>
    Stream.unwrap(
      Effect.acquireRelease(
        Effect.gen(function* () {
          sseWatchers += 1;
          const nowMs = yield* nowMillis;
          for (const [threadId, track] of activeRuns) {
            yield* scheduleCheck(threadId, track, nowMs);
          }
        }),
        () =>
          Effect.gen(function* () {
            sseWatchers = Math.max(0, sseWatchers - 1);
            if (sseWatchers === 0) {
              for (const threadId of activeRuns.keys()) {
                if (!isWatched(threadId)) {
                  yield* cancelTimer(threadId);
                  yield* cancelInFlight(threadId);
                }
              }
            }
          }),
      ).pipe(Effect.as(Stream.fromPubSub(pubsub))),
    );

  return MatterLiveStatusNarrator.of({ observe, list, events });
});

export const layerCoordinatorWithOptions = (options: MatterLiveStatusNarratorOptions = {}) =>
  Layer.effect(MatterLiveStatusNarrator, makeNarrator(options));

const layerCoordinator = layerCoordinatorWithOptions();

const OBSERVED_EVENT_TYPES: ReadonlySet<OrchestrationV2DomainEvent["type"]> = new Set([
  "run.created",
  "run.updated",
  "turn-item.updated",
  "runtime-request.updated",
  "thread.archived",
  "thread.deleted",
  "thread.settled",
]);

const layerEventFeed = Layer.effectDiscard(
  Effect.gen(function* () {
    const narrator = yield* MatterLiveStatusNarrator;
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    yield* forkParked(
      orchestrator.streamDomainEvents.pipe(
        Stream.filter((event) => OBSERVED_EVENT_TYPES.has(event.type)),
        Stream.runForEach(narrator.observe),
        Effect.catchCause((cause) =>
          Effect.logWarning("Matter live status narrator stopped following runs", cause),
        ),
      ),
    );
  }),
);

export const layer = layerEventFeed.pipe(
  Layer.provideMerge(layerCoordinator),
  Layer.provide(MatterPredictionRunner.layer),
);
