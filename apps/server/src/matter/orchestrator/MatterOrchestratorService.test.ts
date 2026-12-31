import { expect, it } from "@effect/vitest";
import { ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  OrchestrationV2DomainEventJson,
  type OrchestrationV2StoredEvent,
} from "@t3tools/contracts/orchestrationV2";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";

import { liveThreadShell } from "../../mcp/McpToolAccess.testkit.ts";
import * as EventSink from "../../orchestration-v2/EventSink.ts";
import * as Threads from "../../orchestration-v2/ThreadManagementService.ts";
import * as Sqlite from "../../persistence/Sqlite.ts";
import * as ServerSettings from "../../serverSettings.ts";
import * as Service from "./MatterOrchestratorService.ts";
import {
  isMatterOrchestratorThread,
  matterOrchestratorTurnContext,
} from "./matterOrchestratorRegistry.ts";

const stamp = "2026-12-16T12:00:00.000Z";
const decodeEvent = Schema.decodeSync(OrchestrationV2DomainEventJson);
const LEAD = ThreadId.make("lead");

const message = (
  sequence: number,
  text: string,
  options: { threadId?: string; runId?: string; createdBy?: "user" | "agent" | "system" } = {},
): OrchestrationV2StoredEvent => {
  const threadId = options.threadId ?? LEAD;
  return {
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
        createdBy: options.createdBy ?? "user",
        creationSource: "web",
        role: "user",
        text,
        runId: options.runId ?? "run-1",
        nodeId: null,
        attachments: [],
        streaming: false,
        createdAt: stamp,
        updatedAt: stamp,
      },
    }),
  };
};

const runCompleted = (sequence: number, runId: string): OrchestrationV2StoredEvent => ({
  sequence,
  commandId: null,
  event: {
    id: `event-${sequence}`,
    type: "run.updated",
    threadId: LEAD,
    occurredAt: DateTime.makeUnsafe(stamp),
    payload: { id: runId, threadId: LEAD, status: "completed", userMessageId: `msg-${runId}` },
  } as unknown as OrchestrationV2StoredEvent["event"],
});

const harness = Effect.fn("test.harness")(function* (
  records: ReadonlyArray<OrchestrationV2StoredEvent>,
  shell: { readonly runningSubagentCount?: number } = {},
  failures = 0,
  labs: { readonly matterOrchestrateEnabled?: boolean } = {},
) {
  let failing = failures;
  const go = yield* Deferred.make<void>();
  const read = yield* Deferred.make<void>();
  const sent: Array<{ messageId: string; text: string }> = [];
  const settings = yield* Layer.build(ServerSettings.layerTest(labs)).pipe(
    Effect.map((context) => Context.get(context, ServerSettings.ServerSettingsService)),
  );
  const deps = Layer.mergeAll(
    Layer.succeed(ServerSettings.ServerSettingsService, settings),
    // oxlint-disable-next-line t3code/no-mock-soup-in-tests -- the follower needs a scripted event stream, and no in-memory EventSink exists
    Layer.mock(EventSink.EventSinkV2)({
      latestSequence: () => Effect.succeed(0),
      stream: () =>
        Stream.fromEffect(Deferred.await(go)).pipe(
          Stream.drain,
          Stream.concat(Stream.fromIterable(records)),
          Stream.concat(Stream.fromEffect(Deferred.succeed(read, undefined)).pipe(Stream.drain)),
        ),
    }),
    // oxlint-disable-next-line t3code/no-mock-soup-in-tests -- only the shell read and the queued send matter here
    Layer.mock(Threads.ThreadManagementService)({
      getThreadShell: (id) =>
        Effect.succeed({ ...liveThreadShell(id, { activeRunId: null }), ...shell }),
      sendToThread: (input) =>
        Effect.suspend(() => {
          if (failing > 0) {
            failing -= 1;
            return Effect.die("The thread can't be reached.");
          }
          sent.push({ messageId: input.messageId, text: input.text });
          return Effect.succeed({} as Threads.ThreadManagementSendResult);
        }),
    }),
  );
  const context = yield* Layer.build(Service.layer.pipe(Layer.provide(deps)));
  const api = Context.get(context, Service.MatterOrchestratorService);
  const labsSetting = settings.getSettings.pipe(
    Effect.map((current) => current.matterOrchestrateEnabled),
  );
  return { api, go, read, sent, labsSetting };
});

