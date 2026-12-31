import { assert, describe, it } from "@effect/vitest";
import {
  MessageId,
  NodeId,
  PlanId,
  RunId,
  ScheduledTaskId,
  ThreadId,
  TurnItemId,
} from "@t3tools/contracts/baseSchemas";
import type {
  OrchestrationV2DomainEvent,
  OrchestrationV2Run,
  OrchestrationV2ThreadProjection,
  OrchestrationV2TurnItem as Item,
} from "@t3tools/contracts/orchestrationV2";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import * as ProjectionStore from "../../orchestration-v2/ProjectionStore.ts";
import * as ThreadViewers from "../../orchestration-v2/ThreadViewers.ts";
import * as ServerSettings from "../../serverSettings.ts";
import * as MatterPredictionRunner from "../composerPredictions/MatterPredictionRunner.ts";
import * as MatterLiveStatusNarrator from "./MatterLiveStatusNarrator.ts";

const instanceId = ProviderInstanceId.make("claudeAgent");

interface ThreadFixture {
  projection: Pick<
    OrchestrationV2ThreadProjection,
    "thread" | "runs" | "runtimeRequests" | "messages" | "turnItems"
  >;
}

interface Harness {
  threads: Map<ThreadId, ThreadFixture>;
  enabled: boolean;
  routeCalls: Array<{ readonly tier?: string | undefined }>;
  routes: ReadonlyArray<{
    readonly kind: "claude" | "codex";
    readonly instanceId: ProviderInstanceId;
    readonly model: string;
  }>;
  routesEffect?: Effect.Effect<
    ReadonlyArray<{
      readonly kind: "claude" | "codex";
      readonly instanceId: ProviderInstanceId;
      readonly model: string;
    }>
  >;
  calls: number;
  interrupted: number;
  answer: Effect.Effect<unknown, MatterPredictionRunner.MatterPredictionRunError>;
}

const makeThreadFixture = (threadId: ThreadId, nowMs: number): ThreadFixture => {
  const at = DateTime.makeUnsafe(nowMs);
  return {
    projection: {
      thread: {
        id: threadId,
        title: "Fix PR #59890 contract drift",
        lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: threadId },
        archivedAt: null,
        deletedAt: null,
      } as OrchestrationV2ThreadProjection["thread"],
      runs: [
        {
          id: RunId.make("run:1"),
          threadId,
          ordinal: 1,
          status: "running",
          providerInstanceId: instanceId,
          startedAt: at,
        } as OrchestrationV2Run,
      ],
      runtimeRequests: [],
      messages: [
        {
          id: MessageId.make("msg:1"),
          threadId,
          role: "user",
          text: "Inspect PR #59890 contract drift and fix schema mismatches",
          streaming: false,
          attachments: [],
          createdAt: at,
          updatedAt: at,
        } as unknown as OrchestrationV2ThreadProjection["messages"][number],
      ],
      turnItems: [],
    },
  };
};

const makeHarness = (threadIds: ReadonlyArray<ThreadId>, nowMs = 0): Harness => ({
  threads: new Map(threadIds.map((id) => [id, makeThreadFixture(id, nowMs)])),
  enabled: true,
  routeCalls: [],
  routes: [{ kind: "claude", instanceId, model: "claude-haiku-5-5" }],
  calls: 0,
  interrupted: 0,
  answer: Effect.succeed({ status: "Checking PR #59890 contract" }),
});

const layerFor = (
  harness: Harness,
  options: MatterLiveStatusNarrator.MatterLiveStatusNarratorOptions = {},
) => {
  const settingsLayer = ServerSettings.ServerSettingsService.layerTest({
    matterLiveStatusNarrationEnabled: harness.enabled,
  });
  const viewersLayer = ThreadViewers.layer;
  const projectionLayer = Layer.succeed(ProjectionStore.ProjectionStoreV2, {
    getThreadSnapshotWindow: (threadId: ThreadId) =>
      Effect.sync(() => {
        const fixture = harness.threads.get(threadId);
        if (!fixture) throw new Error(`missing thread ${threadId}`);
        return {
          schemaVersion: 1,
          snapshotSequence: 0,
          projection: fixture.projection as OrchestrationV2ThreadProjection,
        };
      }),
  } as unknown as ProjectionStore.ProjectionStoreV2["Service"]);
  const runnerLayer = Layer.succeed(MatterPredictionRunner.MatterPredictionRunner, {
    routes: (input) =>
      Effect.suspend(() => {
        harness.routeCalls.push({ tier: input.tier });
        return harness.routesEffect ?? Effect.succeed(harness.routes);
      }),
    run: () =>
      Effect.suspend(() => {
        harness.calls += 1;
        return harness.answer;
      }).pipe(
        Effect.onInterrupt(() =>
          Effect.sync(() => {
            harness.interrupted += 1;
          }),
        ),
      ),
  });
  return MatterLiveStatusNarrator.layerCoordinatorWithOptions(options).pipe(
    Layer.provideMerge(Layer.mergeAll(settingsLayer, viewersLayer)),
    Layer.provide(Layer.mergeAll(projectionLayer, runnerLayer)),
  );
};

