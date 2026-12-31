import { CommandId, type RunId, type ThreadId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2Run } from "@t3tools/contracts/orchestrationV2";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerSettings as ServerSettingsType } from "@t3tools/contracts/settings";
import * as IdAllocator from "@t3tools/provider-core/server/IdAllocator";
import { makeProviderFailure } from "@t3tools/provider-core/server/failure";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";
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
  readonly parentThreadId: ThreadId;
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
 * `preparing`; each account rotates between parents, in order within a parent. The queue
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
    const pendingHolds = new Set<CommandId>();
    let waiting: ReadonlyArray<Waiting> = [];
    let cap = Number.POSITIVE_INFINITY;
    const lastParent = new Map<ProviderInstanceId, ThreadId>();
    const scope = yield* Effect.scope;

    const running = (instanceId: ProviderInstanceId) => {
      let count = 0;
      for (const slot of slots.values()) if (slot.instanceId === instanceId) count++;
      return count;
    };
    const hasFreeSlot = (instanceId: ProviderInstanceId) => running(instanceId) < cap;

    const free = (commandId: CommandId): Effect.Effect<void> => {
      const slot = slots.get(commandId);
      if (!slot) return Effect.void;
      slots.delete(commandId);
      return drain(slot.instanceId);
    };

    const release = Effect.fn("MatterDelegationQueue.release")(
      function* (entry: Waiting) {
        const { runs } = yield* threads.getThreadRecords(entry.childThreadId, ["runs"], {
          runIds: [entry.runId],
        });
        if (slots.get(entry.commandId) !== entry) return;
        const run = runs[0];
        if (!run || ThreadManagementService.isTerminalRunStatus(run.status)) {
          return yield* free(entry.commandId);
        }
        if (run.status !== "preparing") return;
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
          Effect.catchCauseIf(
            (cause) => !Cause.hasInterruptsOnly(cause),
            (cause) =>
              free(entry.commandId).pipe(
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

    // Reserve synchronously before forking any I/O. A slow launch must not stall
    // admissions, terminal events or other starts, even on the same account.
    const drain = Effect.fn("MatterDelegationQueue.drain")(function* (
      instanceId: ProviderInstanceId,
    ) {
      while (hasFreeSlot(instanceId)) {
        const previous = lastParent.get(instanceId);
        const entry =
          waiting.find(
            (item) => item.instanceId === instanceId && item.parentThreadId !== previous,
          ) ?? waiting.find((item) => item.instanceId === instanceId);
        if (!entry) {
          if (running(instanceId) === 0) lastParent.delete(instanceId);
          return;
        }
        // Rotate the previous parent's entire backlog behind its peers, preserving each FIFO.
        const rotate = (item: Waiting) =>
          item.instanceId === instanceId && item.parentThreadId === previous;
        waiting = [
          ...waiting.filter((item) => item !== entry && !rotate(item)),
          ...waiting.filter((item) => item !== entry && rotate(item)),
        ];
        lastParent.set(instanceId, entry.parentThreadId);
        slots.set(entry.commandId, entry);
        yield* Effect.forkIn(release(entry), scope);
      }
    });

    const onRunUpdated = (threadId: ThreadId, run: Pick<OrchestrationV2Run, "id" | "status">) =>
      Effect.suspend(() => {
        const held = waiting.find(
          (entry) => entry.childThreadId === threadId && entry.runId === run.id,
        );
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
            return free(commandId);
          }
        }
        return Effect.void;
      });

    const applySettings = (settings: CapSettings) =>
      Effect.suspend(() => {
        cap = matterDelegationCap(settings);
        return Effect.forEach(new Set(waiting.map((entry) => entry.instanceId)), drain, {
          discard: true,
        });
      });

    const abandon = (commandId: CommandId) =>
      Effect.suspend(() => {
        pendingHolds.delete(commandId);
        return slots.get(commandId)?.runId === null ? free(commandId) : Effect.void;
      });

    const hooks: MatterDelegationQueueHooks = {
      admit: ({ commandId, instanceId, replay }) =>
        Effect.sync(() => {
          // Concurrent requests can share a command before either sees its receipt.
          // Both must dispatch with the same holdStart decision.
          if (pendingHolds.has(commandId) || waiting.some((entry) => entry.commandId === commandId))
            return true;
          if (replay || slots.has(commandId)) return false;
          const queueAhead = waiting.some((entry) => entry.instanceId === instanceId);
          if (queueAhead || !hasFreeSlot(instanceId)) {
            pendingHolds.add(commandId);
            return true;
          }
          slots.set(commandId, {
            instanceId,
            childThreadId: IdAllocator.derive.delegatedTaskThread({ commandId }),
            runId: null,
          });
          return false;
        }),
      abandon,
      dispatched: (input) =>
        Effect.suspend(() => {
          if (input.childThreadId === null || input.runId === null) {
            return abandon(input.commandId);
          }
          pendingHolds.delete(input.commandId);
          if (!input.held) {
            const slot = slots.get(input.commandId);
            if (slot?.runId === null) {
              slot.runId = input.runId;
              lastParent.set(slot.instanceId, input.parentThreadId);
            }
            return Effect.void;
          }
          if (
            slots.has(input.commandId) ||
            waiting.some((entry) => entry.commandId === input.commandId)
          )
            return Effect.void;
          waiting = [
            ...waiting,
            {
              parentThreadId: input.parentThreadId,
              commandId: input.commandId,
              instanceId: input.instanceId,
              childThreadId: input.childThreadId,
              runId: input.runId,
              prepare: input.prepare,
            },
          ];
          // A slot may have freed between admission and now.
          return drain(input.instanceId);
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

    const settingsChanges = yield* settingsService.subscribeChanges;
    cap = matterDelegationCap(
      yield* settingsService.getSettings.pipe(
        Effect.orElseSucceed(() => ({
          mattrMultiProviderDelegation: false,
          mattrDelegationMaxPerAccount: 0,
        })),
      ),
    );
    yield* forkParked(Stream.runForEach(settingsChanges, applySettings));
    yield* forkParked(
      Stream.runForEach(orchestrator.streamDomainEvents, (event) =>
        event.type === "run.updated" ? onRunUpdated(event.threadId, event.payload) : Effect.void,
      ).pipe(
        Effect.tapCause((cause) =>
          Effect.logWarning("Matter delegation queue lost its run events; resubscribing", cause),
        ),
        // oxlint-disable-next-line t3code/no-unbounded-retry -- the queue must keep hearing run events; resubscribes until the layer's scope closes
        Effect.retry(Schedule.spaced("5 seconds")),
      ),
    );

    // The live stream resumes at its latest event after a disconnect. Recheck
    // only slots blocking queued work, never reclaim a slot just because it is old.
    const reconcile = Effect.gen(function* () {
      if (waiting.length === 0) return;
      const blocked = new Set(waiting.map((entry) => entry.instanceId));
      const candidates = [...slots].filter(([, slot]) => blocked.has(slot.instanceId));
      for (const [commandId, slot] of candidates) {
        if (slot.runId === null) continue;
        const result = yield* threads
          .getThreadRecords(slot.childThreadId, ["runs"], {
            runIds: [slot.runId],
          })
          .pipe(Effect.option);
        if (result._tag === "None" || slots.get(commandId) !== slot) continue;
        const run = result.value.runs[0];
        if (!run || ThreadManagementService.isTerminalRunStatus(run.status)) yield* free(commandId);
      }
    });
    yield* forkParked(Effect.repeat(reconcile, Schedule.spaced("15 seconds")));

    return MatterDelegationQueue.of(hooks);
  }),
);
