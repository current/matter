import * as Database from "./MatterBotDatabase.ts";
import { expect, it } from "@effect/vitest";
import {
  EnvironmentId,
  MATTER_BOT_UPKEEP_PROMPT,
  matterRoomThreadId,
  OrchestrationV2DomainEventJson,
  type OrchestrationV2StoredEvent,
  type MatterBot,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Sqlite from "../../persistence/Sqlite.ts";
import * as Addons from "../../bots/AddonConfigService.ts";
import * as Env from "../../environment/ServerEnvironment.ts";
import * as Events from "../../orchestration-v2/EventSink.ts";
import * as Threads from "../../orchestration-v2/ThreadManagementService.ts";
import * as Service from "./MatterBotService.ts";
import * as Store from "./MatterBotStore.ts";
import * as Router from "./MatterBotEventRouter.ts";
import * as Cards from "./cards/MatterBotCardService.ts";
import { TurnItemPositionStoreV2 } from "../../orchestration-v2/TurnItemPositionStore.ts";
import * as IdAllocator from "@t3tools/provider-core/server/IdAllocator";

const decodeEvent = Schema.decodeSync(OrchestrationV2DomainEventJson);
// The learned card's services, which these cases never reach.
const learnedDeps = Layer.mergeAll(
  Layer.mock(Cards.MatterBotCardService)({}),
  Layer.mock(TurnItemPositionStoreV2)({}),
  Layer.mock(IdAllocator.IdAllocatorV2)({ allocate: {} as never, derive: {} as never }),
);
const stamp = "2026-12-06T12:00:00.000Z";
function finished(
  sequence: number,
  id: string,
  cancelled?: "voice" | "queued",
  threadId = "thread",
): OrchestrationV2StoredEvent {
  return {
    sequence,
    commandId: null,
    event: decodeEvent({
      type: "run.updated",
      id: "event-" + sequence,
      threadId,
      occurredAt: stamp,
      payload: {
        id,
        threadId,
        ordinal: sequence,
        providerInstanceId: "codex",
        modelSelection: { instanceId: "codex", model: "test" },
        providerThreadId: null,
        userMessageId:
          cancelled === "queued" ? "scheduled-task-message:watch:1:scheduled" : "message-" + id,
        rootNodeId: null,
        activeAttemptId: null,
        status: cancelled ? "cancelled" : "completed",
        ...(cancelled === "voice" ? { queueHeld: true, voiceHold: true } : {}),
        requestedAt: stamp,
        startedAt: cancelled === "queued" ? null : stamp,
        completedAt: stamp,
        checkpointId: null,
        contextHandoffId: null,
      },
    }),
  };
}
it.effect(
  "resumes at the durable cursor, skips a third failure, and counts duplicate terminal updates only once for upkeep",
  () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* sql`INSERT INTO matter_bot_router(id,cursor,failed_sequence,failures) VALUES (1,10,11,2)`;
      const discussion = matterRoomThreadId(
        "077aa345-c405-4225-9b71-02ec96ef5551",
        "0e61f4f4-781f-41f3-92b0-03d7649730d2",
      );
      const records = [
        finished(11, "bad"),
        finished(12, "one"),
        finished(13, "one"),
        // Spoken words held and taken back: never a turn, so neither journaled nor counted.
        finished(14, "held", "voice"),
        finished(15, "removed", "queued"),
        finished(16, "discussion", undefined, discussion),
        finished(17, "two"),
        finished(18, "continuation", undefined, discussion),
      ];
      const from: number[] = [],
        journal: string[] = [],
        sends: string[] = [],
        takenBack: unknown[] = [];
      const deps = Layer.mergeAll(
        learnedDeps,
        Layer.mock(Events.EventSinkV2)({
          latestSequence: () => Effect.succeed(18),
          stream: (input) => {
            const after = input?.afterSequence ?? 0;
            if (input?.eventType !== "run.updated") return Stream.empty;
            from.push(after);
            return Stream.fromIterable(records.filter((r) => r.sequence > after));
          },
        }),
        Layer.mock(Service.MatterBotService)({
          botForThread: () =>
            Effect.succeed({ id: "scout", name: "Scout", enabled: true } as MatterBot),
          message: (_id, _text, _from, key) =>
            Effect.sync(() => {
              sends.push(key!);
              return { threadId: records[0]!.event.threadId, delivery: "queued" as const };
            }),
        }),
        Layer.mock(Store.MatterBotStore)({
          appendJournal: (_id, _day, marker, line) =>
            marker.includes("bad")
              ? Effect.fail(new Store.MatterBotError({ reason: "storage" }))
              : Effect.sync(() => {
                  journal.push(line);
                }),
        }),
        Layer.mock(Threads.ThreadManagementService)({
          getThreadShell: () => Effect.succeed(null),
          settleHeldMessage: (input) =>
            Effect.sync(() => {
              takenBack.push([input.threadId, input.runId, input.send]);
              return "cancelled" as const;
            }),
        }),
        Layer.succeed(Env.ServerEnvironmentIdentity, {
          getEnvironmentId: Effect.succeed(EnvironmentId.make("host")),
        }),
        Layer.mock(Addons.AddonConfigService)({
          manifests: [],
          getConfig: () => Effect.succeed({ memoryUpkeepEvery: 2 }),
        }),
      );
      // Spoken words this host held when it last stopped, beside a message queued by hand.
      const queued = (id: string, payload: object) =>
        sql`INSERT INTO orchestration_v2_projection_runs
          (run_id, thread_id, ordinal, provider, status, requested_at, payload_json)
          VALUES (${id}, 'thread', ${id.length}, 'codex', 'queued', ${stamp}, ${JSON.stringify(payload)})`;
      yield* queued("run:stranded", { queueHeld: true, voiceHold: true });
      yield* queued("run:by-hand", { queueHeld: true });
      const follow = yield* Router.make.pipe(Effect.provide(deps));
      yield* follow;
      expect(takenBack).toEqual([["thread", "run:stranded", false]]);
      yield* follow;
      expect(from).toEqual([10, 18]);
      expect(journal).toHaveLength(2);
      expect(journal[0]).toContain("t3-thread://v2/host/thread");
      expect(sends).toEqual(["upkeep:two"]);
    }).pipe(Effect.provide(Layer.provideMerge(Database.layer, Sqlite.layerMemory))),
);

