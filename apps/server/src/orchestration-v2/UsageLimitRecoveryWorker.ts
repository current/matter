import { CommandId, MessageId } from "@t3tools/contracts/baseSchemas";
import type {
  OrchestrationV2Command,
  OrchestrationV2DomainEvent,
} from "@t3tools/contracts/orchestrationV2";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import type { ServerSettings as ServerSettingsValue } from "@t3tools/contracts/settings";
import { availableAccountSelection } from "@t3tools/shared/usageLimits";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as DueHint from "../scheduling/DueHint.ts";
import * as Scheduler from "../scheduling/Scheduler.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import { forkParked } from "../serverActivation.ts";
import * as ServerSettings from "../serverSettings.ts";
import { AccountFallback } from "./CommandPolicy.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ThreadManagement from "./ThreadManagementService.ts";
import { routineSpan } from "@t3tools/shared/observability";
import { limitRecoveryCommand } from "./usageLimitRecovery.ts";

// Only limits hit this recently move accounts, so turning the setting on never wakes old threads.
const ACCOUNT_SWITCH_WINDOW_MS = 10 * 60 * 1000;

/** Continues a thread that just hit a usage limit on another account with usage left. */
export function limitSwitchCommand(
  thread: ProjectionStore.ProjectionLimitRecoveryCandidate,
  input: {
    readonly providers: ReadonlyArray<ServerProvider>;
    readonly settings: ServerSettingsValue;
    readonly nowMs: number;
    /** Accounts that hit a limit here until the given reset, whatever their stale bars say. */
    readonly limitedUntil: ReadonlyMap<ProviderInstanceId, number>;
  },
): OrchestrationV2Command | null {
  if (
    thread.status !== "failed" ||
    thread.lastErrorClass !== "usage_limit" ||
    !thread.latestRunId ||
    thread.archivedAt !== null ||
    thread.settledOverride === "settled" ||
    thread.pendingRuntimeRequest !== null ||
    input.nowMs - DateTime.toEpochMillis(thread.latestRunCompletedAt ?? thread.updatedAt) >
      ACCOUNT_SWITCH_WINDOW_MS ||
    (thread.snoozedUntil != null && DateTime.toEpochMillis(thread.snoozedUntil) > input.nowMs)
  )
    return null;
  const selection = thread.modelSelection;
  const next = availableAccountSelection({
    selection,
    providers: input.providers.filter(
      (provider) =>
        provider.instanceId === selection.instanceId ||
        (input.limitedUntil.get(provider.instanceId) ?? 0) <= input.nowMs,
    ),
    now: input.nowMs,
    settings: input.settings,
    projectId: thread.projectId,
    exhausted: true,
  });
  if (next === null) return null;
  const identity = `${thread.id}:${thread.latestRunId}`;
  return {
    type: "message.dispatch",
    commandId: CommandId.make(`limit-switch:${identity}`),
    messageId: MessageId.make(`limit-switch:${identity}`),
    threadId: thread.id,
    manualContinuationOfRunId: thread.latestRunId,
    modelSelection: next,
    text: "Continue where you left off.",
    attachments: [],
    dispatchMode: { type: "start_immediately" },
    createdBy: "user",
    creationSource: "server",
  };
}

const LIVE_RUN_STATUSES: ReadonlySet<string> = new Set([
  "preparing",
  "queued",
  "starting",
  "running",
  "waiting",
]);

const UNRELATED_THREAD_EVENTS: ReadonlySet<string> = new Set([
  "thread.visited",
  "thread.visit-recorded",
  "thread.marked-unread",
  "thread.pinned",
  "thread.unpinned",
  "thread.pin-reordered",
  "thread.active-reordered",
  "thread.tags-updated",
  "thread.guest-share-updated",
  "thread.pull-request-synced",
  "thread.pull-request-link-updated",
  "thread.issue-synced",
]);

// Events that can make a thread a candidate or change its command; streaming items cannot. A live
// run's progress updates only supersede a candidate, which the next recorded wake-up rechecks.
const affectsLimitRecovery = (event: OrchestrationV2DomainEvent) =>
  (event.type.startsWith("thread.") && !UNRELATED_THREAD_EVENTS.has(event.type)) ||
  event.type === "run.created" ||
  (event.type === "run.updated" && !LIVE_RUN_STATUSES.has(event.payload.status)) ||
  event.type === "runtime-request.updated" ||
  event.type === "provider-session.attached" ||
  event.type === "provider-session.detached" ||
  (event.type === "provider-session.updated" &&
    event.payload.status !== "starting" &&
    event.payload.status !== "running") ||
  (event.type === "turn-item.updated" && event.payload.type === "error");

