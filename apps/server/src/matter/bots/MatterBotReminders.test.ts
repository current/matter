import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { expect, it } from "@effect/vitest";
import {
  EnvironmentId,
  MessageId,
  ProjectId,
  ProviderThreadId,
  RunId,
} from "@t3tools/contracts/baseSchemas";
import {
  matterBotMainThreadId,
  type MatterBot,
  type MatterBotReminderRequest,
} from "@t3tools/contracts/matterNativeBots";
import * as IdAllocator from "@t3tools/provider-core/server/IdAllocator";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";
import { idleThreadProjection, liveThreadShell } from "../../mcp/McpToolAccess.testkit.ts";
import * as EventSink from "../../orchestration-v2/EventSink.ts";
import * as EventStore from "../../orchestration-v2/EventStore.ts";
import * as Projection from "../../orchestration-v2/ProjectionStore.ts";
import * as Threads from "../../orchestration-v2/ThreadManagementService.ts";
import * as Positions from "../../orchestration-v2/TurnItemPositionStore.ts";
import * as Sqlite from "../../persistence/Sqlite.ts";
import * as Database from "./MatterBotDatabase.ts";
import { makeReminders } from "./MatterBotReminders.ts";

const layer = EventSink.layer.pipe(
  Layer.provideMerge([
    Database.layer,
    Projection.layer,
    EventStore.layer,
    Positions.layer,
    IdAllocator.layer,
  ]),
  Layer.provideMerge([Sqlite.layerMemory, NodeCrypto.layerDigest, NodeCrypto.layerSecureRandom]),
);
const environmentId = EnvironmentId.make("home");
const botId = "f548ad1a-13ff-4400-8fda-30c1a6ca63c3";
const id = "1c2809ad-1e3d-4720-b531-65a3f114e4ad";
const threadId = matterBotMainThreadId(botId);
const shell = liveThreadShell(threadId, { activeRunId: null });
const { projectId, providerInstanceId, modelSelection } = shell;
const setup = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const sink = yield* EventSink.EventSinkV2;
  const projections = yield* Projection.ProjectionStoreV2;
  const ids = yield* IdAllocator.IdAllocatorV2;
  const events = yield* EventStore.EventStoreV2;
  const occurredAt = yield* DateTime.now;
  const bot: MatterBot = {
    id: botId,
    mainThreadId: threadId,
    projectId,
    providerInstanceId,
    model: modelSelection.model,
    options: [],
    enabled: true,
    archivedAt: null,
    createdAt: DateTime.formatIso(occurredAt),
    createdBy: "user",
    usageCap: 1,
    grants: { messageBots: false, createBots: false, browser: false, delegate: false },
    avatar: { kind: "mascot", shape: 0, color: "cyan" },
    rolePrompt: "",
    name: "Teal",
    handle: "teal",
  };
  let current = bot;
  const patch = (change: Partial<MatterBot>) => {
    current = { ...bot, ...change };
  };
  yield* sink.write({
    events: [
      {
        id: yield* ids.allocate.event({ threadId }),
        threadId,
        occurredAt,
        type: "thread.created",
        payload: idleThreadProjection(shell).thread,
      },
    ],
  });
  const boot = makeReminders(() => Effect.sync(() => current)).pipe(
    Effect.provide(
      Layer.mock(Threads.ThreadManagementService)({
        getThreadShell: (tid) => projections.getThreadShell(tid).pipe(Effect.orDie),
      }),
    ),
  );
  const service = yield* boot;
  const request = (input?: MatterBotReminderRequest) =>
    service.request(environmentId, botId, input);
  const dueAt = DateTime.formatIso(DateTime.add(occurredAt, { seconds: 10 }));
  const save = {
    action: "save",
    id,
    environmentId,
    expectedRevision: 0,
    text: "/stop\n{{name}} @everyone",
    dueAt,
  } as const;
  const snapshot = projections
    .getThreadSnapshotWindow(threadId, {
      rowLimit: 30,
      deferWork: true,
      pruneOffWindowMessages: true,
    })
    .pipe(Effect.map(({ projection }) => projection));
  return { sql, sink, ids, events, occurredAt, request, save, patch, boot, service, snapshot };
});

