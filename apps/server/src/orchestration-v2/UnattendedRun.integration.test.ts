import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  CommandId,
  EventId,
  GuestMessageId,
  GuestShareId,
  MessageId,
  ProjectId,
  ProviderThreadId,
  ProviderTurnId,
  RunId,
  RuntimeRequestId,
  ThreadId,
} from "@t3tools/contracts/baseSchemas";
import type {
  OrchestrationV2DomainEvent,
  OrchestrationV2RuntimeRequest,
} from "@t3tools/contracts/orchestrationV2";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as IdAllocator from "@t3tools/provider-core/server/IdAllocator";
import * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";

import { ClaudeProviderCapabilities } from "./Adapters/ClaudeAdapter.ts";
import * as EffectWorker from "./EffectWorker.ts";
import * as EventSink from "./EventSink.ts";
import * as Orchestrator from "./Orchestrator.ts";
import { encodeThreadHistoryCursor } from "./threadHistoryPaging.ts";
import * as ProviderAdapterRegistry from "./ProviderAdapterRegistry.ts";
import { UNATTENDED_APPROVAL_DECLINED } from "./RunExecutionService.ts";
import * as ThreadManagementService from "./ThreadManagementService.ts";
import * as ProviderReplayHarness from "../../testkit/ProviderReplayHarness.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";

const driver = ProviderDriverKind.make("claudeAgent");
const instanceId = ProviderInstanceId.make("claudeAgent");
const modelSelection = { instanceId, model: "claude-test" };

interface StartedTurn {
  readonly turn: ProviderAdapter.ProviderAdapterTurnInput;
  readonly events: Queue.Queue<ProviderAdapter.ProviderAdapterEvent>;
}

interface Wake {
  open: "shown" | "unshown" | undefined;
  onRefuse?: (turn: ProviderAdapter.ProviderAdapterTurnInput) => Effect.Effect<void>;
}

