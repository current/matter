import { CommandId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { MATTER_ROOM_THREAD_PREFIX } from "@t3tools/contracts/matterBotRooms";
import type { OrchestrationV2StoredEvent } from "@t3tools/contracts/orchestrationV2";
import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";
import * as EventSink from "../../orchestration-v2/EventSink.ts";
import * as Threads from "../../orchestration-v2/ThreadManagementService.ts";
import * as Service from "./MatterBotService.ts";
export const make = Effect.gen(function* () {
  const events = yield* EventSink.EventSinkV2;
  const bots = yield* Service.MatterBotService;
  const threads = yield* Threads.ThreadManagementService;
  const sql = yield* SqlClient.SqlClient;
  const advance = (sequence: number) =>
    sql`UPDATE matter_bot_router SET cursor=${sequence},failed_sequence=NULL,failures=0 WHERE id=1 AND cursor<${sequence}`;
  const deliver = Effect.fn("MatterBotEventRouter.deliver")(function* (
    stored: OrchestrationV2StoredEvent,
  ) {
    const { event } = stored;
    if (event.type !== "run.updated") return;
    const run = event.payload;
    if (
      event.threadId.startsWith(MATTER_ROOM_THREAD_PREFIX) ||
      run.threadId.startsWith(MATTER_ROOM_THREAD_PREFIX)
    )
      return;
    // Removed or promoted queue entries, including held speech, never ran a turn of their own.
    if (run.status === "cancelled" && (run.startedAt === null || run.voiceHold === true)) return;
    if (run.unattended === true) return;
    const bot = yield* bots.botForThread(event.threadId);
    if (!bot?.enabled) return;
    yield* sql`INSERT OR IGNORE INTO matter_bot_finished_runs(bot_id,run_id,upkeep) VALUES (${bot.id},${run.id},0)`;
  });
  const process = Effect.fn("MatterBotEventRouter.process")(function* (
    stored: OrchestrationV2StoredEvent,
  ) {
    while (true) {
      const result = yield* Effect.result(deliver(stored));
      if (result._tag === "Success") {
        yield* advance(stored.sequence);
        return;
      }
      const [state] = yield* sql<{
        failures: number;
      }>`UPDATE matter_bot_router SET failures=CASE WHEN failed_sequence=${stored.sequence} THEN failures+1 ELSE 1 END, failed_sequence=${stored.sequence} WHERE id=1 RETURNING failures`;
      if ((state?.failures ?? 3) >= 3) {
        yield* Effect.logWarning("Skipping Matter Bot event after three failures", {
          sequence: stored.sequence,
        });
        yield* advance(stored.sequence);
        return;
      }
      yield* Effect.sleep("1 second");
    }
  });
  const follow = Effect.fn("MatterBotEventRouter.follow")(function* () {
    const [row] = yield* sql<{ cursor: number }>`SELECT cursor FROM matter_bot_router WHERE id=1`;
    const cursor = row?.cursor ?? (yield* events.latestSequence());
    if (!row) yield* sql`INSERT INTO matter_bot_router(id,cursor) VALUES(1,${cursor})`;
    yield* events.stream({ afterSequence: cursor, eventType: "run.updated" }).pipe(
      Stream.filter(
        ({ event }) =>
          event.type === "run.updated" && Threads.isTerminalRunStatus(event.payload.status),
      ),
      Stream.runForEach(process),
    );
  });
  const takeBackStrandedHolds = Effect.gen(function* () {
    const held = yield* sql<{ thread_id: string; run_id: string }>`
      SELECT thread_id, run_id FROM orchestration_v2_projection_runs
      WHERE status = 'queued' AND json_extract(payload_json, '$.voiceHold') = 1`;
    for (const { thread_id, run_id } of held) {
      yield* threads
        .settleHeldMessage({
          threadId: ThreadId.make(thread_id),
          runId: RunId.make(run_id),
          commandId: CommandId.make(`matter-bot:stranded-hold:${run_id}`),
          send: false,
        })
        .pipe(Effect.ignore);
    }
  }).pipe(
    Effect.tapError((cause) => Effect.logWarning("matter-bot.stranded-holds.unread", { cause })),
    Effect.ignore,
  );
  return takeBackStrandedHolds.pipe(
    // oxlint-disable-next-line t3code/no-unbounded-retry -- the event follower lives for the router scope
    Effect.andThen(follow().pipe(Effect.retry(Schedule.spaced("5 seconds")))),
  );
});
