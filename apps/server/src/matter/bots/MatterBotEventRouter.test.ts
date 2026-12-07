import * as Database from "./MatterBotDatabase.ts";
import { expect, it } from "@effect/vitest";
import {
  EnvironmentId,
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

const decodeEvent = Schema.decodeSync(OrchestrationV2DomainEventJson);
const stamp = "2026-12-06T12:00:00.000Z";
function finished(sequence: number, id: string, heldBack = false): OrchestrationV2StoredEvent {
  return {
    sequence,
    commandId: null,
    event: decodeEvent({
      type: "run.updated",
      id: "event-" + sequence,
      threadId: "thread",
      occurredAt: stamp,
      payload: {
        id,
        threadId: "thread",
        ordinal: sequence,
        providerInstanceId: "codex",
        modelSelection: { instanceId: "codex", model: "test" },
        providerThreadId: null,
        userMessageId: "message-" + id,
        rootNodeId: null,
        activeAttemptId: null,
        status: heldBack ? "cancelled" : "completed",
        ...(heldBack ? { queueHeld: true, voiceHold: true } : {}),
        requestedAt: stamp,
        startedAt: stamp,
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
      const records = [
        finished(11, "bad"),
        finished(12, "one"),
        finished(13, "one"),
        // Spoken words held and taken back: never a turn, so neither journaled nor counted.
        finished(14, "held", true),
        finished(15, "two"),
      ];
      const from: number[] = [],
        journal: string[] = [],
        sends: string[] = [],
        takenBack: unknown[] = [];
      const deps = Layer.mergeAll(
        Layer.mock(Events.EventSinkV2)({
          stream: (input) => {
            const after = input?.afterSequence ?? 0;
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
      expect(from).toEqual([10, 15]);
      expect(journal).toHaveLength(2);
      expect(journal[0]).toContain("t3-thread://v2/host/thread");
      expect(sends).toEqual(["upkeep:two"]);
    }).pipe(Effect.provide(Layer.provideMerge(Database.layer, Sqlite.layerMemory))),
);