const withOrchestrator = <A, E, R>(
  modes:
    | "full-access"
    | "auto-accept-edits"
    | { readonly runtimeMode: "full-access"; readonly interactionMode: "plan" },
  body: (harness: {
    readonly turns: Array<StartedTurn>;
    readonly responses: Array<ProviderAdapter.ProviderAdapterRuntimeRequestResponseInput>;
    readonly threadId: ThreadId;
    /** The turn the provider opened by itself, which refuses the ones kept apart from it. */
    readonly wake: Wake;
    readonly steers: Array<string>;
  }) => Effect.Effect<A, E, R>,
) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const cwd = yield* fs.makeTempDirectoryScoped({ prefix: "t3-unattended-" });
    const turns: Array<StartedTurn> = [];
    const wake: Wake = { open: undefined };
    const steers: Array<string> = [];
    const responses: Array<ProviderAdapter.ProviderAdapterRuntimeRequestResponseInput> = [];
    const adapter: ProviderAdapter.ProviderAdapter["Service"] = {
      instanceId,
      driver,
      getCapabilities: () => Effect.succeed(ClaudeProviderCapabilities),
      planSelectionTransition: () => Effect.succeed({ type: "apply_on_next_turn" }),
      openSession: (input) =>
        Effect.gen(function* () {
          const now = yield* DateTime.now;
          const events = yield* Queue.unbounded<ProviderAdapter.ProviderAdapterEvent>();
          const session: ProviderAdapter.ProviderAdapterSessionRuntime = {
            instanceId,
            driver,
            providerSessionId: input.providerSessionId,
            providerSession: {
              id: input.providerSessionId,
              driver,
              providerInstanceId: instanceId,
              status: "ready",
              cwd,
              model: modelSelection.model,
              capabilities: ClaudeProviderCapabilities,
              createdAt: now,
              updatedAt: now,
              lastError: null,
            },
            events: Stream.fromQueue(events),
            ensureThread: ({ threadId }) =>
              Effect.succeed({
                id: ProviderThreadId.make(`provider-thread:${threadId}`),
                driver,
                providerInstanceId: instanceId,
                providerSessionId: input.providerSessionId,
                appThreadId: threadId,
                ownerNodeId: null,
                nativeThreadRef: { driver, nativeId: `native:${threadId}`, strength: "strong" },
                nativeConversationHeadRef: null,
                status: "idle",
                firstRunOrdinal: null,
                lastRunOrdinal: null,
                handoffIds: [],
                forkedFrom: null,
                createdAt: now,
                updatedAt: now,
              }),
            resumeThread: ({ providerThread }) => Effect.succeed(providerThread),
            openWake: () => Effect.sync(() => wake.open),
            startTurn: (turn) =>
              Effect.gen(function* () {
                const keptApart = turn.message.keepsWakesApart;
                if (
                  wake.open !== undefined &&
                  keptApart !== undefined &&
                  turn.message.creationSource !== "provider" &&
                  !(keptApart === "chat" && wake.open === "unshown")
                ) {
                  yield* wake.onRefuse?.(turn) ?? Effect.void;
                  return yield* new ProviderAdapter.ProviderAdapterTurnStartError({
                    driver,
                    threadId: turn.threadId,
                    providerThreadId: turn.providerThread.id,
                    runId: turn.runId,
                    cause: new ProviderAdapter.ProviderAdapterProtocolError({
                      driver,
                      detail: "busy",
                      reason: "wake_running",
                    }),
                  });
                }
                turns.push({ turn, events });
                yield* Queue.offer(events, {
                  type: "provider_turn.updated",
                  driver,
                  providerTurn: {
                    id: ProviderTurnId.make(`provider-turn:${turn.attemptId}`),
                    providerThreadId: turn.providerThread.id,
                    nodeId: turn.rootNodeId,
                    runAttemptId: turn.attemptId,
                    nativeTurnRef: null,
                    ordinal: turn.providerTurnOrdinal,
                    status: "running",
                    startedAt: now,
                    completedAt: null,
                  },
                });
              }),
            steerTurn: ({ message }) => Effect.sync(() => void steers.push(message.text)),
            interruptTurn: () => Effect.void,
            respondToRuntimeRequest: (response) => Effect.sync(() => void responses.push(response)),
            readThreadSnapshot: () => Effect.die("unused"),
            rollbackThread: () => Effect.die("unused"),
            forkThread: () => Effect.die("unused"),
          };
          return {
            ...session,
            resumeTurn: (turn) => session.startTurn(ProviderAdapter.resumeTurnInput(turn)),
          };
        }),
    };
    const databaseLayer = SqlitePersistence.layerFromPath(path.join(cwd, "state.sqlite")).pipe(
      Layer.provide(NodeServices.layer),
    );
    yield* Effect.provide(Effect.void, databaseLayer);
    const layer = ProviderReplayHarness.layerWithRegistry(
      { name: "unattended-run" },
      ProviderAdapterRegistry.layerSingle(adapter),
      { databaseLayer, runEffectWorker: false },
    );
    return yield* Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const threadId = ThreadId.make("thread:unattended");
      yield* orchestrator.dispatch({
        type: "thread.create",
        commandId: CommandId.make("create"),
        threadId,
        projectId: ProjectId.make("project:unattended"),
        title: "Bot",
        modelSelection,
        runtimeMode: typeof modes === "string" ? modes : modes.runtimeMode,
        interactionMode: typeof modes === "string" ? "default" : modes.interactionMode,
        branch: null,
        worktreePath: cwd,
        createdBy: "user",
        creationSource: "web",
      });
      return yield* body({ turns, responses, threadId, wake, steers });
    }).pipe(Effect.provide(layer));
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer));

const watch = (predicate: (event: OrchestrationV2DomainEvent) => boolean) =>
  Effect.gen(function* () {
    const eventSink = yield* EventSink.EventSinkV2;
    const afterSequence = yield* eventSink.latestSequence();
    return yield* eventSink.stream({ afterSequence }).pipe(
      Stream.map((stored) => stored.event),
      Stream.filter(predicate),
      Stream.take(1),
      Stream.runCollect,
      Effect.forkScoped,
    );
  });

const turnRunning = () =>
  watch((event) => event.type === "provider-turn.updated" && event.payload.status === "running");

/** Opens or ends a link whose guest can't see earlier work. */
const setGuestLink = Effect.fn(function* (threadId: ThreadId, live: boolean) {
  const { thread } = yield* (yield* Orchestrator.OrchestratorV2).getThreadRecords(threadId, []);
  const now = yield* DateTime.now;
  yield* (yield* EventSink.EventSinkV2).write({
    events: [
      {
        id: EventId.make(`event:link:${live}`),
        type: "thread.guest-share-updated",
        threadId,
        occurredAt: now,
        payload: {
          ...thread,
          guestShare: live
            ? {
                id: GuestShareId.make("share"),
                access: "full",
                hidesBefore: { runOrdinal: 1, openRunIds: [], openMessageIds: [] },
                host: "guest.example",
                createdAt: DateTime.formatIso(now),
                expiresAt: null,
                guestName: "Sam",
                messages: [],
              }
            : null,
        },
      },
    ],
  });
});