function asks(
  sequence: number,
  id: string,
  nodeId: string,
  kind: "command" | "mcp-elicitation" | "user_input" = "command",
  threadId = "matter-bot-scout",
  declined = false,
): OrchestrationV2StoredEvent {
  return {
    sequence,
    commandId: null,
    event: decodeEvent({
      type: "runtime-request.updated",
      id: "event-" + sequence,
      threadId,
      occurredAt: stamp,
      payload: {
        id,
        nodeId,
        providerTurnId: null,
        nativeRequestRef: null,
        kind,
        ...(declined
          ? { status: "resolved", decision: "decline", resolvedAt: stamp }
          : { status: "pending", resolvedAt: null }),
        responseCapability: { type: "live", providerSessionId: "session", supportsFeedback: true },
        createdAt: stamp,
      },
    }),
  };
}
it.effect(
  "declines what memory upkeep asks approval for, journals it, and leaves every other request to the user",
  () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const run = (id: string, threadId: string, userMessageId: string) =>
        sql`INSERT INTO orchestration_v2_projection_runs
          (run_id, thread_id, ordinal, provider, status, requested_at, payload_json)
          VALUES (${id}, ${threadId}, ${id.length}, 'codex', 'running', ${stamp}, ${JSON.stringify({ userMessageId })})`;
      const node = (id: string, runId: string, threadId = "matter-bot-scout") =>
        sql`INSERT INTO orchestration_v2_projection_nodes
          (node_id, thread_id, run_id, root_node_id, kind, status, payload_json)
          VALUES (${id}, ${threadId}, ${runId}, ${id}, 'tool', 'waiting', '{}')`;
      const said = (
        id: string,
        runId: string,
        messageId: string,
        text = MATTER_BOT_UPKEEP_PROMPT,
        extra: Record<string, unknown> = {},
      ) =>
        sql`INSERT INTO orchestration_v2_projection_turn_items
          (turn_item_id, thread_id, run_id, ordinal, type, status, updated_at, payload_json)
          VALUES (${id}, 'matter-bot-scout', ${runId}, ${id.length}, 'user_message', 'completed', ${stamp}, ${JSON.stringify({ messageId, text, createdBy: "system", attachments: [], ...extra })})`;
      // Upkeep's own run, with only its own message in it.
      yield* run("run:upkeep", "matter-bot-scout", "matter-bot:scout:upkeep:run:5");
      yield* node("node:upkeep", "run:upkeep");
      yield* said("item:upkeep", "run:upkeep", "matter-bot:scout:upkeep:run:5");
      // An upkeep run the user steered: it works for them too.
      yield* run("run:steered", "matter-bot-scout", "matter-bot:scout:upkeep:run:10");
      yield* node("node:steered", "run:steered");
      yield* said("item:steered", "run:steered", "matter-bot:scout:upkeep:run:10");
      yield* said("item:steer", "run:steered", "matter-bot:scout:typed", "and check the build");
      // Upkeep's message, edited into other work while it queued: same id, the user's words.
      yield* run("run:edited-1", "matter-bot-scout", "matter-bot:scout:upkeep:run:20");
      yield* node("node:edited", "run:edited-1");
      yield* said("item:edited", "run:edited-1", "matter-bot:scout:upkeep:run:20", "Deploy it.");
      // Upkeep's words with a file added, and upkeep's id and words sent by a client.
      yield* run("run:attached-1", "matter-bot-scout", "matter-bot:scout:upkeep:run:25");
      yield* node("node:attached", "run:attached-1");
      yield* said(
        "item:attached-1",
        "run:attached-1",
        "matter-bot:scout:upkeep:run:25",
        undefined,
        {
          attachments: [{ id: "file" }],
        },
      );
      yield* run("run:client-forged", "matter-bot-scout", "matter-bot:scout:upkeep:run:30");
      yield* node("node:forged", "run:client-forged");
      yield* said(
        "item:forged-x",
        "run:client-forged",
        "matter-bot:scout:upkeep:run:30",
        undefined,
        {
          createdBy: "user",
        },
      );
      // A turn the user asked for, and a chat that is not the bot's own carrying upkeep's name.
      yield* run("run:asked", "matter-bot-scout", "matter-bot:scout:typed-2");
      yield* node("node:asked", "run:asked");
      yield* run("run:elsewhere", "thread:other", "matter-bot:scout:upkeep:run:15");
      yield* node("node:elsewhere", "run:elsewhere", "thread:other");
      const records = [
        asks(21, "request:upkeep", "node:upkeep"),
        asks(22, "request:upkeep-mail", "node:upkeep", "mcp-elicitation"),
        asks(23, "request:upkeep-question", "node:upkeep", "user_input"),
        asks(24, "request:steered", "node:steered"),
        asks(27, "request:edited", "node:edited"),
        asks(28, "request:attached", "node:attached"),
        asks(29, "request:forged", "node:forged"),
        asks(25, "request:asked", "node:asked"),
        asks(26, "request:elsewhere", "node:elsewhere", "command", "thread:other"),
        // Declined by upkeep's own run before it was ever stored pending: journaled only. The
        // steered run's request declined on its card was the user's answer, not upkeep's.
        asks(30, "request:upkeep-unseen", "node:upkeep", "command", "matter-bot-scout", true),
        asks(31, "request:steered-declined", "node:steered", "command", "matter-bot-scout", true),
      ];
      const dispatched: unknown[] = [];
      const journal: string[] = [];
      const deps = Layer.mergeAll(
        learnedDeps,
        Layer.mock(Events.EventSinkV2)({
          latestSequence: () => Effect.succeed(20),
          stream: (input) =>
            input?.eventType === "runtime-request.updated"
              ? Stream.fromIterable(records.filter((r) => r.sequence > (input.afterSequence ?? 0)))
              : Stream.empty,
        }),
        Layer.mock(Service.MatterBotService)({
          botForThread: (threadId) =>
            Effect.succeed(
              threadId === "matter-bot-scout"
                ? ({
                    id: "scout",
                    name: "Scout",
                    enabled: true,
                    mainThreadId: threadId,
                  } as MatterBot)
                : null,
            ),
        }),
        Layer.mock(Store.MatterBotStore)({
          appendJournal: (_id, _day, marker, line) =>
            Effect.sync(() => {
              journal.push(`${line} ${marker}`);
            }),
        }),
        Layer.mock(Threads.ThreadManagementService)({
          dispatch: (command) =>
            Effect.sync(() => {
              dispatched.push(command);
              return {} as never;
            }),
        }),
        Layer.succeed(Env.ServerEnvironmentIdentity, {
          getEnvironmentId: Effect.succeed(EnvironmentId.make("host")),
        }),
        Layer.mock(Addons.AddonConfigService)({ manifests: [] }),
      );
      yield* yield* Router.make.pipe(Effect.provide(deps));
      // Only ever a decline, and only of upkeep's own approvals: its question, the steered or
      // edited run's request, the user's turn and the other chat are left as they are.
      expect(dispatched).toEqual(
        ["request:upkeep", "request:upkeep-mail"].map((requestId) => ({
          type: "runtime-request.respond",
          commandId: `matter-bot:upkeep-decline:${requestId}`,
          threadId: "matter-bot-scout",
          requestId,
          decision: "decline",
          feedback: expect.stringContaining("Memory upkeep runs unattended"),
        })),
      );
      expect(journal).toHaveLength(3);
      expect(journal[0]).toContain("skipped a step that needed approval");
      expect(journal[0]).toContain("upkeep-declined:request:upkeep");
      expect(journal[2]).toContain("upkeep-declined:request:upkeep-unseen");
    }).pipe(Effect.provide(Layer.provideMerge(Database.layer, Sqlite.layerMemory))),
);