it.effect(
  "catches up once in an empty Main without a model, even at the cap and across concurrent recovery",
  () =>
    Effect.gen(function* () {
      const { sql, events, save, request, boot, service, snapshot } = yield* setup;
      yield* sql`INSERT INTO matter_bot_turns VALUES ('other',${botId},${save.dueAt.slice(0, 10)})`;
      const reply = yield* request(save);
      expect(yield* request(save)).toEqual(reply);
      const cursor = yield* events.latestSequence();
      yield* service.runDue();
      expect(yield* events.latestSequence()).toBe(cursor);
      yield* TestClock.adjust("1 day");
      const restarted = yield* boot;
      yield* Effect.all([service.runDue(), restarted.runDue()], { concurrency: 2 });
      yield* (yield* boot).runDue();
      expect(yield* events.latestSequence()).toBe(cursor + 1);
      const projection = yield* snapshot;
      expect(projection.runs).toEqual([]);
      expect(projection.messages).toEqual([]);
      expect(projection.turnItems).toMatchObject([
        { type: "system_notice", message: save.text, reminderDueAt: save.dueAt, runId: null },
      ]);
      expect((yield* request()).pending).toEqual([]);
      expect(yield* sql`SELECT text FROM matter_bot_reminders`).toEqual([{ text: null }]);
      expect(yield* sql`SELECT run_id FROM matter_bot_turns`).toEqual([{ run_id: "other" }]);
      expect(yield* sql`SELECT * FROM scheduled_tasks`).toEqual([]);
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "keeps the exact revision and its position atomic when posting fails on a waiting turn",
  () =>
    Effect.gen(function* () {
      const { sql, sink, events, ids, occurredAt, save, request, service, snapshot } = yield* setup;
      const runId = RunId.make("run:waiting");
      yield* sink.write({
        events: [
          {
            id: yield* ids.allocate.event({ threadId }),
            threadId,
            occurredAt,
            runId,
            type: "run.created",
            payload: {
              id: runId,
              threadId,
              ordinal: 4,
              providerInstanceId,
              modelSelection,
              providerThreadId: ProviderThreadId.make("p"),
              userMessageId: MessageId.make("q"),
              rootNodeId: null,
              activeAttemptId: null,
              status: "waiting",
              requestedAt: occurredAt,
              startedAt: occurredAt,
              completedAt: null,
              checkpointId: null,
              contextHandoffId: null,
            },
          },
        ],
      });
      const changed = { ...save, text: "Revised", expectedRevision: 1 };
      yield* request(save);
      yield* request(changed);
      yield* request(changed);
      yield* TestClock.adjust("12 seconds");
      const cursor = yield* events.latestSequence();
      yield* sql`CREATE TEMP TRIGGER block_notice BEFORE INSERT ON orchestration_v2_projection_turn_items
   BEGIN SELECT RAISE(ABORT,'no write'); END`;
      yield* service.runDue();
      expect(yield* events.latestSequence()).toBe(cursor);
      expect(yield* sql`SELECT * FROM orchestration_v2_turn_item_positions`).toEqual([]);
      expect((yield* request()).pending).toMatchObject([{ revision: 2, text: "Revised" }]);
      yield* sql`DROP TRIGGER block_notice`;
      yield* TestClock.adjust("31 seconds");
      yield* service.runDue();
      expect(yield* events.latestSequence()).toBe(cursor + 1);
      const projection = yield* snapshot;
      expect(projection.turnItems).toMatchObject([
        { ordinal: 4000001, runId: null, message: "Revised" },
      ]);
      expect(projection.runs).toMatchObject([{ id: runId, status: "waiting" }]);
    }).pipe(Effect.provide(layer)),
);

it.effect("refuses stale changes and never spends a paused or displaced bot's reminder", () =>
  Effect.gen(function* () {
    const { request, patch, save, service, snapshot } = yield* setup;
    const cancel = { action: "cancel", id, environmentId, expectedRevision: 1 } as const;
    expect(
      (yield* Effect.flip(request({ ...save, environmentId: EnvironmentId.make("elsewhere") })))
        .reason,
    ).toBe("conflict");
    expect(
      (yield* Effect.flip(request({ ...save, dueAt: "2026-02-30T12:30:00.000Z" }))).reason,
    ).toBe("invalid_request");
    yield* request(save);
    yield* request({ ...save, expectedRevision: 1, text: "Changed" });
    expect((yield* Effect.flip(request(cancel))).reason).toBe("conflict");
    expect((yield* Effect.flip(request(save))).reason).toBe("conflict");
    patch({ projectId: ProjectId.make("changed") });
    yield* TestClock.adjust("11 seconds");
    yield* service.runDue();
    patch({ enabled: false });
    yield* TestClock.adjust("31 seconds");
    yield* service.runDue();
    expect((yield* request()).pending).toMatchObject([{ text: "Changed" }]);
    yield* request({ ...cancel, expectedRevision: 2 });
    patch({});
    expect(
      (yield* Effect.flip(request({ ...save, dueAt: "2099-11-11T11:00:00.000Z" }))).reason,
    ).toBe("conflict");
    yield* TestClock.adjust("1 hour");
    yield* service.runDue();
    expect((yield* snapshot).turnItems).toEqual([]);
  }).pipe(Effect.provide(layer)),
);