const send = (
  threadId: ThreadId,
  id: string,
  options: { readonly unattended?: true; readonly createdBy: "system" | "user" },
) =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const running = yield* turnRunning();
    yield* orchestrator.dispatch({
      type: "message.dispatch",
      commandId: CommandId.make(id),
      threadId,
      messageId: MessageId.make(`message:${id}`),
      text: id,
      attachments: [],
      dispatchMode: { type: "start_immediately" },
      ...(options.unattended ? { unattended: true as const } : {}),
      createdBy: options.createdBy,
      creationSource: "server",
    });
    yield* (yield* EffectWorker.OrchestrationEffectWorkerV2).drain();
    yield* Fiber.join(running);
  });

const endTurn = ({ turn, events }: StartedTurn) =>
  Effect.gen(function* () {
    const now = yield* DateTime.now;
    const ended = yield* watch(
      (event) => event.type === "run.updated" && event.payload.status === "completed",
    );
    const providerTurnId = ProviderTurnId.make(`provider-turn:${turn.attemptId}`);
    yield* Queue.offer(events, {
      type: "provider_turn.updated",
      driver,
      providerTurn: {
        id: providerTurnId,
        providerThreadId: turn.providerThread.id,
        nodeId: turn.rootNodeId,
        runAttemptId: turn.attemptId,
        nativeTurnRef: null,
        ordinal: turn.providerTurnOrdinal,
        status: "completed",
        startedAt: now,
        completedAt: now,
      },
    });
    yield* Queue.offer(events, {
      type: "turn.terminal",
      driver,
      providerThreadId: turn.providerThread.id,
      providerTurnId,
      runOrdinal: turn.runOrdinal,
      status: "completed",
      failure: null,
      threadDisposition: "reusable",
    });
    yield* Fiber.join(ended);
    yield* (yield* EffectWorker.OrchestrationEffectWorkerV2).drain();
  });

/** Raises an approval for a shell command in the turn, and returns every stored state of it. */
const raiseApproval = ({ turn, events }: StartedTurn, id: string) =>
  Effect.gen(function* () {
    const now = yield* DateTime.now;
    const requestId = RuntimeRequestId.make(id);
    const eventSink = yield* EventSink.EventSinkV2;
    const afterSequence = yield* eventSink.latestSequence();
    yield* Queue.offer(events, {
      type: "runtime_request.updated",
      driver,
      runtimeRequest: {
        id: requestId,
        nodeId: turn.rootNodeId,
        providerTurnId: ProviderTurnId.make(`provider-turn:${turn.attemptId}`),
        nativeRequestRef: null,
        kind: "command",
        status: "pending",
        responseCapability: {
          type: "live",
          providerSessionId: turn.providerThread.providerSessionId!,
          supportsFeedback: true,
        },
        createdAt: now,
        resolvedAt: null,
      },
    });
    const stored = yield* eventSink.stream({ afterSequence }).pipe(
      Stream.map((stored) => stored.event),
      Stream.filter(
        (
          event,
        ): event is Extract<OrchestrationV2DomainEvent, { type: "runtime-request.updated" }> =>
          event.type === "runtime-request.updated" && event.payload.id === requestId,
      ),
      Stream.take(1),
      Stream.runCollect,
    );
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const now2 = (yield* orchestrator.getThreadProjection(turn.threadId)).runtimeRequests.find(
      (request) => request.id === requestId,
    );
    return {
      first: [...stored][0]!.payload as OrchestrationV2RuntimeRequest,
      latest: now2,
    };
  });

it.live.each(["full-access", "auto-accept-edits"] as const)(
  "an unattended turn of a %s chat runs supervised and declines its approvals unseen",
  (runtimeMode) =>
    withOrchestrator(runtimeMode, ({ turns, responses, threadId }) =>
      Effect.gen(function* () {
        yield* send(threadId, "upkeep", { unattended: true, createdBy: "system" });
        const upkeep = turns[0]!;
        assert.equal(upkeep.turn.runtimePolicy.runtimeMode, "approval-required");
        assert.equal(upkeep.turn.runtimePolicy.unattended, true);

        const { first, latest } = yield* raiseApproval(upkeep, "request:shell");
        // Stored answered the first time it is stored: never pending, so no card shows.
        assert.equal(first.status, "resolved");
        assert.equal(first.decision, "decline");
        assert.equal(latest?.status, "resolved");
        assert.deepStrictEqual(responses, [
          {
            requestId: RuntimeRequestId.make("request:shell"),
            decision: "decline",
            feedback: UNATTENDED_APPROVAL_DECLINED,
          },
        ]);
        yield* endTurn(upkeep);

        // The next turn is the chat's own again, with its own mode and its approvals shown.
        yield* send(threadId, "user", { createdBy: "user" });
        const next = turns[1]!;
        assert.equal(next.turn.runtimePolicy.runtimeMode, runtimeMode);
        assert.isUndefined(next.turn.runtimePolicy.unattended);
        const shown = yield* raiseApproval(next, "request:user");
        assert.equal(shown.first.status, "pending");
        assert.equal(responses.length, 1);
      }),
    ),
);

