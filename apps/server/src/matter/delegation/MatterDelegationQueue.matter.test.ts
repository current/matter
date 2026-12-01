import { assert, describe, it } from "@effect/vitest";
import {
  CommandId,
  DEFAULT_SERVER_SETTINGS,
  ProviderInstanceId,
  RunId,
  type OrchestrationV2DomainEvent,
  type OrchestrationV2Run,
  type ServerSettings as ServerSettingsType,
} from "@t3tools/contracts";
import * as IdAllocator from "@t3tools/provider-core/server/IdAllocator";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";

import * as Orchestrator from "../../orchestration-v2/Orchestrator.ts";
import * as ThreadLaunchService from "../../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagementService from "../../orchestration-v2/ThreadManagementService.ts";
import * as ServerSettings from "../../serverSettings.ts";
import * as MatterDelegationQueue from "./MatterDelegationQueue.ts";
import {
  isMatterDelegationQueued,
  matterDelegationAdmit,
  matterDelegationAtCapacity,
  matterDelegationDispatched,
  matterDelegationDispatching,
} from "./matterDelegationQueueHooks.ts";

const main = ProviderInstanceId.make("claudeAgent");
const alt = ProviderInstanceId.make("claude-alt");

// delegate_task's child thread id is derived from its command id, as here.
const child = (name: string) => {
  const commandId = CommandId.make(`command:${name}`);
  return {
    commandId,
    childThreadId: IdAllocator.derive.delegatedTaskThread({ commandId }),
    runId: RunId.make(`run:${name}`),
  };
};
const startedLabel = (kind: string, name: string) => `${kind}:${child(name).childThreadId}`;

const runUpdated = (
  name: string,
  status: OrchestrationV2Run["status"],
): OrchestrationV2DomainEvent =>
  ({
    type: "run.updated",
    threadId: child(name).childThreadId,
    payload: { id: child(name).runId, status },
  }) as unknown as OrchestrationV2DomainEvent;

const setup = (settings: Partial<ServerSettingsType>) =>
  Effect.gen(function* () {
    const events = yield* Queue.unbounded<OrchestrationV2DomainEvent>();
    const settingsChanges = yield* Queue.unbounded<ServerSettingsType>();
    const started = yield* Queue.unbounded<string>();
    const stopped = new Set<RunId>();
    const current = { ...DEFAULT_SERVER_SETTINGS, ...settings };
    const layer = MatterDelegationQueue.layer.pipe(
      Layer.provide(
        Layer.mergeAll(
          Layer.mock(ServerSettings.ServerSettingsService)({
            getSettings: Effect.succeed(current),
            subscribeChanges: Effect.succeed(Stream.fromQueue(settingsChanges)),
          }),
          Layer.mock(Orchestrator.OrchestratorV2)({
            streamDomainEvents: Stream.fromQueue(events),
          }),
          Layer.mock(ThreadManagementService.ThreadManagementService)({
            getThreadRecords: (_threadId, _records, filter) =>
              Effect.succeed({
                runs: (filter?.runIds ?? []).map((id) => ({
                  id,
                  status: stopped.has(id) ? "interrupted" : "preparing",
                })),
              } as never),
            dispatch: (command) =>
              command.type === "prepared-run.release"
                ? command.threadId === child("unreleasable").childThreadId
                  ? Effect.die("release failed")
                  : Queue.offer(started, `release:${command.threadId}`).pipe(Effect.as({} as never))
                : command.type === "prepared-run.fail"
                  ? Queue.offer(started, `fail:${command.threadId}`).pipe(Effect.as({} as never))
                  : Effect.die("unexpected command"),
          }),
          Layer.mock(ThreadLaunchService.ThreadLaunchService)({
            prepareRun: (input) => Queue.offer(started, `prepare:${input.threadId}`),
          }),
        ),
      ),
    );
    return { events, settingsChanges, started, stopped, layer, current };
  });

/** Admits a child the way `delegate_task` does and records the dispatch that follows. */
const delegate = (name: string, instanceId = main, prepare = false) =>
  Effect.gen(function* () {
    const { commandId, childThreadId, runId } = child(name);
    const held = yield* matterDelegationAdmit({ commandId, instanceId, replay: false });
    yield* matterDelegationDispatched({
      commandId,
      held,
      instanceId,
      childThreadId,
      runId,
      prepare,
    });
    return held;
  });

