import { CommandId, RunId, ThreadId, type OrchestrationV2StoredEvent } from "@t3tools/contracts";
import { formatThreadLink } from "@t3tools/shared/threadLinks";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";
import * as EventSink from "../../orchestration-v2/EventSink.ts";
import * as Threads from "../../orchestration-v2/ThreadManagementService.ts";
import * as Env from "../../environment/ServerEnvironment.ts";
import * as Addons from "../../bots/AddonConfigService.ts";
import * as Service from "./MatterBotService.ts";
import * as Store from "./MatterBotStore.ts";

export const make = Effect.gen(function* () {
  const events = yield* EventSink.EventSinkV2;
  const bots = yield* Service.MatterBotService;
  const memory = yield* Store.MatterBotStore;
  const threads = yield* Threads.ThreadManagementService;
  const env = yield* Env.ServerEnvironmentIdentity;
  const addons = yield* Addons.AddonConfigService;
  const sql = yield* SqlClient.SqlClient;
  const advance = (sequence: number) =>
    sql`UPDATE matter_bot_router SET cursor=${sequence},failed_sequence=NULL,failures=0 WHERE id=1 AND cursor<${sequence}`;
  const deliver = Effect.fn("MatterBotEventRouter.deliver")(function* (
    stored: OrchestrationV2StoredEvent,
  ) {
    const { event } = stored;
    if (event.type !== "run.updated") return;
    const run = event.payload;
    // Spoken words held and then taken back, or steered into the turn that goes, were never a
    // turn of their own: not journaled, and not counted toward memory upkeep.
    if (run.status === "cancelled" && run.voiceHold === true) return;
    const bot = yield* bots.botForThread(event.threadId);
    if (
      !bot?.enabled ||
      (yield* sql`SELECT 1 FROM matter_bot_finished_runs WHERE run_id=${run.id}`).length
    )
      return;
    const shell = yield* threads.getThreadShell(event.threadId);
    const link = formatThreadLink(
      { environmentId: yield* env.getEnvironmentId, threadId: event.threadId },
      shell?.title.replace(/[\r\n]/g, " ") ?? bot.name,
    );
    const date = DateTime.formatIso(run.completedAt ?? run.requestedAt).slice(0, 10);
    yield* memory.appendJournal(bot.id, date, `<!-- run:${run.id} -->`, `${link} (${run.status})`);
    const upkeep = run.userMessageId.startsWith(`matter-bot:${bot.id}:upkeep:`);
    if (!upkeep) {
      const [count] = yield* sql<{
        n: number;
      }>`SELECT COUNT(*) AS n FROM matter_bot_finished_runs WHERE bot_id=${bot.id} AND upkeep=0`;
      const { memoryUpkeepEvery } = yield* addons.getConfig("matter-bots");
      const interval =
        typeof memoryUpkeepEvery === "number" &&
        Number.isSafeInteger(memoryUpkeepEvery) &&
        memoryUpkeepEvery >= 1
          ? memoryUpkeepEvery
          : 5;
      if (((count?.n ?? 0) + 1) % interval === 0)
        yield* bots.message(
          bot.id,
          "Update MEMORY.md and topics from today's journal. Keep facts concise and preserve their sources.",
          "upkeep",
          `upkeep:${run.id}`,
        );
    }
    // A crash before advancing the cursor replays this receipt without repeating delivery.
    yield* sql`INSERT INTO matter_bot_finished_runs(bot_id,run_id,upkeep) VALUES (${bot.id},${run.id},${upkeep ? 1 : 0})`;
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
  // Spoken words still held when this host last stopped have no sender left to send them on or
  // take them back, and the queue's Resume passes them by: they leave the chat, as Not sent.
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
    Effect.andThen(follow().pipe(Effect.retry(Schedule.spaced("5 seconds")))),
  );
});