it.live("an unattended turn of a chat in Plan mode runs in the default mode", () =>
  withOrchestrator({ runtimeMode: "full-access", interactionMode: "plan" }, ({ turns, threadId }) =>
    Effect.gen(function* () {
      yield* send(threadId, "upkeep", { unattended: true, createdBy: "system" });
      const upkeep = turns[0]!;
      assert.equal(upkeep.turn.runtimePolicy.runtimeMode, "approval-required");
      assert.equal(upkeep.turn.runtimePolicy.interactionMode, "default");
      assert.equal(upkeep.turn.runtimePolicy.unattended, true);
    }),
  ),
);

it.live("paged history does not synthesize obsolete memoryUpkeep flags on unattended runs", () =>
  withOrchestrator("full-access", ({ turns, threadId }) =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      yield* send(threadId, "upkeep", { unattended: true, createdBy: "system" });
      yield* endTurn(turns[0]!);
      yield* send(threadId, "other-system-input", { createdBy: "system" });
      yield* endTurn(turns[1]!);
      yield* send(threadId, "next", { createdBy: "user" });
      const snapshot = yield* orchestrator.getThreadProjection(threadId);
      const last = snapshot.visibleTurnItems.find(
        ({ item }) => item.type === "user_message" && item.messageId === "message:next",
      )!;
      const cursor = encodeThreadHistoryCursor({
        snapshotSequence: 0,
        position: last.position,
        sourceThreadId: threadId,
        sourceItemId: last.sourceItemId,
      });
      const page = yield* orchestrator.getThreadHistoryPage(threadId, cursor, undefined, true);
      assert.deepEqual(
        page.items.flatMap(({ item, memoryUpkeep }) =>
          item.type === "user_message" ? [[item.messageId, memoryUpkeep]] : [],
        ),
        [
          [MessageId.make("message:upkeep"), undefined],
          [MessageId.make("message:other-system-input"), undefined],
        ],
      );
    }),
  ),
);

it.live("words sent to a chat during its upkeep wait for a turn of their own", () =>
  withOrchestrator("full-access", ({ turns, threadId }) =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      yield* send(threadId, "upkeep", { unattended: true, createdBy: "system" });
      // Asked to steer, the message is queued: upkeep's process may use only the memory tools.
      yield* orchestrator.dispatch({
        type: "message.dispatch",
        commandId: CommandId.make("steer"),
        threadId,
        messageId: MessageId.make("message:steer"),
        text: "check whether the worktree is clean",
        attachments: [],
        dispatchMode: { type: "start_immediately" },
        deliveryIntent: "steer",
        createdBy: "user",
        creationSource: "web",
      });
      yield* (yield* EffectWorker.OrchestrationEffectWorkerV2).drain();
      const { runs } = yield* orchestrator.getThreadProjection(threadId);
      const queued = runs.find((run) => run.userMessageId === "message:steer");
      assert.equal(queued?.status, "queued");
      assert.isUndefined(queued?.unattended);
      assert.lengthOf(turns, 1);

      // Once upkeep ends, the words start the chat's own turn, in its own mode.
      const next = yield* turnRunning();
      yield* endTurn(turns[0]!);
      // The harness has no background effect worker to pick up the promoted message.
      yield* orchestrator.resumeQueuedRuns;
      yield* (yield* EffectWorker.OrchestrationEffectWorkerV2).drain();
      yield* Fiber.join(next);
      assert.equal(turns[1]?.turn.runtimePolicy.runtimeMode, "full-access");
      assert.isUndefined(turns[1]?.turn.runtimePolicy.unattended);
    }),
  ),
);

it.live("a queued message is never steered into upkeep", () =>
  withOrchestrator("full-access", ({ turns, threadId }) =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      yield* send(threadId, "upkeep", { unattended: true, createdBy: "system" });
      yield* orchestrator.dispatch({
        type: "message.dispatch",
        commandId: CommandId.make("queued"),
        threadId,
        messageId: MessageId.make("message:queued"),
        text: "check whether the worktree is clean",
        attachments: [],
        dispatchMode: { type: "queue_after_active" },
        createdBy: "user",
        creationSource: "web",
      });
      const { runs } = yield* orchestrator.getThreadProjection(threadId);
      const upkeep = runs.find((run) => run.unattended === true)!;
      const queued = runs.find((run) => run.userMessageId === "message:queued")!;
      // The queue's Steer, by hand or for held spoken words, is refused: it runs next instead.
      const steered = yield* orchestrator
        .dispatch({
          type: "queued-message.promote-to-steer",
          commandId: CommandId.make("promote"),
          threadId,
          queuedRunId: queued.id,
          targetRunId: upkeep.id,
        })
        .pipe(Effect.flip);
      assert.include(String(steered.cause), "Memory upkeep");
      const after = (yield* orchestrator.getThreadProjection(threadId)).runs;
      assert.equal(after.find((run) => run.id === queued.id)?.status, "queued");
      assert.lengthOf(turns, 1);
    }),
  ),
);

