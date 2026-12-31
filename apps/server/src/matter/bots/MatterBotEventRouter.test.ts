import * as Database from "./MatterBotDatabase.ts";
import { expect, it } from "@effect/vitest";
import { matterRoomThreadId } from "@t3tools/contracts/matterBotRooms";
import type { MatterBot } from "@t3tools/contracts/matterNativeBots";
import {
  OrchestrationV2DomainEventJson,
  type OrchestrationV2StoredEvent,
} from "@t3tools/contracts/orchestrationV2";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Sqlite from "../../persistence/Sqlite.ts";
import * as Events from "../../orchestration-v2/EventSink.ts";
import * as Threads from "../../orchestration-v2/ThreadManagementService.ts";
import * as Service from "./MatterBotService.ts";
import * as Router from "./MatterBotEventRouter.ts";

const decodeEvent = Schema.decodeSync(OrchestrationV2DomainEventJson);
const stamp = "2026-12-06T12:00:00.000Z";
function finished(
  sequence: number,
  id: string,
  cancelled?: "voice" | "queued",
  threadId = "thread",
  unattended?: true,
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
        ...(unattended ? { unattended: true } : {}),
        requestedAt: stamp,
        startedAt: cancelled === "queued" ? null : stamp,
        completedAt: stamp,
        checkpointId: null,
        contextHandoffId: null,
      },
    }),
  };
}
it.effect("records completed runs once without sending any follow-up turns", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`INSERT INTO matter_bot_router(id,cursor,failed_sequence,failures) VALUES (1,10,NULL,0)`;
    const discussion = matterRoomThreadId(
      "077aa345-c405-4225-9b71-02ec96ef5551",
      "0e61f4f4-781f-41f3-92b0-03d7649730d2",
    );
    const records = [
      finished(12, "one"),
      finished(13, "one"),
      // Spoken words held and taken back: never a turn, so neither journaled nor counted.
      finished(14, "held", "voice"),
      finished(15, "removed", "queued"),
      finished(16, "discussion", undefined, discussion),
      finished(17, "two"),
      finished(18, "continuation", undefined, discussion),
      finished(19, "legacy-unattended", undefined, "thread", true),
      ...Array.from({ length: 50 }, (_, i) => finished(20 + i, "normal-" + i)),
    ];
    const from: number[] = [],
      sends: string[] = [],
      takenBack: unknown[] = [];
    const deps = Layer.mergeAll(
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
      Layer.mock(Threads.ThreadManagementService)({
        getThreadShell: () => Effect.succeed(null),
        settleHeldMessage: (input) =>
          Effect.sync(() => {
            takenBack.push([input.threadId, input.runId, input.send]);
            return "cancelled" as const;
          }),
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
    expect(from).toEqual([10, 69]);
    expect(yield* sql`SELECT count(*) AS n FROM matter_bot_finished_runs`).toEqual([{ n: 52 }]);
    expect(sends).toEqual([]);
  }).pipe(Effect.provide(Layer.provideMerge(Database.layer, Sqlite.layerMemory))),
);