describe("MatterDelegationQueue", () => {
  it.effect("holds children past an account's cap and starts them in order as slots free", () =>
    Effect.gen(function* () {
      const { events, started, layer } = yield* setup({ mattrDelegationMaxPerAccount: 1 });
      yield* Effect.gen(function* () {
        assert.isFalse(yield* delegate("first"));
        assert.isTrue(yield* delegate("second"));
        assert.isTrue(yield* delegate("third", main, true));
        // Another account keeps its own slots.
        assert.isFalse(yield* delegate("other", alt));

        assert.isTrue(isMatterDelegationQueued({ id: child("second").runId }));
        assert.isTrue(isMatterDelegationQueued({ id: child("third").runId }));
        assert.isFalse(isMatterDelegationQueued({ id: child("first").runId }));
        assert.deepEqual([...matterDelegationAtCapacity()].toSorted(), [alt, main].toSorted());

        // A child waiting on background work still holds its slot.
        yield* Queue.offer(events, runUpdated("first", "waiting"));
        yield* Queue.offer(events, runUpdated("first", "completed"));
        assert.equal(yield* Queue.take(started), startedLabel("release", "second"));
        assert.isFalse(isMatterDelegationQueued({ id: child("second").runId }));

        yield* Queue.offer(events, runUpdated("second", "starting"));
        yield* Queue.offer(events, runUpdated("second", "failed"));
        // A worktree child gets its worktree made only once it has a slot.
        assert.equal(yield* Queue.take(started), startedLabel("prepare", "third"));
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("drops a child stopped while it waited", () =>
    Effect.gen(function* () {
      const { events, started, stopped, layer } = yield* setup({
        mattrDelegationMaxPerAccount: 1,
      });
      yield* Effect.gen(function* () {
        yield* delegate("running");
        yield* delegate("cancelled");
        yield* delegate("next");
        stopped.add(child("cancelled").runId);
        yield* Queue.offer(events, runUpdated("cancelled", "interrupted"));
        yield* Queue.offer(events, runUpdated("running", "completed"));
        assert.equal(yield* Queue.take(started), startedLabel("release", "next"));
        assert.isFalse(isMatterDelegationQueued({ id: child("cancelled").runId }));
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("starts waiting children when the cap is raised", () =>
    Effect.gen(function* () {
      const { settingsChanges, started, layer, current } = yield* setup({
        mattrDelegationMaxPerAccount: 1,
      });
      yield* Effect.gen(function* () {
        yield* delegate("running");
        assert.isTrue(yield* delegate("waiting"));
        yield* Queue.offer(settingsChanges, { ...current, mattrDelegationMaxPerAccount: 2 });
        assert.equal(yield* Queue.take(started), startedLabel("release", "waiting"));
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("gives back a reserved slot when the delegation fails before its child exists", () =>
    Effect.gen(function* () {
      const { layer } = yield* setup({ mattrDelegationMaxPerAccount: 1 });
      yield* Effect.gen(function* () {
        const { commandId } = child("failed");
        assert.isFalse(
          yield* matterDelegationAdmit({ commandId, instanceId: main, replay: false }),
        );
        yield* Effect.fail("dispatch failed").pipe(
          matterDelegationDispatching(commandId),
          Effect.ignore,
        );
        assert.isFalse(yield* delegate("after"));
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("never holds a replay, or anything while the cap or delegation is off", () =>
    Effect.gen(function* () {
      for (const settings of [
        { mattrDelegationMaxPerAccount: 0 },
        { mattrDelegationMaxPerAccount: 1, mattrMultiProviderDelegation: false },
      ]) {
        const { layer } = yield* setup(settings);
        yield* Effect.gen(function* () {
          for (const name of ["a", "b", "c"]) assert.isFalse(yield* delegate(name));
        }).pipe(Effect.provide(layer));
      }
      const { layer } = yield* setup({ mattrDelegationMaxPerAccount: 1 });
      yield* Effect.gen(function* () {
        yield* delegate("running");
        assert.isFalse(
          yield* matterDelegationAdmit({
            commandId: child("retry").commandId,
            instanceId: main,
            replay: true,
          }),
        );
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("frees the slot of a child whose run ends before its dispatch returns", () =>
    Effect.gen(function* () {
      const { events, started, layer } = yield* setup({ mattrDelegationMaxPerAccount: 1 });
      yield* Effect.gen(function* () {
        const { commandId } = child("fast");
        assert.isFalse(
          yield* matterDelegationAdmit({ commandId, instanceId: main, replay: false }),
        );
        assert.isTrue(yield* delegate("held"));
        yield* Queue.offer(events, runUpdated("fast", "failed"));
        assert.equal(yield* Queue.take(started), startedLabel("release", "held"));
        yield* matterDelegationDispatched({
          ...child("fast"),
          held: false,
          instanceId: main,
          prepare: false,
        });
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("keeps a retried held delegation held, and queued once", () =>
    Effect.gen(function* () {
      const { events, started, layer } = yield* setup({ mattrDelegationMaxPerAccount: 1 });
      yield* Effect.gen(function* () {
        yield* delegate("running");
        assert.isTrue(yield* delegate("held", main, true));
        const { commandId, childThreadId, runId } = child("held");
        const held = yield* matterDelegationAdmit({ commandId, instanceId: main, replay: true });
        assert.isTrue(held);
        yield* matterDelegationDispatched({
          commandId,
          held,
          instanceId: main,
          childThreadId,
          runId,
          prepare: true,
        });
        yield* Queue.offer(events, runUpdated("running", "completed"));
        assert.equal(yield* Queue.take(started), startedLabel("prepare", "held"));
        assert.isFalse(isMatterDelegationQueued({ id: runId }));
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("fails a held child it cannot start instead of leaving it waiting", () =>
    Effect.gen(function* () {
      const { events, started, layer } = yield* setup({ mattrDelegationMaxPerAccount: 1 });
      yield* Effect.gen(function* () {
        yield* delegate("running");
        yield* delegate("unreleasable");
        yield* Queue.offer(events, runUpdated("running", "completed"));
        assert.equal(yield* Queue.take(started), startedLabel("fail", "unreleasable"));
      }).pipe(Effect.provide(layer));
    }),
  );
});