it.live("a goal sent during upkeep waits for it instead of stopping it", () =>
  withOrchestrator("full-access", ({ turns, threadId }) =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      yield* send(threadId, "upkeep", { unattended: true, createdBy: "system" });
      yield* orchestrator.dispatch({
        type: "message.dispatch",
        commandId: CommandId.make("goal"),
        threadId,
        messageId: MessageId.make("message:goal"),
        text: "/goal ship the release notes",
        attachments: [],
        dispatchMode: { type: "start_immediately" },
        deliveryIntent: "auto",
        createdBy: "user",
        creationSource: "web",
      });
      yield* (yield* EffectWorker.OrchestrationEffectWorkerV2).drain();
      const { runs } = yield* orchestrator.getThreadProjection(threadId);
      const upkeep = runs.find((run) => run.unattended === true)!;
      assert.equal(upkeep.status, "running");
      assert.equal(runs.find((run) => run.userMessageId === "message:goal")?.status, "queued");
      assert.lengthOf(turns, 1);
    }),
  ),
);

it.live("a queued upkeep run is never sent into another turn", () =>
  withOrchestrator("full-access", ({ turns, threadId }) =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      yield* send(threadId, "first", { createdBy: "user" });
      yield* orchestrator.dispatch({
        type: "message.dispatch",
        commandId: CommandId.make("upkeep"),
        threadId,
        messageId: MessageId.make("message:upkeep"),
        text: "upkeep",
        attachments: [],
        dispatchMode: { type: "queue_after_active" },
        unattended: true,
        createdBy: "system",
        creationSource: "server",
      });
      const { runs } = yield* orchestrator.getThreadProjection(threadId);
      const active = runs.find((run) => run.userMessageId === "message:first")!;
      const upkeep = runs.find((run) => run.userMessageId === "message:upkeep")!;
      assert.isTrue(upkeep.unattended);
      // The queue's Send now would run the upkeep prompt in the chat's own turn and access.
      const sent = yield* orchestrator
        .dispatch({
          type: "queued-message.promote-to-steer",
          commandId: CommandId.make("promote-upkeep"),
          threadId,
          queuedRunId: upkeep.id,
          targetRunId: active.id,
        })
        .pipe(Effect.flip);
      assert.include(String(sent.cause), "Memory upkeep");
      const after = (yield* orchestrator.getThreadProjection(threadId)).runs;
      assert.equal(after.find((run) => run.id === upkeep.id)?.status, "queued");
      assert.lengthOf(turns, 1);
    }),
  ),
);

it.live("an interrupted upkeep run cannot be resumed by hand", () =>
  withOrchestrator("full-access", ({ turns, threadId }) =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      yield* send(threadId, "upkeep", { unattended: true, createdBy: "system" });
      const upkeep = (yield* orchestrator.getThreadProjection(threadId)).runs.find(
        (run) => run.unattended === true,
      )!;
      const { turn, events } = turns[0]!;
      const interrupted = yield* watch(
        (event) => event.type === "run.updated" && event.payload.status === "interrupted",
      );
      yield* Queue.offer(events, {
        type: "turn.terminal",
        driver,
        providerThreadId: turn.providerThread.id,
        providerTurnId: ProviderTurnId.make(`provider-turn:${turn.attemptId}`),
        runOrdinal: turn.runOrdinal,
        status: "interrupted",
        failure: null,
        threadDisposition: "reusable",
      });
      yield* Fiber.join(interrupted);
      // The composer's Resume would continue it under the chat's own access.
      const resumed = yield* orchestrator
        .dispatch({
          type: "message.dispatch",
          commandId: CommandId.make("resume"),
          threadId,
          messageId: MessageId.make("message:resume"),
          text: "",
          attachments: [],
          dispatchMode: { type: "start_immediately" },
          manualContinuationOfRunId: upkeep.id,
          createdBy: "user",
          creationSource: "web",
        })
        .pipe(Effect.flip);
      assert.include(String(resumed.cause), "can no longer be resumed");
      assert.lengthOf(turns, 1);
    }),
  ),
);