const makeSweep = Effect.gen(function* () {
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const threads = yield* ThreadManagement.ThreadManagementService;
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const settings = yield* ServerSettings.ServerSettingsService;
  const registry = yield* ProviderRegistry.ProviderRegistry;
  const limitedUntil = new Map<ProviderInstanceId, number>();
  // A rejected switch is not retried every tick; the thread falls back to waiting for the reset.
  const attemptedSwitches = new Map<string, number>();
  const due = DueHint.make();
  yield* forkParked(
    Stream.runForEach(orchestrator.streamReactorEvents("withTurnItems"), (event) =>
      affectsLimitRecovery(event) ? due.invalidate : Effect.void,
    ),
  );
  yield* forkParked(Stream.runForEach(settings.streamChanges, () => due.invalidate));
  yield* forkParked(Stream.runForEach(registry.streamChanges, () => due.invalidate));
  return Effect.fn("UsageLimitRecoveryWorker.sweep", { attributes: routineSpan })(function* () {
    const now = yield* DateTime.now;
    const nowMs = DateTime.toEpochMillis(now);
    for (const [id, until] of attemptedSwitches) if (until < nowMs) attemptedSwitches.delete(id);
    for (const [id, until] of limitedUntil) if (until <= nowMs) limitedUntil.delete(id);
    if (yield* due.isIdle(nowMs)) return;
    const readVersion = yield* due.version;
    const preferences = yield* settings.getSettings;
    const candidates = yield* projections.getLimitRecoveryCandidates({
      now,
      autoResume: preferences.autoResumeLimitedThreads,
      snooze: preferences.snoozeLimitedThreads,
      ...(preferences.fallbackToAvailableAccounts
        ? { switchAccountsSince: DateTime.makeUnsafe(nowMs - ACCOUNT_SWITCH_WINDOW_MS) }
        : {}),
    });
    const providers = preferences.fallbackToAvailableAccounts ? yield* registry.getProviders : [];
    let acted = false;
    for (const thread of candidates) {
      const switchCommand = preferences.fallbackToAvailableAccounts
        ? limitSwitchCommand(thread, { providers, settings: preferences, nowMs, limitedUntil })
        : null;
      if (switchCommand !== null && !attemptedSwitches.has(switchCommand.commandId)) {
        attemptedSwitches.set(
          switchCommand.commandId,
          DateTime.toEpochMillis(thread.latestRunCompletedAt ?? thread.updatedAt) +
            ACCOUNT_SWITCH_WINDOW_MS,
        );
        acted = true;
        const resetMs = Date.parse(thread.usageLimitResetAt ?? "");
        yield* threads.dispatch(switchCommand).pipe(
          Effect.provideService(AccountFallback, {
            commandId: switchCommand.commandId,
            threadSelection: thread.modelSelection,
            requestedSelection: undefined,
          }),
          Effect.tap(() =>
            Effect.sync(() =>
              limitedUntil.set(
                thread.modelSelection.instanceId,
                Number.isFinite(resetMs) && resetMs > nowMs
                  ? resetMs
                  : nowMs + ACCOUNT_SWITCH_WINDOW_MS,
              ),
            ),
          ),
          Effect.catchCause((cause) =>
            Effect.logWarning("orchestration-v2.limit-recovery.account-switch-failed", {
              threadId: thread.id,
              cause,
            }),
          ),
        );
        continue;
      }
      const command = limitRecoveryCommand(
        thread,
        preferences.autoResumeLimitedThreads,
        nowMs,
        preferences.snoozeLimitedThreads,
      );
      if (command === null) continue;
      acted = true;
      yield* Effect.gen(function* () {
        if (command.type === "thread.metadata.update" && command.limitRecovery != null) {
          yield* orchestrator.autoArmLimitRecovery({
            commandId: command.commandId,
            threadId: command.threadId,
            limitRecovery: command.limitRecovery,
          });
        } else {
          yield* threads.dispatch(command);
        }
      }).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("orchestration-v2.limit-recovery.dispatch-failed", {
            threadId: thread.id,
            cause,
          }),
        ),
      );
    }
    // A sweep that acted, or failed to, re-checks on the next tick.
    if (acted) return;
    const wakeAt = yield* projections.getLimitRecoveryWakeAt(now);
    const accountWakeAt = preferences.fallbackToAvailableAccounts
      ? Math.min(...limitedUntil.values())
      : Infinity;
    yield* due.record(readVersion, Math.min(wakeAt ?? Infinity, accountWakeAt), nowMs);
  });
});

export const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const sweep = yield* makeSweep;
    const scheduler = yield* Scheduler.Scheduler;
    yield* scheduler.register("usage-limit-recovery", sweep());
  }),
);
