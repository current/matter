import {
  CommandId,
  type OrchestrationV2Run,
  type ProviderInstanceId,
  type RunId,
  type ServerSettings as ServerSettingsType,
  type ThreadId,
} from "@t3tools/contracts";
import * as IdAllocator from "@t3tools/provider-core/server/IdAllocator";
import { makeProviderFailure } from "@t3tools/provider-core/server/failure";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";

import * as Orchestrator from "../../orchestration-v2/Orchestrator.ts";
import * as ThreadLaunchService from "../../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagementService from "../../orchestration-v2/ThreadManagementService.ts";
import { forkParked } from "../../serverActivation.ts";
import * as ServerSettings from "../../serverSettings.ts";
import {
  setMatterDelegationQueueHooks,
  type MatterDelegationQueueHooks,
} from "./matterDelegationQueueHooks.ts";

/** A delegated child counted against its account's cap, from admission until its run ends. */
interface Slot {
  readonly instanceId: ProviderInstanceId;
  readonly childThreadId: ThreadId;
  /** Null until the dispatch returns; the child's first run to end before then is this one. */
  runId: RunId | null;
}

/** A child whose run waits as `preparing` for a free slot. */
interface Waiting {
  readonly commandId: CommandId;
  readonly instanceId: ProviderInstanceId;
  readonly childThreadId: ThreadId;
  readonly runId: RunId;
  readonly prepare: boolean;
}

type CapSettings = Pick<
  ServerSettingsType,
  "mattrMultiProviderDelegation" | "mattrDelegationMaxPerAccount"
>;

/** The cap belongs to multi-provider delegation, like exclusions; 0 means no limit. */
const matterDelegationCap = (settings: CapSettings): number =>
  settings.mattrMultiProviderDelegation && settings.mattrDelegationMaxPerAccount > 0
    ? settings.mattrDelegationMaxPerAccount
    : Number.POSITIVE_INFINITY;

/**
 * Caps how many `delegate_task` children run at once on each account. A child past the cap is
 * created right away (so it shows, wakes its parent and can be stopped) but its run waits as
 * `preparing`; it starts, first in first out per account, when a child there ends. The queue
 * lives in memory: a restart cancels held children, as recovery does any run that never started.
 */
export class MatterDelegationQueue extends Context.Service<
  MatterDelegationQueue,
  MatterDelegationQueueHooks
>()("t3/matter/delegation/MatterDelegationQueue") {}

