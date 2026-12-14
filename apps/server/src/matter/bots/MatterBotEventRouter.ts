import {
  CommandId,
  MATTER_BOT_UPKEEP_PROMPT,
  MATTER_ROOM_THREAD_PREFIX,
  RunId,
  ThreadId,
  type OrchestrationV2StoredEvent,
} from "@t3tools/contracts";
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
import * as Learned from "./matterBotLearned.ts";

/** What the bot is told when memory upkeep's request is declined for it. */
const UPKEEP_DECLINED =
  "Memory upkeep runs unattended and only writes your own memory, through your memory tools. This step needed the user's approval, so it was skipped. Leave it out and note it in today's journal.";

export const make = Effect.gen(function* () {
  const events = yield* EventSink.EventSinkV2;
  const bots = yield* Service.MatterBotService;
  const memory = yield* Store.MatterBotStore;
  const threads = yield* Threads.ThreadManagementService;
  const env = yield* Env.ServerEnvironmentIdentity;
  const addons = yield* Addons.AddonConfigService;
  const sql = yield* SqlClient.SqlClient;
  const learned = yield* Learned.make;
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
      if (((count?.n ?? 0) + 1) % interval === 0) {
        const nonce = `upkeep:${run.id}`;
        // What memory held before upkeep, for the learned card once its run ends. Best effort:
        // upkeep runs either way.
        yield* learned
          .snapshot(memory, bot.id, Service.botCommandId(bot.id, nonce))
          .pipe(
            Effect.catchCause((cause) =>
              Effect.logWarning("matter-bot.upkeep-snapshot.failed", { cause }),
            ),
          );
        yield* bots.message(bot.id, MATTER_BOT_UPKEEP_PROMPT, "upkeep", nonce);
      }
    } else {
      // The host's own diff, never the run's: the card asks nothing, and the run is over. A
      // replay finds the card it already posted.
      yield* learned.post(memory, bot, run.id, run.userMessageId, yield* env.getEnvironmentId);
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
  /**
   * Upkeep runs `unattended`: its run declines what it asks approval for before it is stored,
   * journaled here; one still stored pending is declined here. Only ever a decline. A run the
   * user steered works for them too: its requests stay theirs.
   */
  const declineUpkeepRequest = Effect.fn("MatterBotEventRouter.declineUpkeepRequest")(function* (
    stored: OrchestrationV2StoredEvent,
  ) {
    const { event } = stored;
    if (
      event.type !== "runtime-request.updated" ||
      event.threadId.startsWith(MATTER_ROOM_THREAD_PREFIX)
    )
      return;
    const request = event.payload;
    const pending = request.status === "pending";
    if (
      !(pending || (request.status === "resolved" && request.decision === "decline")) ||
      request.kind === "user_input" ||
      request.kind === "auth_refresh"
    )
      return;
    // The run that raised it, through the node that asks; where that node is not on record
    // yet, the run that goes in its chat.
    const [raised] = yield* sql<{ thread_id: string; run_id: string; message_id: string }>`
      SELECT run.thread_id, run.run_id, json_extract(run.payload_json, '$.userMessageId') AS message_id
      FROM orchestration_v2_projection_runs run
      WHERE run.run_id = COALESCE(
        (SELECT node.run_id FROM orchestration_v2_projection_nodes node
          WHERE node.node_id = ${request.nodeId}),
        (SELECT live.run_id FROM orchestration_v2_projection_runs live
          WHERE live.thread_id = ${event.threadId}
            AND live.status IN ('preparing', 'starting', 'running', 'waiting')
          ORDER BY live.ordinal DESC LIMIT 1)
      )`;
    if (raised === undefined) return;
    const threadId = ThreadId.make(raised.thread_id);
    const bot = yield* bots.botForThread(threadId);
    if (
      !bot ||
      bot.mainThreadId !== threadId ||
      !raised.message_id.startsWith(`matter-bot:${bot.id}:upkeep:`)
    )
      return;
    // Upkeep's own words as the host sent them (a client's message is stamped the user's),
    // unedited, and no one else's steered in: a queued message can be edited under the same id.
    const messages = yield* sql<{
      message_id: string;
      text: string | null;
      created_by: string | null;
      attachments: number | null;
    }>`
      SELECT json_extract(payload_json, '$.messageId') AS message_id,
        json_extract(payload_json, '$.text') AS text,
        json_extract(payload_json, '$.createdBy') AS created_by,
        COALESCE(json_array_length(payload_json, '$.attachments'), 0) AS attachments
      FROM orchestration_v2_projection_turn_items
      WHERE run_id = ${raised.run_id} AND type = 'user_message'`;
    const [own] = messages;
    if (
      messages.length !== 1 ||
      own?.message_id !== raised.message_id ||
      own.text !== MATTER_BOT_UPKEEP_PROMPT ||
      own.created_by !== "system" ||
      own.attachments !== 0
    )
      return;
    if (pending) {
      const feedback =
        request.responseCapability.type === "live" && request.responseCapability.supportsFeedback
          ? { feedback: UPKEEP_DECLINED }
          : {};
      yield* threads.dispatch({
        type: "runtime-request.respond",
        commandId: CommandId.make(`matter-bot:upkeep-decline:${request.id}`),
        threadId,
        requestId: request.id,
        decision: "decline",
        ...feedback,
      });
    }
    yield* memory.appendJournal(
      bot.id,
      DateTime.formatIso(request.createdAt).slice(0, 10),
      `<!-- upkeep-declined:${request.id} -->`,
      "Memory upkeep skipped a step that needed approval (it only writes memory).",
    );
  });
  const declineUpkeepRequests = Effect.gen(function* () {
    // From now on: a request from before a restart belongs to a run that restart ended.
    const from = yield* events.latestSequence();
    yield* events.stream({ afterSequence: from, eventType: "runtime-request.updated" }).pipe(
      Stream.runForEach((stored) =>
        declineUpkeepRequest(stored).pipe(
          // Left as a card: the user can still answer it, and Talk's host check still sees it.
          Effect.catchCause((cause) =>
            Effect.logWarning("matter-bot.upkeep-request.undeclined", { cause }),
          ),
        ),
      ),
    );
    // oxlint-disable-next-line t3code/no-unbounded-retry -- background follower of the event stream; runs until the router's scope closes
  }).pipe(Effect.retry(Schedule.spaced("5 seconds")));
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
    Effect.andThen(
      Effect.all(
        // oxlint-disable-next-line t3code/no-unbounded-retry -- background follower of the event stream; runs until the router's scope closes
        [follow().pipe(Effect.retry(Schedule.spaced("5 seconds"))), declineUpkeepRequests],
        {
          concurrency: "unbounded",
          discard: true,
        },
      ),
    ),
  );
});
