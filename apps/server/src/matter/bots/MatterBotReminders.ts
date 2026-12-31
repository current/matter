import { TurnItemId, type EnvironmentId, type ProjectId } from "@t3tools/contracts/baseSchemas";
import {
  isMatterReminderTime,
  matterBotMainThreadId,
  type MatterBot,
  type MatterBotReminder,
  type MatterBotReminderRequest,
  type MatterBotReminders,
} from "@t3tools/contracts/matterNativeBots";
import { isMatterBotDirectChat } from "@t3tools/contracts/orchestrationV2";
import * as IdAllocator from "@t3tools/provider-core/server/IdAllocator";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { EventSinkV2 } from "../../orchestration-v2/EventSink.ts";
import { ThreadManagementService } from "../../orchestration-v2/ThreadManagementService.ts";
import { TurnItemPositionStoreV2 } from "../../orchestration-v2/TurnItemPositionStore.ts";
import { MatterBotError } from "./MatterBotStore.ts";

interface Due extends MatterBotReminder {
  readonly botId: string;
  readonly projectId: ProjectId;
}

const isBotError = Schema.is(MatterBotError);
const storage = (cause: unknown) => new MatterBotError({ reason: "storage", cause });
const conflict = () => new MatterBotError({ reason: "conflict" });