it.live("a client cannot start an unattended turn", () =>
  withOrchestrator("full-access", ({ turns, responses, threadId }) =>
    Effect.gen(function* () {
      // Sent as a user's message, the flag is ignored even past the client path's stripping.
      yield* send(threadId, "forged", { unattended: true, createdBy: "user" });
      assert.equal(turns[0]!.turn.runtimePolicy.runtimeMode, "full-access");
      const { first } = yield* raiseApproval(turns[0]!, "request:forged");
      assert.equal(first.status, "pending");
      assert.equal(responses.length, 0);
      const stamped = ThreadManagementService.withCreationProvenance(
        {
          type: "message.dispatch",
          commandId: CommandId.make("client"),
          threadId,
          messageId: MessageId.make("message:client"),
          text: "hi",
          attachments: [],
          dispatchMode: { type: "start_immediately" },
          unattended: true,
          createdBy: "system",
          creationSource: "web",
        },
        { createdBy: "user", creationSource: "web" },
      );
      assert.isFalse("unattended" in stamped);
    }),
  ),
);

it.live("an unattended message edited while queued becomes an attended turn", () =>
  withOrchestrator("full-access", ({ threadId }) =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      yield* send(threadId, "busy", { createdBy: "user" });
      yield* orchestrator.dispatch({
        type: "message.dispatch",
        commandId: CommandId.make("queued-upkeep"),
        threadId,
        messageId: MessageId.make("message:queued-upkeep"),
        text: "upkeep",
        attachments: [],
        dispatchMode: { type: "queue_after_active" },
        unattended: true,
        createdBy: "system",
        creationSource: "server",
      });
      const queued = () =>
        orchestrator
          .getThreadProjection(threadId)
          .pipe(Effect.map(({ runs }) => runs.find((run) => run.status === "queued")!));
      assert.isTrue((yield* queued()).unattended);
      yield* orchestrator.dispatch({
        type: "queued-run.edit",
        commandId: CommandId.make("edit"),
        threadId,
        runId: (yield* queued()).id,
        text: "Now do my work instead",
      });
      assert.isUndefined((yield* queued()).unattended);
    }),
  ),
);

