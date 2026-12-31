import { AuthOrchestrationOperateScope, AuthOrchestrationReadScope } from "@t3tools/contracts/auth";
import type { MatterBotCard } from "@t3tools/contracts/matterBotCards";
import {
  MatterBotInboxSnoozeRequest,
  MatterBotNotifyRequest,
  matterBotCardWaitsOnUser,
  type MatterBotInbox,
  type MatterBotNotifyLevel,
} from "@t3tools/contracts/matterBotInbox";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";
import * as HttpRouter from "effect/http/HttpRouter";
import {
  authenticate,
  catchAuthErrors,
  INVALID_REQUEST,
  json,
  readJson,
} from "../../../bots/matterHttp.ts";
import { eventStreamResponse } from "../../../eventStreamResponse.ts";
import * as EventSink from "../../../orchestration-v2/EventSink.ts";
import * as Threads from "../../../orchestration-v2/ThreadManagementService.ts";
import * as Cards from "../cards/MatterBotCardService.ts";
import * as Service from "../MatterBotService.ts";
import * as Store from "../MatterBotStore.ts";

const base = "/api/mattr/native-bots";
const REPLIES = 50;
const EXCERPT = 240;
const Changed = Schema.Struct({ type: Schema.Literal("changed") });
const encodeChanged = Schema.encodeEffect(Schema.fromJsonString(Changed));
const readSnooze = readJson(
  Schema.decodeUnknownEffect(MatterBotInboxSnoozeRequest, { onExcessProperty: "error" }),
);
const STORAGE = json({ error: "storage" }, 500);
const readNotify = readJson(
  Schema.decodeUnknownEffect(MatterBotNotifyRequest, { onExcessProperty: "error" }),
);

// Keep SQLite on the small finished-run table and bound JSON reads to the final page.
export const latestReplies = (sql: SqlClient.SqlClient) => sql<{
  bot_id: string;
  run_id: string;
  thread_id: string;
  completed_at: string | null;
  excerpt: string | null;
}>`
    WITH recent AS MATERIALIZED (
      SELECT f.bot_id, r.run_id, r.thread_id, r.completed_at
      FROM matter_bot_finished_runs f
      CROSS JOIN orchestration_v2_projection_runs r ON r.run_id = f.run_id
      WHERE f.upkeep = 0 AND json_extract(r.payload_json,'$.marksUnread') IS NOT 0 AND r.status = 'completed' AND r.completed_at IS NOT NULL
        AND (r.thread_id = 'matter-bot-' || f.bot_id OR r.thread_id LIKE 'matter-topic-%')
      ORDER BY r.completed_at DESC LIMIT ${REPLIES}
    )
    SELECT recent.*,
      (SELECT substr(json_extract(t.payload_json, '$.text'), 1, ${EXCERPT})
        FROM orchestration_v2_projection_turn_items t
        WHERE t.run_id = recent.run_id AND t.type = 'assistant_message'
        ORDER BY t.ordinal DESC LIMIT 1) AS excerpt
    FROM recent ORDER BY completed_at DESC`;

/** Fork tables: one notification level per bot, and inbox items the user put off. */
const createInboxTables = (sql: SqlClient.SqlClient) =>
  Effect.all([
    sql`CREATE TABLE IF NOT EXISTS matter_bot_notify (bot_id TEXT PRIMARY KEY, level TEXT NOT NULL)`,
    sql`CREATE TABLE IF NOT EXISTS matter_bot_inbox_snoozes (item_key TEXT PRIMARY KEY, until TEXT NOT NULL)`,
  ]);

/**
 * The bots' inbox under /api/mattr/native-bots/inbox: open cards, snoozes, notification levels
 * and the newest replies. Reading needs read access; snoozing and setting a bot's level need
 * operate access, like acting on a card.
 */
