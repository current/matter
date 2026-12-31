import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { expect, it } from "@effect/vitest";
import {
  CommandId,
  EventId,
  MessageId,
  NodeId,
  ProviderThreadId,
  RunAttemptId,
  RunId,
  TurnItemId,
} from "@t3tools/contracts/baseSchemas";
import { matterRoomThreadId } from "@t3tools/contracts/matterBotRooms";
import { matterBotMainThreadId } from "@t3tools/contracts/matterNativeBots";
import type {
  OrchestrationV2ConversationMessage,
  OrchestrationV2Run,
} from "@t3tools/contracts/orchestrationV2";
import * as IdAllocator from "@t3tools/provider-core/server/IdAllocator";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import { idleThreadProjection, liveThreadShell } from "../../mcp/McpToolAccess.testkit.ts";
import * as EventSink from "../../orchestration-v2/EventSink.ts";
import * as EventStore from "../../orchestration-v2/EventStore.ts";
import * as ProjectionStore from "../../orchestration-v2/ProjectionStore.ts";
import * as Sqlite from "../../persistence/Sqlite.ts";
import * as Artifacts from "./artifacts/MatterBotArtifacts.ts";
import { captureRoomFileTurn, verifyRoomFileTurn } from "./matterRoomFileTurn.ts";

const layer = EventSink.layer.pipe(
  Layer.provideMerge([ProjectionStore.layer, EventStore.layer, IdAllocator.layer, Artifacts.layer]),
  Layer.provideMerge([Sqlite.layerMemory, NodeCrypto.layerDigest, NodeCrypto.layerSecureRandom]),
);

const setup = Effect.fn("setup")(function* (
  status: "running" | "waiting" = "running",
  roomId?: string,
) {
  const sink = yield* EventSink.EventSinkV2;
  const store = yield* ProjectionStore.ProjectionStoreV2;
  const artifacts = yield* Artifacts.MatterBotArtifacts;
  const sql = yield* SqlClient.SqlClient;
  const ids = yield* IdAllocator.IdAllocatorV2;
  const now = yield* DateTime.now;
  const botId = "00000000-0000-4000-8000-000000000001";
  const mainId = matterBotMainThreadId(botId);
  const threadId = roomId ? matterRoomThreadId(roomId, botId) : mainId;
  const shell = liveThreadShell(threadId);
  const providerThreadId = ProviderThreadId.make("provider:room");
  const { thread } = idleThreadProjection({
    ...shell,
    lineage: { ...shell.lineage, rootThreadId: mainId },
    activeProviderThreadId: providerThreadId,
  });
  const { providerInstanceId, modelSelection } = thread;
  const runId = RunId.make("run:room");
  const nodeId = NodeId.make("node:room");
  const activeAttemptId = RunAttemptId.make("attempt:room");
  const userMessageId = MessageId.make("matter-room:delivery");
  let sequence = 0;
  const event = () => ({
    threadId,
    runId,
    occurredAt: now,
    id: EventId.make("event-" + ++sequence),
  });
  const run: OrchestrationV2Run = {
    id: runId,
    threadId,
    ordinal: 1,
    providerInstanceId,
    modelSelection,
    providerThreadId,
    userMessageId,
    rootNodeId: nodeId,
    activeAttemptId,
    status,
    requestedAt: now,
    startedAt: now,
    completedAt: null,
    checkpointId: null,
    contextHandoffId: null,
  };
  const message: OrchestrationV2ConversationMessage = {
    id: userMessageId,
    threadId,
    runId,
    nodeId,
    role: "user",
    createdBy: "system",
    creationSource: "server",
    text: "Share the report",
    streaming: false,
    createdAt: now,
    updatedAt: now,
    attachments: [
      { type: "file", id: "source", name: "in.txt", mimeType: "text/plain", sizeBytes: 12 },
    ],
  };
  const item = {
    id: ids.derive.userTurnItem({ messageId: userMessageId }),
    threadId,
    runId,
    nodeId,
    providerThreadId,
    providerTurnId: null,
    nativeItemRef: null,
    parentItemId: null,
    ordinal: 1,
    status: "completed",
    title: null,
    startedAt: now,
    completedAt: now,
    updatedAt: now,
    type: "user_message",
    messageId: userMessageId,
    inputIntent: "queued_turn",
    text: message.text,
    attachments: message.attachments,
    createdBy: "system",
    creationSource: "server",
  } as const;
  if (roomId)
    yield* store.apply({
      ...event(),
      threadId: mainId,
      type: "thread.created",
      payload: idleThreadProjection(liveThreadShell(mainId)).thread,
    });
  yield* sink.write({
    commandId: CommandId.make(userMessageId),
    events: [
      { ...event(), type: "thread.created", payload: thread },
      { ...event(), type: "run.created", payload: run },
      {
        ...event(),
        type: "run-attempt.created",
        payload: {
          id: activeAttemptId,
          runId,
          attemptOrdinal: 1,
          rootNodeId: nodeId,
          providerInstanceId,
          providerThreadId,
          providerTurnId: null,
          reason: "initial",
          status: "running",
          startedAt: now,
          completedAt: null,
        },
      },
      { ...event(), type: "message.updated", payload: message },
    ],
  });
  yield* store.apply({ ...event(), type: "turn-item.updated", payload: item });
  const draft = { title: "Report", content: "Done" };
  const artifact = yield* artifacts.write(botId, { ...draft, kind: "doc" }, runId);
  const input = { botId, run, artifactId: artifact.id, version: artifact.version };
  const proof = yield* captureRoomFileTurn(input);
  const verify = sql
    .withTransaction(verifyRoomFileTurn(proof))
    .pipe(Effect.catchTags({ SqlError: Effect.die }));
  yield* verify;
  return { store, event, thread, input, message, item, proof, verify, artifacts, draft };
});