it.layer(Sqlite.layerMemory)("MatterOrchestratorService", (it) => {
  it.effect("records each ask once and reminds the lead once of what a turn left open", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const { api, go, read, sent } = yield* harness([
          message(1, "Fix the build"),
          message(2, "/goal clear"),
          message(3, "Matter: reminder", { createdBy: "system" }),
          message(4, "Elsewhere", { threadId: "other" }),
          message(5, "Also update the README"),
          message(6, "Then ship it", { runId: "run-2" }),
          runCompleted(7, "run-1"),
        ]);
        yield* api.setEnabled(LEAD, true);
        expect(isMatterOrchestratorThread(LEAD)).toBe(true);
        yield* Deferred.succeed(go, undefined);
        yield* Deferred.await(read);

        const state = yield* api.get(LEAD);
        expect(state.asks.map((ask) => [ask.messageId, ask.state])).toEqual([
          ["msg-1", "open"],
          ["msg-5", "open"],
          ["msg-6", "open"],
        ]);

        yield* TestClock.adjust("3 seconds");
        expect(sent).toHaveLength(1);
        expect(sent[0]?.messageId).toBe(`${Service.MATTER_ORCHESTRATOR_REMINDER_PREFIX}run-1`);
        expect(sent[0]?.text).toContain("msg-1");
        expect(sent[0]?.text).toContain("msg-5");
        // Queued behind the turn, not yet read by one.
        expect(sent[0]?.text).not.toContain("msg-6");

        const updated = yield* api.updateAsk(LEAD, "msg-1", {
          state: "delegated",
          taskId: "task-1",
        });
        expect(updated).toMatchObject({ state: "delegated", taskId: "task-1", note: null });
        yield* api.updateAsk(LEAD, "msg-5", { state: "waiting_on_user", note: "Which README?" });
        yield* api.updateAsk(LEAD, "msg-6", { state: "done" });
        expect(yield* api.threadSummaries).toEqual([
          { threadId: LEAD, openAsks: 2, waitingOnUser: 1 },
        ]);
        const block = yield* matterOrchestratorTurnContext(LEAD, "msg-9", false);
        expect(block).toContain("<matter_orchestrator>");
        expect(block).toContain("msg-1 (delegated, task task-1)");
        expect(block).toContain("This turn's message is ask msg-9.");
        expect(yield* matterOrchestratorTurnContext(ThreadId.make("other"), "msg-9", false)).toBe(
          "",
        );

        yield* api.setEnabled(LEAD, false);
        expect(isMatterOrchestratorThread(LEAD)).toBe(false);
      }),
    ),
  );

  it.effect("records an ask on the next try when saving it failed", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const { api, go } = yield* harness([message(11, "Fix the login page"), message(12, "Hi")]);
        yield* api.setEnabled(LEAD, true);
        yield* sql`CREATE TRIGGER disk_full BEFORE INSERT ON matter_orchestrator_asks
          BEGIN SELECT RAISE(ABORT,'disk full'); END`;
        yield* Deferred.succeed(go, undefined);
        yield* TestClock.adjust("1 second");
        const recorded = api
          .get(LEAD)
          .pipe(Effect.map((state) => state.asks.map((ask) => ask.text)));
        expect(yield* recorded).not.toContain("Fix the login page");
        yield* sql`DROP TRIGGER disk_full`;
        yield* TestClock.adjust("5 seconds");
        expect(yield* recorded).toContain("Fix the login page");
        yield* api.setEnabled(LEAD, false);
      }),
    ),
  );

  it.effect("reminds after the next turn when a reminder could not be sent", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const { api, go, read, sent } = yield* harness(
          [
            message(21, "Rename the flag", { runId: "run-a" }),
            runCompleted(22, "run-a"),
            message(23, "And the docs", { runId: "run-b" }),
            runCompleted(24, "run-b"),
          ],
          {},
          1,
        );
        yield* api.setEnabled(LEAD, true);
        yield* Deferred.succeed(go, undefined);
        yield* Deferred.await(read);
        yield* TestClock.adjust("3 seconds");
        expect(sent).toEqual([]);
        yield* TestClock.adjust("3 seconds");
        expect(sent).toHaveLength(1);
        expect(sent[0]?.text).toContain("msg-21");
      }),
    ),
  );

  it.effect("never reminds while delegated children still run", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const { api, go, read, sent } = yield* harness(
          [message(11, "Port the parser"), runCompleted(12, "run-1")],
          { runningSubagentCount: 1 },
        );
        yield* api.setEnabled(LEAD, true);
        yield* Deferred.succeed(go, undefined);
        yield* Deferred.await(read);
        yield* TestClock.adjust("3 seconds");
        expect(sent).toEqual([]);
      }),
    ),
  );

  it.effect("keeps Orchestrate for a server that used it, and leaves it off otherwise", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* sql`DELETE FROM matter_orchestrator_threads`;
        expect(yield* (yield* harness([])).labsSetting).toBeUndefined();

        const { api } = yield* harness([]);
        yield* api.setEnabled(LEAD, true);
        yield* api.setEnabled(LEAD, false);
        expect(yield* (yield* harness([])).labsSetting).toBe(true);
        // Someone who turned it off in Labs stays off.
        const off = yield* harness([], {}, 0, { matterOrchestrateEnabled: false });
        expect(yield* off.labsSetting).toBe(false);
      }),
    ),
  );
});