export const layer = Layer.unwrap(
  Effect.gen(function* () {
    const bots = yield* Service.MatterBotService;
    const store = yield* Store.MatterBotStore;
    const cards = yield* Cards.MatterBotCardService;
    const events = yield* EventSink.EventSinkV2;
    const sql = yield* SqlClient.SqlClient;
    yield* createInboxTables(sql).pipe(Effect.orDie);
    const local = yield* PubSub.unbounded<void>();

    const read = Effect.gen(function* () {
      const now = DateTime.formatIso(yield* DateTime.now);
      const active = (yield* store.list()).filter((bot) => bot.enabled);
      const waiting: MatterBotCard[] = [];
      for (const bot of active) {
        for (const card of yield* cards.listOpen(bot.id).pipe(Effect.orElseSucceed(() => [])))
          if (matterBotCardWaitsOnUser(card)) waiting.push(card);
      }
      waiting.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      yield* sql`DELETE FROM matter_bot_inbox_snoozes WHERE until<=${now}`;
      const snoozes = yield* sql<{ item_key: string; until: string }>`
        SELECT item_key, until FROM matter_bot_inbox_snoozes`;
      const levels = yield* sql<{ bot_id: string; level: MatterBotNotifyLevel }>`
        SELECT bot_id, level FROM matter_bot_notify`;
      const replies = yield* latestReplies(sql);
      const ids = new Set(active.map((bot) => bot.id));
      return {
        cards: waiting,
        snoozes: snoozes.map((row) => ({ key: row.item_key, until: row.until })),
        notifications: Object.fromEntries(
          levels.filter((row) => ids.has(row.bot_id)).map((row) => [row.bot_id, row.level]),
        ),
        replies: replies.flatMap((row) =>
          ids.has(row.bot_id) && row.completed_at
            ? [
                {
                  botId: row.bot_id,
                  threadId: row.thread_id,
                  runId: row.run_id,
                  completedAt: row.completed_at,
                  excerpt: row.excerpt?.trim() || null,
                },
              ]
            : [],
        ),
      } satisfies MatterBotInbox;
    });

    // A run's end reaches the router's record a moment later: ping again once it should be in.
    const runEnds = Stream.unwrap(
      events
        .latestSequence()
        .pipe(
          Effect.map((afterSequence) => events.stream({ afterSequence, eventType: "run.updated" })),
        ),
    ).pipe(
      Stream.filter(
        ({ event }) =>
          event.type === "run.updated" &&
          Threads.isTerminalRunStatus(event.payload.status) &&
          (event.threadId.startsWith("matter-bot-") || event.threadId.startsWith("matter-topic-")),
      ),
      Stream.flatMap(() =>
        Stream.concat(Stream.succeed(undefined), Stream.fromEffect(Effect.sleep("2 seconds"))),
      ),
      // Card changes and snoozes still reach the reader; it reads again on reconnect anyway.
      Stream.catch(() => Stream.empty),
    );
    const changes = Stream.mergeAll(
      [
        cards.allEvents.pipe(Stream.map(() => undefined)),
        Stream.fromPubSub(local),
        runEnds.pipe(Stream.map(() => undefined)),
      ],
      { concurrency: "unbounded" },
    ).pipe(Stream.map(() => ({ type: "changed" as const })));

    const guard = Effect.fn("MatterBotInbox.guard")(function* <R>(
      scope: typeof AuthOrchestrationReadScope | typeof AuthOrchestrationOperateScope,
      handler: Effect.Effect<ReturnType<typeof json>, never, R>,
    ) {
      yield* authenticate(scope);
      if (!(yield* bots.enabled)) return json({ error: "disabled" }, 404);
      return yield* handler;
    }, catchAuthErrors);

    return Layer.mergeAll(
      HttpRouter.add(
        "GET",
        `${base}/inbox`,
        guard(
          AuthOrchestrationReadScope,
          read.pipe(
            Effect.map((inbox) => json(inbox)),
            Effect.tapError((error) => Effect.logError("Failed to read Matter Bot Inbox", error)),
            Effect.orElseSucceed(() => STORAGE),
          ),
        ),
      ),
      HttpRouter.add(
        "GET",
        `${base}/inbox/events`,
        guard(
          AuthOrchestrationReadScope,
          Effect.succeed(eventStreamResponse(changes, encodeChanged)),
        ),
      ),
      HttpRouter.add(
        "POST",
        `${base}/inbox/snooze`,
        guard(
          AuthOrchestrationOperateScope,
          Effect.gen(function* () {
            const request = yield* readSnooze;
            if (!request) return INVALID_REQUEST;
            if (request.until === null || !Number.isFinite(Date.parse(request.until)))
              yield* sql`DELETE FROM matter_bot_inbox_snoozes WHERE item_key=${request.key}`;
            else
              yield* sql`INSERT INTO matter_bot_inbox_snoozes(item_key,until) VALUES (${request.key},${request.until})
                ON CONFLICT(item_key) DO UPDATE SET until=excluded.until`;
            yield* PubSub.publish(local, undefined);
            return json({ ok: true });
          }).pipe(Effect.orElseSucceed(() => STORAGE)),
        ),
      ),
      HttpRouter.add(
        "POST",
        `${base}/:id/notifications`,
        guard(
          AuthOrchestrationOperateScope,
          Effect.gen(function* () {
            const { id } = yield* HttpRouter.params;
            const request = yield* readNotify;
            if (!request || !id) return INVALID_REQUEST;
            const bot = yield* store.get(id).pipe(Effect.orElseSucceed(() => undefined));
            if (!bot || bot.archivedAt) return json({ error: "not_found" }, 404);
            if (request.level === "all")
              yield* sql`DELETE FROM matter_bot_notify WHERE bot_id=${id}`;
            else
              yield* sql`INSERT INTO matter_bot_notify(bot_id,level) VALUES (${id},${request.level})
                ON CONFLICT(bot_id) DO UPDATE SET level=excluded.level`;
            yield* PubSub.publish(local, undefined);
            return json({ level: request.level });
          }).pipe(Effect.orElseSucceed(() => STORAGE)),
        ),
      ),
    );
  }),
);