export const makeReminders = Effect.fn("MatterBotReminders.make")(function* (
  get: (id: string) => Effect.Effect<MatterBot, MatterBotError>,
) {
  const sql = yield* SqlClient.SqlClient;
  const threads = yield* ThreadManagementService;
  const sink = yield* EventSinkV2;
  const main = Effect.fn("MatterBotReminders.main")(function* (botId: string) {
    const bot = yield* get(botId);
    const threadId = matterBotMainThreadId(botId);
    if (bot.mainThreadId !== threadId || bot.archivedAt !== null) return yield* conflict();
    const thread = yield* threads.getThreadShell(threadId).pipe(Effect.mapError(storage));
    if (
      !thread ||
      thread.id !== threadId ||
      !isMatterBotDirectChat(thread, threadId) ||
      thread.handoff?.state === "departing" ||
      (bot.projectId !== null && bot.projectId !== thread.projectId)
    )
      return yield* conflict();
    return { threadId, projectId: thread.projectId, enabled: bot.enabled };
  });

  const save = Effect.fn("MatterBotReminders.save")(function* (
    botId: string,
    projectId: ProjectId,
    input: Extract<MatterBotReminderRequest, { action: "save" }>,
  ) {
    const { id, text, dueAt, expectedRevision } = input;
    const due = Date.parse(dueAt);
    if (
      !isMatterReminderTime(dueAt) ||
      due <= (yield* Clock.currentTimeMillis) ||
      text.includes("\0") ||
      !text.isWellFormed()
    )
      return yield* new MatterBotError({ reason: "invalid_request" });

    const [existing] = yield* sql<{
      revision: number;
      text: string | null;
      due_at: string;
      project_id: string;
    }>`
      SELECT revision,text,due_at,project_id FROM matter_bot_reminders
      WHERE bot_id=${botId} AND id=${id}`;
    if (!existing) {
      if (expectedRevision !== 0) return yield* conflict();
      const [count] = yield* sql<{ n: number }>`SELECT count(*) AS n FROM matter_bot_reminders
        WHERE bot_id=${botId} AND text IS NOT NULL`;
      if (!count || count.n >= 32) return yield* new MatterBotError({ reason: "limit" });
      yield* sql`INSERT INTO matter_bot_reminders(bot_id,id,project_id,revision,text,due_at,check_at)
        VALUES (${botId},${id},${projectId},1,${text},${dueAt},${due})`;
      return;
    }
    if (existing.text === null || existing.project_id !== projectId) return yield* conflict();
    if (
      existing.revision === expectedRevision + 1 &&
      existing.text === text &&
      existing.due_at === dueAt
    )
      return;
    if (existing.revision !== expectedRevision) return yield* conflict();
    yield* sql`UPDATE matter_bot_reminders SET text=${text},due_at=${dueAt},
      check_at=${due},revision=revision+1 WHERE bot_id=${botId} AND id=${id}`;
  });

  // Startup checks once. After that a save can bring the next check forward.
  let wakeAt = 0;
  const IDLE_RECHECK_MS = 10 * 60_000;
  const request = Effect.fn("MatterBotReminders.request")(function* (
    environmentId: EnvironmentId,
    botId: string,
    input?: MatterBotReminderRequest,
  ) {
    if (input && environmentId !== input.environmentId) return yield* conflict();
    const apply = Effect.gen(function* () {
      const { threadId, projectId, enabled } = yield* main(botId);
      if (input?.action === "cancel") {
        const cancelled = yield* sql`UPDATE matter_bot_reminders SET text=NULL,check_at=NULL
          WHERE bot_id=${botId} AND id=${input.id} AND revision=${input.expectedRevision}
            AND text IS NOT NULL RETURNING id`;
        if (!cancelled.length) return yield* conflict();
      } else if (input) {
        if (!enabled) return yield* conflict();
        yield* save(botId, projectId, input);
      }
      const pending = yield* sql<MatterBotReminder>`
        SELECT id,revision,text,due_at AS dueAt FROM matter_bot_reminders
        WHERE bot_id=${botId} AND text IS NOT NULL ORDER BY due_at,id`;
      return { environmentId, botId, mainThreadId: threadId, pending } satisfies MatterBotReminders;
    });
    const write = sql.withTransaction(apply).pipe(
      Effect.ensuring(
        Effect.sync(() => {
          wakeAt = 0;
        }),
      ),
    );
    return yield* (input ? write : apply).pipe(
      Effect.mapError((e) => (isBotError(e) ? e : storage(e))),
    );
  });

  const post = Effect.fn("MatterBotReminders.post")(function* (row: Due) {
    const { id, botId, projectId, dueAt, revision, text } = row;
    const threadId = matterBotMainThreadId(botId);
    const turnItemId = TurnItemId.make(`matter-reminder-${botId}-${id}`);
    const positions = yield* TurnItemPositionStoreV2;
    const ids = yield* IdAllocator.IdAllocatorV2;
    const now = yield* DateTime.now;
    // Claim the exact revision inside the event transaction. A failed append leaves it pending.
    const claim = Effect.gen(function* () {
      const target = yield* main(botId);
      if (!target.enabled || target.projectId !== projectId) return false;
      const claimed = yield* sql`UPDATE matter_bot_reminders SET text=NULL,check_at=NULL
        WHERE bot_id=${botId} AND id=${id} AND revision=${revision} AND project_id=${projectId}
          AND check_at<=${yield* Clock.currentTimeMillis} AND due_at=${dueAt} AND text=${text} RETURNING id`;
      if (!claimed.length) return false;
      // A runless item normally sorts before the first run. Append to the visible tail without
      // tying the notice to a provider turn, including when a later turn is queued.
      const [tail] = yield* sql<{ ordinal: number }>`
        SELECT ordinal FROM orchestration_v2_projection_runs WHERE thread_id=${threadId}
          AND status NOT IN ('queued','rolled_back')
          AND (status<>'cancelled' OR json_extract(payload_json,'$.startedAt') IS NOT NULL)
        ORDER BY ordinal DESC LIMIT 1`;
      if (tail)
        yield* positions.allocate({ threadId, turnItemId, runId: null, runOrdinal: tail.ordinal });
      return true;
    }).pipe(
      Effect.catchTags({
        MatterBotError: (e) => (e.reason === "storage" ? Effect.fail(e) : Effect.succeed(false)),
      }),
      Effect.orDie,
    );
    const events = yield* sink.write({
      onlyIf: claim,
      events: [
        {
          id: yield* ids.allocate.event({ threadId }),
          threadId,
          occurredAt: now,
          type: "turn-item.updated",
          payload: {
            id: turnItemId,
            threadId,
            runId: null,
            nodeId: null,
            providerThreadId: null,
            providerTurnId: null,
            nativeItemRef: null,
            parentItemId: null,
            ordinal: 0,
            status: "completed",
            title: null,
            startedAt: now,
            completedAt: now,
            updatedAt: now,
            type: "system_notice",
            level: "info",
            reminderDueAt: dueAt,
            message: text,
          },
        },
      ],
    });
    return events.length > 0;
  });

  // The scheduler ticks every 5 s; a tick before the next known due time stays untraced.
  const runDue = () =>
    Effect.flatMap(Clock.currentTimeMillis, (now) => (now < wakeAt ? Effect.void : readDue(now)));
  const readDue = Effect.fn("MatterBotReminders.runDue")(function* (now: number) {
    // Every write here resets wakeAt, so this is only a backstop for an empty or far-off table.
    wakeAt = now + IDLE_RECHECK_MS;
    const batch = yield* sql<Due & { checkAt: number }>`
      SELECT id,bot_id AS botId, project_id AS projectId,revision,due_at AS dueAt,text,check_at AS checkAt
      FROM matter_bot_reminders WHERE check_at IS NOT NULL ORDER BY check_at LIMIT 16`;
    for (const row of batch) {
      if (row.checkAt > now) {
        wakeAt = Math.min(wakeAt, row.checkAt);
        return;
      }
      const delivered = yield* post(row).pipe(
        Effect.catchCause((cause) =>
          Cause.hasInterruptsOnly(cause)
            ? Effect.interrupt
            : Effect.logWarning("Failed to post a bot reminder").pipe(Effect.as(false)),
        ),
      );
      if (!delivered) {
        // Keep an unavailable bot from blocking due work for others.
        const next = now + 30_000;
        yield* sql`UPDATE matter_bot_reminders SET check_at=${next}
          WHERE bot_id=${row.botId} AND id=${row.id} AND revision=${row.revision} AND check_at<=${now}`;
        wakeAt = Math.min(wakeAt, next);
      }
    }
    if (batch.length === 16) wakeAt = 0;
  });
  return { request, runDue };
});