const settle = Effect.gen(function* () {
  for (let i = 0; i < 6; i += 1) yield* Effect.yieldNow;
});

const makeCmdItem = (
  threadId: ThreadId,
  id: string,
  input: string,
  nowMs: number,
  overrides: Partial<Extract<Item, { type: "command_execution" }>> = {},
): Item => {
  const at = DateTime.makeUnsafe(nowMs);
  return {
    id: TurnItemId.make(id),
    threadId,
    runId: RunId.make("run:1"),
    nodeId: null,
    providerThreadId: null,
    providerTurnId: null,
    nativeItemRef: null,
    parentItemId: null,
    ordinal: 1,
    status: "running",
    title: null,
    startedAt: at,
    completedAt: null,
    updatedAt: at,
    type: "command_execution",
    input,
    ...overrides,
  };
};

const emitRun = (threadId: ThreadId, status: OrchestrationV2Run["status"], startedAtMs = 0) =>
  Effect.gen(function* () {
    const narrator = yield* MatterLiveStatusNarrator.MatterLiveStatusNarrator;
    yield* narrator.observe({
      type: "run.updated",
      threadId,
      payload: {
        id: RunId.make("run:1"),
        threadId,
        ordinal: 1,
        status,
        providerInstanceId: instanceId,
        startedAt: DateTime.makeUnsafe(startedAtMs),
      } as OrchestrationV2Run,
    } as OrchestrationV2DomainEvent);
  });

const emitItem = (harness: Harness, item: Item) =>
  Effect.gen(function* () {
    const narrator = yield* MatterLiveStatusNarrator.MatterLiveStatusNarrator;
    const fixture = harness.threads.get(item.threadId)!;
    fixture.projection = {
      ...fixture.projection,
      turnItems: [
        ...fixture.projection.turnItems.filter((existing) => existing.id !== item.id),
        item,
      ],
    };
    yield* narrator.observe({
      type: "turn-item.updated",
      threadId: item.threadId,
      payload: item,
    } as OrchestrationV2DomainEvent);
  });

const viewThreads = (threadIds: ReadonlyArray<ThreadId>) =>
  Effect.gen(function* () {
    const viewers = yield* ThreadViewers.ThreadViewers;
    for (const id of threadIds) yield* viewers.view(id);
  });