export const layer = Layer.effect(
  MatterDelegationQueue,
  Effect.gen(function* () {
    const settingsService = yield* ServerSettings.ServerSettingsService;
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const threads = yield* ThreadManagementService.ThreadManagementService;
    const threadLaunch = yield* ThreadLaunchService.ThreadLaunchService;
    const slots = new Map<CommandId, Slot>();
    let waiting: ReadonlyArray<Waiting> = [];
    let cap = Number.POSITIVE_INFINITY;
    const lock = yield* Semaphore.make(1);
    const scope = yield* Effect.scope;

    const running = (instanceId: ProviderInstanceId) => {
      let count = 0;
      for (const slot of slots.values()) if (slot.instanceId === instanceId) count++;
      return count;
    };
    const hasFreeSlot = (instanceId: ProviderInstanceId) => running(instanceId) < cap;

    const release = Effect.fn("MatterDelegationQueue.release")(
      function* (entry: Waiting) {
        const { runs } = yield* threads.getThreadRecords(entry.childThreadId, ["runs"], {
          runIds: [entry.runId],
        });
        // Stopped while it waited: there is nothing left to start.
        if (runs[0]?.status !== "preparing") {
          slots.delete(entry.commandId);
          return;
        }
        if (entry.prepare) {
          yield* threadLaunch.prepareRun({
            commandId: entry.commandId,
            threadId: entry.childThreadId,
            runId: entry.runId,
          });
          return;
        }
        yield* threads.dispatch({
          type: "prepared-run.release",
          commandId: CommandId.make(`${entry.commandId}:matter-delegation-release`),
          threadId: entry.childThreadId,
          runId: entry.runId,
        });
      },
      (effect, entry) =>
        effect.pipe(
          Effect.catchCause((cause) =>
            Effect.sync(() => slots.delete(entry.commandId)).pipe(
              Effect.andThen(
                Effect.logWarning("Matter delegation queue could not start a held child", cause),
              ),
              // Fail the run rather than leave it waiting for a start that will never come.
              Effect.andThen(
                threads.dispatch({
                  type: "prepared-run.fail",
                  commandId: CommandId.make(`${entry.commandId}:matter-delegation-fail`),
                  threadId: entry.childThreadId,
                  runId: entry.runId,
                  failure: makeProviderFailure({
                    cause,
                    message: "The delegation queue could not start this subagent.",
                    class: "unknown",
                    retryable: false,
                  }),
                }),
              ),
              Effect.ignoreCause,
            ),
          ),
        ),
    );

    const drain = lock.withPermits(1)(
      Effect.gen(function* () {
        for (const entry of waiting) {
          if (!hasFreeSlot(entry.instanceId)) continue;
          waiting = waiting.filter((candidate) => candidate !== entry);
          slots.set(entry.commandId, {
            instanceId: entry.instanceId,
            childThreadId: entry.childThreadId,
            runId: entry.runId,
          });
          yield* release(entry);
        }
      }),
    );

    // Event handlers never wait on the lock: a release in progress dispatches, which emits events.
    const drainLater = Effect.forkIn(drain, scope).pipe(Effect.asVoid);

    const onRunUpdated = (threadId: ThreadId, run: Pick<OrchestrationV2Run, "id" | "status">) =>
      Effect.suspend(() => {
        const held = waiting.find((entry) => entry.runId === run.id);
        if (held !== undefined && run.status !== "preparing") {
          // Stopped (task_cancel, Stop) or started some other way: it no longer waits here.
          waiting = waiting.filter((entry) => entry !== held);
          if (!ThreadManagementService.isTerminalRunStatus(run.status)) {
            slots.set(held.commandId, {
              instanceId: held.instanceId,
              childThreadId: held.childThreadId,
              runId: held.runId,
            });
          }
          return Effect.void;
        }
        if (!ThreadManagementService.isTerminalRunStatus(run.status)) return Effect.void;
        for (const [commandId, slot] of slots) {
          if (slot.childThreadId === threadId && (slot.runId ?? run.id) === run.id) {
            slots.delete(commandId);
            return drainLater;
          }
        }
        return Effect.void;
      });

    const applySettings = (settings: CapSettings) =>
      Effect.suspend(() => {
        cap = matterDelegationCap(settings);
        return drainLater;
      });

    const hooks: MatterDelegationQueueHooks = {
      admit: ({ commandId, instanceId, replay }) =>
        lock.withPermits(1)(
          Effect.sync(() => {
            // A retry of a held delegation stays held; one already counted is not counted twice.
            if (waiting.some((entry) => entry.commandId === commandId)) return true;
            if (replay || slots.has(commandId)) return false;
            const queueAhead = waiting.some((entry) => entry.instanceId === instanceId);
            if (queueAhead || !hasFreeSlot(instanceId)) return true;
            slots.set(commandId, {
              instanceId,
              childThreadId: IdAllocator.derive.delegatedTaskThread({ commandId }),
              runId: null,
            });
            return false;
          }),
        ),
      abandon: (commandId) =>
        Effect.suspend(() =>
          slots.get(commandId)?.runId === null && slots.delete(commandId) ? drain : Effect.void,
        ),
      dispatched: (input) =>
        Effect.suspend(() => {
          if (input.childThreadId === null || input.runId === null) {
            return slots.delete(input.commandId) ? drain : Effect.void;
          }
          if (!input.held) {
            const slot = slots.get(input.commandId);
            if (slot !== undefined) slot.runId = input.runId;
            return Effect.void;
          }
          if (waiting.some((entry) => entry.commandId === input.commandId)) return Effect.void;
          waiting = [
            ...waiting,
            {
              commandId: input.commandId,
              instanceId: input.instanceId,
              childThreadId: input.childThreadId,
              runId: input.runId,
              prepare: input.prepare,
            },
          ];
          // A slot may have freed between admission and now.
          return drain;
        }),
      isQueued: (runId) => waiting.some((entry) => entry.runId === runId),
      atCapacity: () => {
        const full = new Set<ProviderInstanceId>();
        for (const slot of slots.values()) {
          if (!hasFreeSlot(slot.instanceId)) full.add(slot.instanceId);
        }
        for (const entry of waiting) full.add(entry.instanceId);
        return full;
      },
    };

    yield* Effect.acquireRelease(
      Effect.sync(() => setMatterDelegationQueueHooks(hooks)),
      () => Effect.sync(() => setMatterDelegationQueueHooks(null)),
    );

    cap = matterDelegationCap(
      yield* settingsService.getSettings.pipe(
        Effect.orElseSucceed(() => ({
          mattrMultiProviderDelegation: false,
          mattrDelegationMaxPerAccount: 0,
        })),
      ),
    );
    const settingsChanges = yield* settingsService.subscribeChanges;
    yield* forkParked(Stream.runForEach(settingsChanges, applySettings));
    yield* forkParked(
      Stream.runForEach(orchestrator.streamDomainEvents, (event) =>
        event.type === "run.updated" ? onRunUpdated(event.threadId, event.payload) : Effect.void,
      ).pipe(
        Effect.tapCause((cause) =>
          Effect.logWarning("Matter delegation queue lost its run events; resubscribing", cause),
        ),
        // Without these events no slot ever frees, so a dropped stream is followed again.
        Effect.retry(Schedule.spaced("5 seconds")),
      ),
    );

    return MatterDelegationQueue.of(hooks);
  }),
);
