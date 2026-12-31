import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { assert, it } from "@effect/vitest";
import { CommandId, MessageId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ServerSettings from "../serverSettings.ts";
import { CodexProviderCapabilities } from "./Adapters/CodexAdapterSupport.ts";
import * as CommandReceiptStore from "./CommandReceiptStore.ts";
import * as EffectOutbox from "./EffectOutbox.ts";
import * as EventStore from "./EventStore.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import * as ProviderAdapterRegistry from "./ProviderAdapterRegistry.ts";
import * as ThreadManagementService from "./ThreadManagementService.ts";
import * as ProviderReplayHarness from "../../testkit/ProviderReplayHarness.ts";

const instanceId = ProviderInstanceId.make("codex");
const modelSelection = { instanceId, model: "gpt-5.1-codex" };
const adapter = {
  instanceId,
  driver: ProviderDriverKind.make("codex"),
  getCapabilities: () => Effect.succeed(CodexProviderCapabilities),
  planSelectionTransition: () => Effect.succeed({ type: "apply_on_next_turn" as const }),
  openSession: () => Effect.die("Runs here never reach a provider"),
} as ProviderAdapter.ProviderAdapter["Service"];
const layerDatabase = SqlitePersistence.layerMemory;
const layerTest = ThreadManagementService.layer.pipe(
  Layer.provideMerge(
    Layer.mergeAll(
      layerDatabase,
      ProjectionStore.layer.pipe(
        Layer.provide(NodeCrypto.layerDigest),
        Layer.provide(layerDatabase),
      ),
      EventStore.layer.pipe(Layer.provide(layerDatabase)),
      EffectOutbox.layer.pipe(Layer.provide(layerDatabase)),
      ProviderReplayHarness.layerWithRegistry(
        { name: "matter-delegation-hold" },
        ProviderAdapterRegistry.layerFromAdapters([adapter]),
        { databaseLayer: layerDatabase, runEffectWorker: false },
      ),
    ),
  ),
  Layer.provideMerge(ServerSettings.layerTest()),
  Layer.provideMerge(CommandReceiptStore.layer.pipe(Layer.provide(layerDatabase))),
);

const startParent = (threadId: ThreadId) =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    yield* orchestrator.dispatch({
      type: "thread.create",
      commandId: CommandId.make(`create:${threadId}`),
      threadId,
      projectId: ProjectId.make("project:matter-delegation-hold"),
      title: threadId,
      modelSelection,
      runtimeMode: "full-access",
      interactionMode: "default",
      branch: null,
      worktreePath: null,
      createdBy: "user",
      creationSource: "web",
    });
    yield* orchestrator.dispatch({
      type: "message.dispatch",
      commandId: CommandId.make(`send:${threadId}`),
      threadId,
      messageId: MessageId.make(`message:${threadId}`),
      text: "Fan out.",
      attachments: [],
      dispatchMode: { type: "start_immediately" },
      createdBy: "user",
      creationSource: "web",
    });
  });

const delegateHeld = (parentThreadId: ThreadId, task: string, worktree = false) =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const parentRun = (yield* orchestrator.getThreadProjection(parentThreadId)).runs.at(-1)!;
    yield* orchestrator.dispatch({
      type: "delegated_task.request",
      commandId: CommandId.make(`delegate:${task}`),
      parentThreadId,
      parentRunId: parentRun.id,
      parentNodeId: parentRun.rootNodeId!,
      task,
      modelSelection,
      runtimeMode: "full-access",
      interactionMode: "default",
      completionWake: "always",
      holdStart: true,
      ...(worktree ? { workspaceStrategy: { type: "worktree" as const, baseRef: "main" } } : {}),
      createdBy: "agent",
      creationSource: "mcp",
    });
    const parent = yield* orchestrator.getThreadProjection(parentThreadId);
    const childThreadId = parent.subagents.find((task_) => task_.prompt === task)!.childThreadId!;
    const child = yield* orchestrator.getThreadProjection(childThreadId);
    return { childThreadId, child, parent };
  });

it.effect("a held delegation keeps its child waiting in its parent's checkout until released", () =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const parentThreadId = ThreadId.make("thread:matter-hold-parent");
    yield* startParent(parentThreadId);
    const { childThreadId, child, parent } = yield* delegateHeld(parentThreadId, "held task");

    assert.deepEqual(
      child.runs.map((run) => run.status),
      ["preparing"],
    );
    assert.isUndefined(child.runs[0]!.workspacePreparation);
    assert.isTrue(child.runs[0]!.waitingForAccount);
    assert.isTrue(
      (yield* orchestrator.getThreadShell(childThreadId))?.activityRunWaitingForAccount,
    );
    // Shared isolation: the child keeps the parent's checkout rather than waiting for a new one.
    assert.equal(child.thread.worktreePath, parent.thread.worktreePath);
    assert.equal(parent.subagents[0]!.status, "running");

    yield* orchestrator.dispatch({
      type: "prepared-run.release",
      commandId: CommandId.make("release:held task"),
      threadId: childThreadId,
      runId: child.runs[0]!.id,
    });
    const released = yield* orchestrator.getThreadProjection(childThreadId);
    assert.notStrictEqual(released.runs[0]?.waitingForAccount, true);
    assert.notStrictEqual(
      (yield* orchestrator.getThreadShell(childThreadId))?.activityRunWaitingForAccount,
      true,
    );
    assert.deepEqual(
      released.runs.map((run) => run.status),
      ["starting"],
    );
  }).pipe(Effect.provide(layerTest)),
);

it.effect(
  "a held worktree changes from waiting for its account to setting up before the provider starts",
  () =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const parentThreadId = ThreadId.make("thread:matter-hold-worktree");
      yield* startParent(parentThreadId);
      const { childThreadId, child } = yield* delegateHeld(parentThreadId, "worktree task", true);
      const run = child.runs[0]!;
      assert.isTrue(run.waitingForAccount);
      assert.equal(run.workspacePreparation?.type, "worktree");
      assert.isTrue(
        (yield* orchestrator.getThreadShell(childThreadId))?.activityRunWaitingForAccount,
      );
      yield* orchestrator.dispatch({
        type: "prepared-run.progress",
        commandId: CommandId.make("progress:worktree task"),
        threadId: childThreadId,
        runId: run.id,
        phase: "worktree",
      });
      const admitted = yield* orchestrator.getThreadProjection(childThreadId);
      assert.equal(admitted.runs[0]?.status, "preparing");
      assert.notStrictEqual(admitted.runs[0]?.waitingForAccount, true);
      assert.notStrictEqual(
        (yield* orchestrator.getThreadShell(childThreadId))?.activityRunWaitingForAccount,
        true,
      );
    }).pipe(Effect.provide(layerTest)),
);

it.effect("stopping a held child ends it without starting it", () =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const parentThreadId = ThreadId.make("thread:matter-hold-stop-parent");
    yield* startParent(parentThreadId);
    const { childThreadId } = yield* delegateHeld(parentThreadId, "stopped task");

    yield* orchestrator.dispatch({
      type: "thread.stop",
      commandId: CommandId.make("stop:held child"),
      threadId: childThreadId,
    });
    const stopped = yield* orchestrator.getThreadProjection(childThreadId);
    assert.notStrictEqual(
      (yield* orchestrator.getThreadShell(childThreadId))?.activityRunWaitingForAccount,
      true,
    );
    assert.notInclude(
      stopped.runs.map((run) => run.status),
      "preparing",
    );
    assert.notInclude(
      stopped.runs.map((run) => run.status),
      "starting",
    );
  }).pipe(Effect.provide(layerTest)),
);