describe("MatterLiveStatusNarrator", () => {
  const t1 = ThreadId.make("thread:1");
  const t2 = ThreadId.make("thread:2");
  const t3 = ThreadId.make("thread:3");

  it.effect("makes zero LLM calls when disabled or unwatched", () => {
    const harness = makeHarness([t1]);
    harness.enabled = false;
    return Effect.gen(function* () {
      const settings = yield* ServerSettings.ServerSettingsService;
      yield* Effect.scoped(
        Effect.gen(function* () {
          yield* viewThreads([t1]);
          yield* emitRun(t1, "running", 0);
          yield* emitItem(
            harness,
            makeCmdItem(t1, "c1", "node -e '1+1'", 0, { status: "completed" }),
          );
          yield* emitItem(harness, makeCmdItem(t1, "c2", "node -e '2+2'", 100));
          yield* TestClock.adjust("10 seconds");
          yield* settle;
          assert.strictEqual(harness.calls, 0);
        }),
      );

      // Enable setting, but nobody is watching now that the viewer scope closed.
      yield* settings.updateSettings({ matterLiveStatusNarrationEnabled: true });
      yield* emitItem(harness, makeCmdItem(t1, "c3", "node -e '3+3'", 10_000));
      yield* TestClock.adjust("10 seconds");
      yield* settle;
      assert.strictEqual(harness.calls, 0);
    }).pipe(Effect.provide(layerFor(harness)));
  });

  it.effect("makes zero LLM calls when Tier 1 already has strong intent", () => {
    const harness = makeHarness([t1]);
    return Effect.scoped(
      Effect.gen(function* () {
        yield* viewThreads([t1]);
        yield* emitRun(t1, "running", 0);
        const at = DateTime.makeUnsafe(0);
        yield* emitItem(harness, {
          id: TurnItemId.make("r1"),
          threadId: t1,
          runId: RunId.make("run:1"),
          nodeId: null,
          providerThreadId: null,
          providerTurnId: null,
          nativeItemRef: null,
          parentItemId: null,
          ordinal: 1,
          status: "completed",
          title: null,
          startedAt: at,
          completedAt: at,
          updatedAt: at,
          type: "reasoning",
          text: "**Inspecting PR #59890 contract**",
          streaming: false,
        });
        yield* emitItem(
          harness,
          makeCmdItem(t1, "c1", "node -e '1+1'", 100, { status: "completed" }),
        );
        yield* emitItem(harness, makeCmdItem(t1, "c2", "node -e '2+2'", 200));
        yield* TestClock.adjust("10 seconds");
        yield* settle;
        assert.strictEqual(harness.calls, 0);
      }),
    ).pipe(Effect.provide(layerFor(harness)));
  });

  it.effect("makes zero LLM calls for unattended scheduled runs when not directly viewed", () => {
    const harness = makeHarness([t1]);
    return Effect.gen(function* () {
      const narrator = yield* MatterLiveStatusNarrator.MatterLiveStatusNarrator;
      const sseFiber = yield* Stream.runDrain(narrator.events()).pipe(Effect.forkChild);
      yield* settle;

      const at = DateTime.makeUnsafe(0);
      yield* emitRun(t1, "running", 0);
      yield* emitItem(harness, {
        id: TurnItemId.make("u1"),
        threadId: t1,
        runId: RunId.make("run:1"),
        nodeId: null,
        providerThreadId: null,
        providerTurnId: null,
        nativeItemRef: null,
        parentItemId: null,
        ordinal: 0,
        status: "completed",
        title: null,
        startedAt: at,
        completedAt: at,
        updatedAt: at,
        type: "user_message",
        messageId: MessageId.make("m-sched"),
        scheduledTaskId: ScheduledTaskId.make("sched:1"),
        inputIntent: "turn_start",
        text: "nightly cleanup",
        attachments: [],
        createdAt: at,
        createdBy: "system",
      } as unknown as Item);
      yield* emitItem(
        harness,
        makeCmdItem(t1, "c1", "node -e '1+1'", 100, { status: "completed" }),
      );
      yield* emitItem(harness, makeCmdItem(t1, "c2", "node -e '2+2'", 200));
      yield* TestClock.adjust("10 seconds");
      yield* settle;
      assert.strictEqual(harness.calls, 0);
      yield* Fiber.interrupt(sseFiber);
    }).pipe(Effect.provide(layerFor(harness)));
  });

  it.effect("enforces 6s dwell, 20s cooldown, fingerprint dedupe, and fast-tier routing", () => {
    const harness = makeHarness([t1]);
    return Effect.scoped(
      Effect.gen(function* () {
        yield* viewThreads([t1]);
        const narrator = yield* MatterLiveStatusNarrator.MatterLiveStatusNarrator;
        yield* emitRun(t1, "running", 0);
        yield* emitItem(
          harness,
          makeCmdItem(t1, "c1", "node -e '1+1'", 0, { status: "completed" }),
        );
        yield* emitItem(harness, makeCmdItem(t1, "c2", "node -e '2+2'", 100));

        yield* TestClock.adjust("5999 millis");
        yield* settle;
        assert.strictEqual(harness.calls, 0);

        yield* TestClock.adjust("1 millis");
        yield* settle;
        assert.strictEqual(harness.calls, 1);
        assert.deepStrictEqual(harness.routeCalls, [{ tier: "fast" }]);
        const listed = yield* narrator.list();
        assert.strictEqual(listed.length, 1);
        assert.strictEqual(listed[0]?.phrase, "Checking PR #59890 contract");

        yield* TestClock.adjust("10 seconds");
        yield* emitItem(harness, makeCmdItem(t1, "c3", "node -e '3+3'", 16_000));
        yield* settle;
        assert.strictEqual(harness.calls, 1);

        harness.answer = Effect.succeed({ status: "Verifying contract diff" });
        yield* TestClock.adjust("10 seconds");
        yield* settle;
        assert.strictEqual(harness.calls, 2);
        assert.strictEqual((yield* narrator.list())[0]?.phrase, "Verifying contract diff");

        yield* TestClock.adjust("25 seconds");
        yield* emitItem(harness, makeCmdItem(t1, "c3", "node -e '3+3'", 16_000));
        yield* settle;
        assert.strictEqual(harness.calls, 2);
      }),
    ).pipe(Effect.provide(layerFor(harness)));
  });

  it.effect("aborts in-flight call immediately when Tier 1 intent arrives", () => {
    const harness = makeHarness([t1]);
    harness.answer = Effect.never;
    return Effect.scoped(
      Effect.gen(function* () {
        yield* viewThreads([t1]);
        const narrator = yield* MatterLiveStatusNarrator.MatterLiveStatusNarrator;
        yield* emitRun(t1, "running", 0);
        yield* emitItem(harness, makeCmdItem(t1, "c1", "node -e '1+1'", 0));
        yield* TestClock.adjust("6 seconds");
        yield* settle;
        assert.strictEqual(harness.calls, 1);

        const at = DateTime.makeUnsafe(6_000);
        yield* emitItem(harness, {
          id: TurnItemId.make("todo:1"),
          threadId: t1,
          runId: RunId.make("run:1"),
          nodeId: null,
          providerThreadId: null,
          providerTurnId: null,
          nativeItemRef: null,
          parentItemId: null,
          ordinal: 2,
          status: "running",
          title: null,
          startedAt: at,
          completedAt: null,
          updatedAt: at,
          type: "todo_list",
          planId: PlanId.make("p1"),
          steps: [{ id: "s1", status: "running", text: "Wire live status endpoint" }],
        });
        yield* settle;
        assert.strictEqual(harness.interrupted, 1);
        assert.deepStrictEqual(yield* narrator.list(), []);
      }),
    ).pipe(Effect.provide(layerFor(harness)));
  });

  it.effect("clears published phrase immediately when run completes", () => {
    const harness = makeHarness([t1]);
    return Effect.scoped(
      Effect.gen(function* () {
        yield* viewThreads([t1]);
        const narrator = yield* MatterLiveStatusNarrator.MatterLiveStatusNarrator;
        yield* emitRun(t1, "running", 0);
        yield* emitItem(harness, makeCmdItem(t1, "c1", "node -e '1+1'", 0));
        yield* TestClock.adjust("6 seconds");
        yield* settle;
        assert.strictEqual((yield* narrator.list()).length, 1);

        yield* emitRun(t1, "completed", 0);
        yield* settle;
        assert.deepStrictEqual(yield* narrator.list(), []);
      }),
    ).pipe(Effect.provide(layerFor(harness)));
  });

  it.effect(
    "enforces max 2 concurrent host calls, daily host cap, and zero retries on failure",
    () => {
      const harness = makeHarness([t1, t2, t3]);
      harness.answer = Effect.never;
      return Effect.scoped(
        Effect.gen(function* () {
          yield* viewThreads([t1, t2, t3]);
          for (const id of [t1, t2, t3]) {
            yield* emitRun(id, "running", 0);
            yield* emitItem(harness, makeCmdItem(id, `${id}:c1`, "node -e '1'", 0));
          }
          yield* TestClock.adjust("6 seconds");
          yield* settle;
          assert.strictEqual(harness.calls, 2);

          yield* emitRun(t1, "completed", 0);
          yield* emitRun(t2, "completed", 0);
          yield* settle;
          harness.answer = Effect.succeed({ status: "Checking third thread" });
          yield* emitItem(harness, makeCmdItem(t3, "t3:c2", "node -e '2'", 6_000));
          yield* TestClock.adjust("6 seconds");
          yield* settle;
          assert.strictEqual(harness.calls, 2);

          const failHarness = makeHarness([t1]);
          failHarness.routes = [
            { kind: "claude", instanceId, model: "claude-haiku-5-5" },
            { kind: "codex", instanceId: ProviderInstanceId.make("codex"), model: "gpt-6-luna" },
          ];
          failHarness.answer = Effect.fail(
            new MatterPredictionRunner.MatterPredictionRunError({
              routeKind: "claude",
              instanceId,
              stage: "exit",
            }),
          );
          yield* Effect.scoped(
            Effect.gen(function* () {
              yield* viewThreads([t1]);
              yield* emitRun(t1, "running", 0);
              yield* emitItem(failHarness, makeCmdItem(t1, "f1", "node -e '1'", 0));
              yield* TestClock.adjust("6 seconds");
              yield* settle;
              assert.strictEqual(failHarness.calls, 1);
            }),
          ).pipe(Effect.provide(layerFor(failHarness, { dailyCap: 5 })));
        }),
      ).pipe(Effect.provide(layerFor(harness, { dailyCap: 2 })));
    },
  );

  it.effect(
    "makes zero model calls and publishes nothing if disabled during route selection",
    () => {
      const harness = makeHarness([t1]);
      return Effect.scoped(
        Effect.gen(function* () {
          const routeStarted = yield* Deferred.make<void>();
          const releaseRoute = yield* Deferred.make<void>();
          harness.routesEffect = Deferred.succeed(routeStarted, undefined).pipe(
            Effect.andThen(Deferred.await(releaseRoute)),
            Effect.as(harness.routes),
          );

          const narrator = yield* MatterLiveStatusNarrator.MatterLiveStatusNarrator;
          const settings = yield* ServerSettings.ServerSettingsService;
          yield* viewThreads([t1]);
          yield* emitRun(t1, "running", 0);
          yield* emitItem(
            harness,
            makeCmdItem(t1, "c1", "node -e '1+1'", 0, { status: "completed" }),
          );
          yield* emitItem(harness, makeCmdItem(t1, "c2", "node -e '2+2'", 100));

          yield* TestClock.adjust("6 seconds");
          yield* Deferred.await(routeStarted);

          // User disables narration while route selection is in flight.
          yield* settings.updateSettings({ matterLiveStatusNarrationEnabled: false });
          yield* Deferred.succeed(releaseRoute, undefined);
          yield* settle;

          assert.strictEqual(harness.calls, 0);
          assert.deepStrictEqual(yield* narrator.list(), []);
        }),
      ).pipe(Effect.provide(layerFor(harness)));
    },
  );

  it.effect(
    "makes zero model calls and publishes nothing if last watcher disconnects during route selection",
    () => {
      const harness = makeHarness([t1]);
      return Effect.gen(function* () {
        const routeStarted = yield* Deferred.make<void>();
        const releaseRoute = yield* Deferred.make<void>();
        harness.routesEffect = Deferred.succeed(routeStarted, undefined).pipe(
          Effect.andThen(Deferred.await(releaseRoute)),
          Effect.as(harness.routes),
        );

        const narrator = yield* MatterLiveStatusNarrator.MatterLiveStatusNarrator;
        const viewers = yield* ThreadViewers.ThreadViewers;
        const viewerScope = yield* Scope.make();
        yield* Scope.provide(viewers.view(t1), viewerScope);

        yield* emitRun(t1, "running", 0);
        yield* emitItem(
          harness,
          makeCmdItem(t1, "c1", "node -e '1+1'", 0, { status: "completed" }),
        );
        yield* emitItem(harness, makeCmdItem(t1, "c2", "node -e '2+2'", 100));

        yield* TestClock.adjust("6 seconds");
        yield* Deferred.await(routeStarted);

        // Last watcher disconnects while route selection is in flight.
        yield* Scope.close(viewerScope, Exit.void);
        yield* Deferred.succeed(releaseRoute, undefined);
        yield* settle;

        assert.strictEqual(harness.calls, 0);
        assert.deepStrictEqual(yield* narrator.list(), []);
      }).pipe(Effect.provide(layerFor(harness)));
    },
  );

  it.effect(
    "discards returned phrase if disabled or unwatched while the model call is in flight",
    () => {
      const harness = makeHarness([t1]);
      return Effect.gen(function* () {
        const callStarted = yield* Deferred.make<void>();
        const releaseCall = yield* Deferred.make<void>();
        harness.answer = Deferred.succeed(callStarted, undefined).pipe(
          Effect.andThen(Deferred.await(releaseCall)),
          Effect.as({ status: "Checking PR #59890 contract" }),
        );

        const narrator = yield* MatterLiveStatusNarrator.MatterLiveStatusNarrator;
        const settings = yield* ServerSettings.ServerSettingsService;
        yield* Effect.scoped(
          Effect.gen(function* () {
            yield* viewThreads([t1]);
            yield* emitRun(t1, "running", 0);
            yield* emitItem(
              harness,
              makeCmdItem(t1, "c1", "node -e '1+1'", 0, { status: "completed" }),
            );
            yield* emitItem(harness, makeCmdItem(t1, "c2", "node -e '2+2'", 100));

            yield* TestClock.adjust("6 seconds");
            yield* Deferred.await(callStarted);

            // Disable narration while model call is already running.
            yield* settings.updateSettings({ matterLiveStatusNarrationEnabled: false });
            yield* Deferred.succeed(releaseCall, undefined);
            yield* settle;

            assert.strictEqual(harness.calls, 1);
            assert.deepStrictEqual(yield* narrator.list(), []);
          }),
        );
      }).pipe(Effect.provide(layerFor(harness)));
    },
  );

  it.effect("makes zero LLM calls when an active subagent already provides progress intent", () => {
    const harness = makeHarness([t1]);
    return Effect.scoped(
      Effect.gen(function* () {
        yield* viewThreads([t1]);
        yield* emitRun(t1, "running", 0);
        const at = DateTime.makeUnsafe(0);
        yield* emitItem(harness, {
          id: TurnItemId.make("sub:1"),
          threadId: t1,
          runId: RunId.make("run:1"),
          nodeId: null,
          providerThreadId: null,
          providerTurnId: null,
          nativeItemRef: null,
          parentItemId: null,
          ordinal: 1,
          status: "running",
          title: "SDK Reviewer",
          startedAt: at,
          completedAt: null,
          updatedAt: at,
          type: "subagent",
          subagentId: NodeId.make("child:1"),
          origin: "app_owned",
          driver: ProviderDriverKind.make("codex"),
          providerInstanceId: ProviderInstanceId.make("codex"),
          childThreadId: null,
          prompt: "review sdk",
          progress: "Reviewing SDK configuration",
          result: null,
        });
        yield* emitItem(
          harness,
          makeCmdItem(t1, "c1", "node -e '1+1'", 100, { status: "completed" }),
        );
        yield* emitItem(harness, makeCmdItem(t1, "c2", "node -e '2+2'", 200));
        yield* TestClock.adjust("10 seconds");
        yield* settle;
        assert.strictEqual(harness.calls, 0);
      }),
    ).pipe(Effect.provide(layerFor(harness)));
  });

  it.effect(
    "makes zero wasted LLM calls for command-based subagent progress matching its title",
    () => {
      const harness = makeHarness([t1]);
      return Effect.scoped(
        Effect.gen(function* () {
          yield* viewThreads([t1]);
          yield* emitRun(t1, "running", 0);
          const at = DateTime.makeUnsafe(0);
          yield* emitItem(harness, {
            id: TurnItemId.make("sub:git-status"),
            threadId: t1,
            runId: RunId.make("run:1"),
            nodeId: null,
            providerThreadId: null,
            providerTurnId: null,
            nativeItemRef: null,
            parentItemId: null,
            ordinal: 1,
            status: "running",
            title: "Git status",
            startedAt: at,
            completedAt: null,
            updatedAt: at,
            type: "subagent",
            subagentId: NodeId.make("child:git-status"),
            origin: "app_owned",
            driver: ProviderDriverKind.make("codex"),
            providerInstanceId: ProviderInstanceId.make("codex"),
            childThreadId: null,
            prompt: "check git status",
            progress: "Running git status",
            result: null,
          });
          yield* TestClock.adjust("10 seconds");
          yield* settle;
          assert.strictEqual(harness.calls, 0);
        }),
      ).pipe(Effect.provide(layerFor(harness)));
    },
  );

  it("prunes stale attempt entries past cooldown and bounds map size to cap", () => {
    const attempts = new Map<ThreadId, number>();
    for (let i = 0; i < 550; i += 1) {
      attempts.set(ThreadId.make(`thread:${i}`), i < 100 ? 0 : 19_000 + i);
    }
    MatterLiveStatusNarrator.pruneLastAttemptMap(attempts, 20_000, 20_000, 500);
    // All 100 stale entries (age >= 20_000ms) are removed.
    assert.strictEqual(attempts.has(ThreadId.make("thread:0")), false);
    assert.strictEqual(attempts.has(ThreadId.make("thread:99")), false);
    assert.strictEqual(attempts.size, 450);

    // Adding more fresh entries caps total size at maxEntries by evicting oldest.
    for (let i = 550; i < 700; i += 1) {
      attempts.set(ThreadId.make(`thread:${i}`), 20_000);
    }
    MatterLiveStatusNarrator.pruneLastAttemptMap(attempts, 20_000, 20_000, 500);
    assert.strictEqual(attempts.size, 500);
    assert.strictEqual(attempts.has(ThreadId.make("thread:100")), false);
    assert.strictEqual(attempts.has(ThreadId.make("thread:699")), true);
  });
});
