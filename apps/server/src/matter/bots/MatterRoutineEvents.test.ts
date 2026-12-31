import * as PlatformCrypto from "@effect/platform-node/NodeCrypto";
import { expect, it } from "@effect/vitest";
import { ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { MatterBot } from "@t3tools/contracts/matterNativeBots";
import {
  OrchestrationV2DomainEventJson,
  type OrchestrationV2StoredEvent,
} from "@t3tools/contracts/orchestrationV2";
import type { PullRequestChecksState } from "@t3tools/contracts/pullRequest";
import { ScheduledTaskUpsertInput } from "@t3tools/contracts/scheduledTask";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import { liveThreadShell } from "../../mcp/McpToolAccess.testkit.ts";
import * as EventSink from "../../orchestration-v2/EventSink.ts";
import * as Launch from "../../orchestration-v2/ThreadLaunchService.ts";
import * as Threads from "../../orchestration-v2/ThreadManagementService.ts";
import * as Sqlite from "../../persistence/Sqlite.ts";
import * as ManagedPolicy from "../../policy/ManagedPolicy.ts";
import * as Folders from "../../project/ManagedProjectFolders.ts";
import * as Tasks from "../../scheduledTasks/ScheduledTaskService.ts";
import * as Scheduler from "../../scheduling/Scheduler.ts";
import * as Secrets from "../../secrets/SecretRequests.ts";
import * as Bots from "./MatterBotService.ts";
import * as RoutineEvents from "./MatterRoutineEvents.ts";

const stamp = "2026-12-06T12:00:00.000Z";
const decodeEvent = Schema.decodeSync(OrchestrationV2DomainEventJson);
const update = (
  sequence: number,
  checksState: PullRequestChecksState,
): OrchestrationV2StoredEvent => ({
  sequence,
  commandId: null,
  event: decodeEvent({
    id: `event-${sequence}`,
    type: "thread.pull-request-link-updated",
    threadId: "source",
    occurredAt: stamp,
    payload: {
      host: "github.com",
      repository: "org/repo",
      number: 42,
      url: "https://github.com/org/repo/pull/42",
      source: "manual",
      linkedAt: stamp,
      stack: null,
      snapshot: {
        title: "Fix CI",
        state: "open",
        isDraft: false,
        headBranch: "ci",
        baseBranch: "main",
        updatedAt: stamp,
        syncedAt: stamp,
        checksState,
      },
    },
  }),
});

const projectFor = (id: ThreadId) =>
  ProjectId.make(
    id === Bots.mainThreadIdFor("away") || id === Bots.mainThreadIdFor("away-peer")
      ? "other"
      : "project",
  );
const crew = ["inbox", "watch", "peer", "away", "away-peer", "missing"].map((id) => {
  const mainThreadId = Bots.mainThreadIdFor(id);
  return {
    id,
    handle: id,
    name: id,
    mainThreadId,
    projectId: id === "inbox" ? null : projectFor(mainThreadId),
  } as MatterBot;
});
const bots = Layer.mock(Bots.MatterBotService)({
  ensureMainThread: (id) => Effect.succeed(Bots.mainThreadIdFor(id)),
  botForThread: (threadId) =>
    Effect.succeed(
      Bots.ownerOf(
        crew,
        threadId,
        threadId === "child" ? Bots.mainThreadIdFor("inbox") : undefined,
      ),
    ),
});
const threads = Layer.mock(Threads.ThreadManagementService)({
  getThreadShell: (id) =>
    Effect.succeed(
      id === Bots.mainThreadIdFor("missing")
        ? null
        : { ...liveThreadShell(id), projectId: projectFor(id) },
    ),
});
const services = Tasks.layer.pipe(
  Layer.provide(
    Layer.mergeAll(
      threads,
      bots,
      PlatformCrypto.layer,
      ManagedPolicy.layerTest(),
      Layer.mock(Scheduler.Scheduler)({ register: () => Effect.void }),
      Layer.mock(Secrets.SecretRequests)({}),
      Layer.mock(Folders.ManagedProjectFolders)({
        namedProjectsRoot: "/projects",
        isScratchProject: () => Effect.succeed(false),
      }),
      Layer.mock(Launch.ThreadLaunchService)({
        launch: () =>
          Effect.succeed({
            threadId: ThreadId.make("launched"),
            resumed: false,
          } as Launch.ThreadLaunchResult),
      }),
    ),
  ),
  Layer.provideMerge(Sqlite.layerMemory),
);

const decodeRoutine = Schema.decodeSync(ScheduledTaskUpsertInput);
const routine = (id: string) =>
  decodeRoutine({
    id,
    title: "Review",
    prompt: "Review this change.",
    enabled: true,
    schedule: { type: "webhook", signature: null },
    matterTrigger: {
      type: "event",
      events: ["pull_request.changed", "thread.needs_input"],
      projectId: "project",
    },
    projectId: "project",
    workspaceStrategy: { type: "root" },
    modelSelection: { instanceId: "replay", model: "replay" },
    runtimeMode: "full-access",
    interactionMode: "default",
  });

const follow = Effect.fn("test.follow")(function* (
  records: OrchestrationV2StoredEvent[],
  afterRead: Effect.Effect<void> = Effect.void,
) {
  const service = yield* Tasks.ScheduledTaskService;
  const done = yield* Deferred.make<void>();
  const attempts: Array<{ task: string; id: string | undefined; body: string; outcome: string }> =
    [];
  const deps = Layer.mergeAll(
    threads,
    bots,
    Layer.mock(EventSink.EventSinkV2)({
      latestSequence: () => Effect.succeed(0),
      stream: (input) =>
        Stream.fromIterable(records.filter((r) => r.sequence > (input?.afterSequence ?? 0))).pipe(
          Stream.concat(Stream.fromEffect(Deferred.succeed(done, undefined)).pipe(Stream.drain)),
        ),
    }),
    Layer.mock(Tasks.ScheduledTaskService)({
      triggerWebhook: (request) =>
        service.triggerWebhook(request).pipe(
          Effect.tap((result) =>
            Effect.sync(() => {
              attempts.push({
                task: request.hookId,
                id: request.relayDeliveryId,
                body: request.bodyText,
                outcome: "outcome" in result ? result.outcome : result._tag,
              });
            }),
          ),
        ),
    }),
  );
  yield* Deferred.await(done).pipe(
    Effect.andThen(TestClock.adjust(0)),
    Effect.andThen(afterRead),
    Effect.provide(RoutineEvents.layer.pipe(Layer.provide(deps))),
  );
  return attempts;
});

it.effect("delivers each PR transition once, including a return to an earlier state", () =>
  Effect.gen(function* () {
    const tasks = yield* Tasks.ScheduledTaskService;
    yield* tasks.upsert(routine("review"));
    const records = [
      update(1, "pending"),
      update(2, "failing"),
      update(3, "failing"),
      update(4, "passing"),
      update(5, "failing"),
    ];
    const attempts = yield* follow(records);
    expect(attempts.map((a) => a.outcome)).toEqual(["accepted", "accepted", "accepted"]);
    expect(attempts.map((a) => JSON.parse(a.body).pullRequest)).toMatchObject([
      { checks: "failing", previous: { checks: "pending" } },
      { checks: "passing", previous: { checks: "failing" } },
      { checks: "failing", previous: { checks: "passing" } },
    ]);
    expect(yield* follow(records)).toEqual([]);
  }).pipe(Effect.provide(services)),
);

const fillQueue = Effect.fn("test.fillQueue")(function* (task: string) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO scheduled_task_webhook_pending
    (delivery_id, task_id, coalesce_key, due_at, task_json, request_json, delivery_ids_json)
    SELECT ${task} || value, ${task}, value, 1, '{}', '{}', '[]'
    FROM json_each(${JSON.stringify(Array.from({ length: 20 }, (_, i) => i))})`;
});

const message = (
  sequence: number,
  senderThreadId: string,
  threadId: string,
): OrchestrationV2StoredEvent => ({
  sequence,
  commandId: null,
  event: decodeEvent({
    id: `event-${sequence}`,
    type: "message.updated",
    threadId,
    occurredAt: stamp,
    payload: {
      id: `msg-${sequence}`,
      threadId,
      senderThreadId,
      createdBy: "agent",
      creationSource: "mcp",
      role: "user",
      text: "Please review.",
      runId: "run",
      nodeId: null,
      attachments: [],
      streaming: false,
      createdAt: stamp,
      updatedAt: stamp,
    },
  }),
});

const subscription = (id: string, botId: string, scoped = true) => {
  const projectId = projectFor(Bots.mainThreadIdFor(botId));
  return decodeRoutine({
    ...routine(id),
    botId,
    projectId,
    matterTrigger: {
      type: "event",
      events: ["bot.message", "thread.needs_input"],
      projectId: scoped ? projectId : null,
    },
  });
};

it.effect("matches the receiving main chat's project and retries only its busy observer", () =>
  Effect.gen(function* () {
    const tasks = yield* Tasks.ScheduledTaskService;
    const sql = yield* SqlClient.SqlClient;
    yield* tasks.upsert(subscription("recipient", "inbox"));
    yield* tasks.upsert(subscription("observer", "watch"));
    yield* tasks.upsert(subscription("sender", "away", false));
    yield* tasks.upsert(subscription("other-project", "away-peer"));
    yield* fillQueue("observer");
    const records = [message(1, Bots.mainThreadIdFor("away"), Bots.mainThreadIdFor("inbox"))];
    const first = yield* follow(records);
    expect(first.map((a) => [a.task, a.outcome]).sort()).toEqual([
      ["observer", "queue_full"],
      ["recipient", "accepted"],
    ]);
    const busy = first.find((a) => a.task === "observer")!;
    expect(busy.id).toBe("matter-event:observer:message:msg-1");
    expect(JSON.parse(busy.body)).toMatchObject({
      event: "bot.message",
      occurredAt: stamp,
      bot: { id: "inbox" },
      from: { id: "away" },
      text: "Please review.",
    });
    yield* sql`DELETE FROM scheduled_task_webhook_pending WHERE task_id='observer'`;
    expect(yield* follow(records, TestClock.adjust("1 minute"))).toEqual([
      { ...busy, outcome: "accepted" },
    ]);
    expect(yield* follow(records, TestClock.adjust("1 minute"))).toEqual([]);
  }).pipe(Effect.provide(services)),
);

it.effect("keeps bot and project boundaries for same-project and unresolved messages", () =>
  Effect.gen(function* () {
    const tasks = yield* Tasks.ScheduledTaskService;
    yield* tasks.upsert(subscription("local", "watch"));
    yield* tasks.upsert(subscription("other", "away"));
    yield* tasks.upsert(subscription("any", "away", false));
    const sender = Bots.mainThreadIdFor("peer");
    const inbox = Bots.mainThreadIdFor("inbox");
    const attempts = yield* follow([
      message(1, sender, inbox),
      message(2, sender, Bots.mainThreadIdFor("missing")),
      message(3, "child", inbox),
      message(4, sender, "child"),
      message(5, "ordinary", inbox),
      message(6, sender, "ordinary"),
    ]);
    expect(attempts.map((a) => a.id).sort()).toEqual([
      "matter-event:any:message:msg-1",
      "matter-event:any:message:msg-2",
      "matter-event:local:message:msg-1",
    ]);
  }).pipe(Effect.provide(services)),
);

it.effect(
  "retries a full routine after restart without repeating its sibling or changing the event",
  () =>
    Effect.gen(function* () {
      const tasks = yield* Tasks.ScheduledTaskService;
      const sql = yield* SqlClient.SqlClient;
      yield* tasks.upsert(routine("busy"));
      yield* tasks.upsert(routine("ready"));
      yield* fillQueue("busy");
      const records = [update(1, "passing"), update(2, "failing"), update(3, "passing")];
      const first = yield* follow(records.slice(0, 2));
      expect(first).toHaveLength(2);
      expect(first).toContainEqual(expect.objectContaining({ task: "ready", outcome: "accepted" }));
      const busy = first.find((a) => a.task === "busy");
      expect(busy?.outcome).toBe("queue_full");
      yield* sql`DELETE FROM scheduled_task_webhook_pending`;
      yield* tasks.upsert(routine("new"));
      const next = yield* follow(records, TestClock.adjust("1 minute"));
      const retried = next.filter((a) => a.task === "busy");
      expect(retried).toEqual([
        { ...busy, outcome: "accepted" },
        expect.objectContaining({ task: "busy", outcome: "accepted" }),
      ]);
      expect(JSON.parse(retried[1]!.body).pullRequest).toMatchObject({
        checks: "passing",
        previous: { checks: "failing" },
      });
      for (const task of ["ready", "new"]) {
        expect(next.filter((a) => a.task === task)).toEqual([
          expect.objectContaining({ outcome: "accepted", body: retried[1]!.body }),
        ]);
      }
      expect(yield* follow(records, TestClock.adjust("1 minute"))).toEqual([]);
    }).pipe(Effect.provide(services)),
);

it.effect("retries a pending request even on a quiet stream and drops a retargeted routine", () =>
  Effect.gen(function* () {
    const tasks = yield* Tasks.ScheduledTaskService;
    const sql = yield* SqlClient.SqlClient;
    for (const id of ["busy", "moved"]) {
      yield* tasks.upsert(routine(id));
      yield* fillQueue(id);
    }
    const request = decodeEvent({
      type: "runtime-request.updated",
      id: "event-1",
      threadId: "source",
      occurredAt: stamp,
      payload: {
        id: "question",
        nodeId: "node",
        providerTurnId: null,
        nativeRequestRef: null,
        kind: "command",
        status: "pending",
        resolvedAt: null,
        responseCapability: { type: "live", providerSessionId: "session", supportsFeedback: true },
        createdAt: stamp,
      },
    });
    const attempts = yield* follow(
      [{ sequence: 1, commandId: null, event: request }],
      Effect.gen(function* () {
        yield* sql`UPDATE scheduled_tasks SET thread_id='other' WHERE task_id='moved'`;
        yield* sql`DELETE FROM scheduled_task_webhook_pending`;
        yield* TestClock.adjust("1 minute");
      }).pipe(Effect.orDie),
    );
    expect(attempts.map((a) => a.outcome)).toEqual(["queue_full", "queue_full", "accepted"]);
    expect(attempts.at(-1)).toEqual({
      ...attempts.find((a) => a.task === "busy"),
      outcome: "accepted",
    });
  }).pipe(Effect.provide(services)),
);