it.live("runs the provider's own turn before a guest who can't see it", () =>
  withOrchestrator("full-access", ({ turns, threadId, wake, steers }) =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
      const say = (id: string, from: "guest" | "wake" | "owner") =>
        orchestrator.dispatch({
          type: "message.dispatch",
          commandId: CommandId.make(id),
          threadId,
          messageId: MessageId.make(`message:${id}`),
          text: id,
          attachments: [],
          dispatchMode: { type: "queue_after_active" },
          ...(from === "wake"
            ? {
                createdBy: "agent" as const,
                creationSource: "provider" as const,
                notification: {
                  source: { kind: "background_task" as const },
                  outcome: "completed" as const,
                  summary: id,
                },
              }
            : { createdBy: "user" as const, creationSource: "web" as const }),
        });
      // Only a link's own send can name a guest, so the stored message is given one here.
      const askAsGuest = Effect.fn(function* (id: string) {
        yield* say(id, "guest");
        const { messages } = yield* orchestrator.getThreadRecords(threadId, ["messages"]);
        const message = messages.find((candidate) => candidate.text === id)!;
        yield* (yield* EventSink.EventSinkV2).write({
          events: [
            {
              id: EventId.make(`event:guest:${id}`),
              type: "message.updated",
              threadId,
              occurredAt: message.createdAt,
              payload: {
                ...message,
                context: {
                  version: 1,
                  records: [],
                  guest: {
                    guestMessageId: GuestMessageId.make(id),
                    name: "Sam",
                    text: id,
                    hidesEarlier: true,
                  },
                },
              },
            },
          ],
        });
      });
      const statusOf = (id: string) =>
        orchestrator
          .getThreadRecords(threadId, ["runs"])
          .pipe(
            Effect.map(
              ({ runs }) => runs.find((run) => run.userMessageId === `message:${id}`)?.status,
            ),
          );
      const started = () => turns.map(({ turn }) => String(turn.message.messageId).slice(8));
      const startingTurn = <A, E, R>(act: Effect.Effect<A, E, R>) =>
        Effect.gen(function* () {
          const starting = yield* watch(
            (event) => event.type === "run.updated" && event.payload.status === "starting",
          );
          const running = yield* turnRunning();
          yield* act;
          yield* Fiber.join(starting);
          yield* worker.drain();
          yield* Fiber.join(running);
        });

      // The guest asked first, but the wake is the turn the provider is in.
      yield* send(threadId, "earlier", { createdBy: "user" });
      yield* askAsGuest("guest");
      yield* say("wake", "wake");
      wake.open = "shown";
      yield* startingTurn(endTurn(turns[0]!));
      assert.deepEqual(started(), ["earlier", "wake"]);
      assert.equal(yield* statusOf("guest"), "queued");
      wake.open = undefined;
      yield* startingTurn(endTurn(turns[1]!));
      assert.deepEqual(started(), ["earlier", "wake", "guest"]);
      yield* endTurn(turns[2]!);

      // Refused as it starts, it goes back to the queue and on by itself, with nothing failed.
      wake.open = "shown";
      const returned = yield* watch(
        (event) => event.type === "run.updated" && event.payload.status === "queued",
      );
      yield* askAsGuest("again");
      yield* worker.drain();
      yield* Fiber.join(returned);
      assert.lengthOf(turns, 3);
      yield* startingTurn(Effect.sync(() => void (wake.open = undefined)));
      assert.deepEqual(started().slice(3), ["again"]);
      yield* endTurn(turns[3]!);
      const { turnItems } = yield* orchestrator.getThreadRecords(threadId, ["turnItems"]);
      assert.isFalse(turnItems.some((item) => item.type === "error"));
      assert.equal(yield* statusOf("again"), "completed");

      // Held behind a restart's continuation, it goes on when that continuation is skipped.
      yield* say("owner", "owner");
      yield* worker.drain();
      yield* askAsGuest("held");
      const { runs } = yield* orchestrator.getThreadRecords(threadId, ["runs"]);
      const sourceRun = runs.find((run) => run.userMessageId === "message:owner")!;
      const heldRun = runs.find((run) => run.userMessageId === "message:held")!;
      yield* (yield* EventSink.EventSinkV2).write({
        events: [
          { ...sourceRun, status: "interrupted" as const, completedAt: sourceRun.requestedAt },
          { ...heldRun, queueHeld: true },
        ].map((payload) => ({
          id: EventId.make(`event:restart:${payload.id}`),
          type: "run.updated" as const,
          threadId,
          runId: payload.id,
          occurredAt: payload.requestedAt,
          payload,
        })),
      });
      yield* startingTurn(
        orchestrator.recoverDelegatedTask(threadId, { sourceRunId: sourceRun.id }),
      );
      assert.equal(started().at(-1), "held");
      yield* endTurn(turns.at(-1)!);

      // The run it waited for is gone: it still goes on, after the turn it can't see.
      yield* say("unseen", "owner");
      yield* worker.drain();
      yield* askAsGuest("orphan");
      const orphan = (yield* orchestrator.getThreadRecords(threadId, ["runs"])).runs.find(
        (run) => run.userMessageId === "message:orphan",
      )!;
      yield* (yield* EventSink.EventSinkV2).write({
        events: [
          {
            id: EventId.make("event:restart:orphan"),
            type: "run.updated",
            threadId,
            runId: orphan.id,
            occurredAt: orphan.requestedAt,
            payload: { ...orphan, queueHeld: true },
          },
        ],
      });
      yield* orchestrator.recoverDelegatedTask(threadId, { sourceRunId: RunId.make("run:gone") });
      yield* worker.drain();
      assert.equal(started().at(-1), "unseen");
      assert.equal(yield* statusOf("orphan"), "queued");
      yield* startingTurn(endTurn(turns.at(-1)!));
      assert.equal(started().at(-1), "orphan");
      assert.deepEqual(steers, []);
      yield* endTurn(turns.at(-1)!);
      assert.isTrue(
        turns.every(({ turn }) =>
          turn.message.keepsWakesApart === undefined
            ? ["earlier", "wake", "owner", "unseen"].includes(turn.message.text)
            : turn.message.keepsWakesApart === "guest",
        ),
      );

      // While a guest who can't see earlier work reads along, the owner's words keep out of the
      // wake's way too, and join its run instead of waiting it out.
      const now = yield* DateTime.now;
      const eventSink = yield* EventSink.EventSinkV2;
      yield* setGuestLink(threadId, true);
      wake.open = "shown";
      const ownerReturned = yield* watch(
        (event) => event.type === "run.updated" && event.payload.status === "queued",
      );
      yield* say("mine", "owner");
      yield* worker.drain();
      yield* Fiber.join(ownerReturned);
      const steered = yield* watch(
        (event) => event.type === "message.updated" && event.payload.text === "mine",
      );
      const wakeRunning = yield* turnRunning();
      yield* say("wake-2", "wake");
      yield* worker.drain();
      yield* Fiber.join(wakeRunning);
      wake.open = undefined;
      yield* Fiber.join(steered);
      yield* worker.drain();
      assert.equal(started().at(-1), "wake-2");
      assert.deepEqual(steers, ["mine"]);
      yield* endTurn(turns.at(-1)!);

      // No run comes for this wake: only the guest waits for it.
      wake.open = "unshown";
      yield* say("behind", "owner");
      yield* worker.drain();
      yield* askAsGuest("waits");
      yield* say("next", "owner");
      yield* startingTurn(endTurn(turns.at(-1)!));
      assert.equal(started().at(-1), "next");
      assert.equal(yield* statusOf("waits"), "queued");
      wake.open = undefined;
      yield* startingTurn(endTurn(turns.at(-1)!));
      assert.equal(started().at(-1), "waits");
      yield* endTurn(turns.at(-1)!);

      // A resume carries no message, yet keeps clear of a wake all the same.
      yield* send(threadId, "cut", { createdBy: "user" });
      const cut = turns.at(-1)!;
      const cutOff = yield* watch(
        (event) => event.type === "run.updated" && event.payload.status === "interrupted",
      );
      yield* Queue.offer(cut.events, {
        type: "turn.terminal",
        driver,
        providerThreadId: cut.turn.providerThread.id,
        providerTurnId: ProviderTurnId.make(`provider-turn:${cut.turn.attemptId}`),
        runOrdinal: cut.turn.runOrdinal,
        status: "interrupted",
        failure: null,
        threadDisposition: "reusable",
      });
      yield* Fiber.join(cutOff);
      const resuming = yield* turnRunning();
      yield* orchestrator.dispatch({
        type: "message.dispatch",
        commandId: CommandId.make("resume"),
        threadId,
        messageId: MessageId.make("message:resume"),
        text: "",
        attachments: [],
        dispatchMode: { type: "start_immediately" },
        manualContinuationOfRunId: cut.turn.runId,
        createdBy: "user",
        creationSource: "web",
      });
      yield* worker.drain();
      yield* Fiber.join(resuming);
      assert.isTrue(turns.at(-1)!.turn.resume);
      assert.equal(turns.at(-1)!.turn.message.keepsWakesApart, "chat");
      yield* endTurn(turns.at(-1)!);

      // A Stop asked for as the provider refuses still ends the run.
      const ids = yield* IdAllocator.IdAllocatorV2.pipe(
        Effect.provide(IdAllocator.layer.pipe(Layer.provide(NodeCrypto.layer))),
      );
      wake.open = "shown";
      wake.onRefuse = (turn) =>
        eventSink
          .write({
            events: [
              {
                id: EventId.make("event:stop"),
                type: "turn-item.updated",
                threadId,
                runId: turn.runId,
                occurredAt: now,
                payload: {
                  id: ids.derive.runSignalTurnItem({
                    runId: turn.runId,
                    signal: "interrupt-request",
                  }),
                  threadId,
                  runId: turn.runId,
                  nodeId: turn.rootNodeId,
                  providerThreadId: turn.providerThread.id,
                  providerTurnId: null,
                  nativeItemRef: null,
                  parentItemId: null,
                  ordinal: 1_000,
                  status: "completed",
                  title: "Stop",
                  startedAt: now,
                  completedAt: now,
                  updatedAt: now,
                  type: "run_interrupt_request",
                  message: "Stop",
                },
              },
            ],
          })
          .pipe(Effect.orDie, Effect.asVoid);
      const stopped = yield* watch(
        (event) => event.type === "run.updated" && event.payload.status === "interrupted",
      );
      yield* say("stopped", "owner");
      yield* worker.drain();
      yield* Fiber.join(stopped);
      assert.equal(yield* statusOf("stopped"), "interrupted");
    }),
  ),
);

it.live("a refused message starts by itself though the guest's link has ended", () =>
  withOrchestrator("full-access", ({ turns, threadId, wake }) =>
    Effect.gen(function* () {
      yield* setGuestLink(threadId, true);
      const services = yield* Effect.context<Orchestrator.OrchestratorV2 | EventSink.EventSinkV2>();
      wake.open = "shown";
      wake.onRefuse = () =>
        setGuestLink(threadId, false).pipe(Effect.provide(services), Effect.orDie);
      const starting = yield* watch(
        (event) => event.type === "run.updated" && event.payload.status === "starting",
      );
      const running = yield* turnRunning();
      const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
      yield* (yield* Orchestrator.OrchestratorV2).dispatch({
        type: "message.dispatch",
        commandId: CommandId.make("mine"),
        threadId,
        messageId: MessageId.make("message:mine"),
        text: "mine",
        attachments: [],
        dispatchMode: { type: "start_immediately" },
        createdBy: "user",
        creationSource: "web",
      });
      yield* worker.drain();
      yield* Fiber.join(starting);
      yield* worker.drain();
      yield* Fiber.join(running);
      assert.lengthOf(turns, 1);
      assert.isUndefined(turns[0]!.turn.message.keepsWakesApart);
    }),
  ),
);