it.effect(
  "checks queued edits against the original command even when captured after the edit",
  () =>
    Effect.gen(function* () {
      const { store, event, input, message, item, verify } = yield* setup("waiting");
      const missing = { ...input.run, userMessageId: MessageId.make("matter-room:missing") };
      expect((yield* Effect.flip(captureRoomFileTurn({ ...input, run: missing }))).reason).toBe(
        "forbidden",
      );
      for (const edit of [
        { text: "Private draft" },
        { attachments: message.attachments.map((file) => ({ ...file, id: "private" })) },
      ]) {
        yield* store.apply({
          ...event(),
          type: "message.updated",
          payload: { ...message, ...edit },
        });
        yield* store.apply({
          ...event(),
          type: "turn-item.updated",
          payload: { ...item, ...edit },
        });
        const proof = yield* captureRoomFileTurn(input);
        expect((yield* Effect.flip(verifyRoomFileTurn(proof))).reason).toBe("forbidden");
      }
      yield* store.apply({ ...event(), type: "message.updated", payload: message });
      expect((yield* Effect.flip(verify)).reason).toBe("forbidden");
    }).pipe(Effect.provide(layer)),
);

it.effect("requires a turn-start or queued input even when the message ID still matches", () =>
  Effect.gen(function* () {
    const { store, event, item, verify } = yield* setup();
    for (const patch of [{ runId: null }, { inputIntent: "promoted_queued_to_steer" }] as const) {
      yield* store.apply({ ...event(), type: "turn-item.updated", payload: { ...item, ...patch } });
      expect((yield* Effect.flip(verify)).reason).toBe("forbidden");
    }
    yield* store.apply({
      ...event(),
      type: "turn-item.updated",
      payload: { ...item, inputIntent: "turn_start" },
    });
    yield* verify;
  }).pipe(Effect.provide(layer)),
);

it.effect("refuses mixed input even when an unread steer moved out of the message projection", () =>
  Effect.gen(function* () {
    const { store, event, item, message, verify } = yield* setup();
    const id = MessageId.make("private");
    yield* store.apply({ ...event(), type: "message.updated", payload: { ...message, id } });
    expect((yield* Effect.flip(verify)).reason).toBe("forbidden");
    yield* store.apply({
      ...event(),
      type: "message.updated",
      payload: { ...message, id, runId: null },
    });
    yield* store.apply({
      ...event(),
      type: "turn-item.updated",
      payload: {
        ...item,
        id: TurnItemId.make("steer"),
        messageId: id,
        inputIntent: "steer",
      },
    });
    expect((yield* Effect.flip(verify)).reason).toBe("forbidden");
  }).pipe(Effect.provide(layer)),
);

it.effect("accepts a dedicated discussion turn only while its bot still has the same Main", () =>
  Effect.gen(function* () {
    const { store, event, verify, input } = yield* setup(
      "running",
      "96e8b670-f21f-40b0-b9af-b3bd7526aa90",
    );
    const mainId = matterBotMainThreadId(input.botId);
    const main = idleThreadProjection(liveThreadShell(mainId)).thread;
    yield* store.apply({
      ...event(),
      threadId: mainId,
      type: "thread.archived",
      payload: { ...main, archivedAt: main.updatedAt },
    });
    expect((yield* Effect.flip(verify)).reason).toBe("forbidden");
  }).pipe(Effect.provide(layer)),
);

it.effect("rechecks the current Main, attempt, and interrupt after capture", () =>
  Effect.gen(function* () {
    const { store, event, thread, input, item, verify } = yield* setup();
    const { run } = input;
    const ids = yield* IdAllocator.IdAllocatorV2;
    yield* store.apply({
      ...event(),
      type: "thread.archived",
      payload: { ...thread, archivedAt: thread.updatedAt },
    });
    expect((yield* Effect.flip(verify)).reason).toBe("forbidden");
    yield* store.apply({ ...event(), type: "thread.unarchived", payload: thread });
    yield* store.apply({
      ...event(),
      type: "run.updated",
      payload: { ...run, activeAttemptId: RunAttemptId.make("retry") },
    });
    expect((yield* Effect.flip(verify)).reason).toBe("forbidden");
    yield* store.apply({ ...event(), type: "run.updated", payload: run });
    yield* verify;
    yield* store.apply({
      ...event(),
      type: "turn-item.updated",
      payload: {
        ...item,
        id: ids.derive.runSignalTurnItem({ runId: run.id, signal: "interrupt-request" }),
        type: "run_interrupt_request",
        message: "Stop",
      },
    });
    expect((yield* Effect.flip(verify)).reason).toBe("forbidden");
  }).pipe(Effect.provide(layer)),
);

it.effect("requires both the exact artifact turn and the latest saved revision", () =>
  Effect.gen(function* () {
    const { artifacts, draft, input, verify, proof } = yield* setup();
    const { botId, artifactId, version, run } = input;
    const other = yield* artifacts.write("other", { ...draft, kind: "doc" }, run.id);
    expect(
      (yield* Effect.flip(verifyRoomFileTurn({ ...proof, artifactId: other.id }))).reason,
    ).toBe("forbidden");
    const next = yield* artifacts.write(
      botId,
      { ...draft, artifactId, expectedVersion: version },
      "other-run",
    );
    expect((yield* Effect.flip(verify)).reason).toBe("forbidden");
    expect(
      (yield* Effect.flip(verifyRoomFileTurn({ ...proof, version: next.version }))).reason,
    ).toBe("forbidden");
  }).pipe(Effect.provide(layer)),
);
