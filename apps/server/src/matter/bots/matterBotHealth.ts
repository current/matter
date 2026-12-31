import type { MatterBot, MatterBotHealth } from "@t3tools/contracts/matterNativeBots";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import type * as SqlClient from "effect/sql/SqlClient";
import { ownedThreads } from "./matterBotRecall.ts";
import { MatterBotError } from "./MatterBotStore.ts";

export const turnsOn = (sql: SqlClient.SqlClient, bot: string, day: string) =>
  sql<{
    n: number;
  }>`SELECT COUNT(*) AS n FROM matter_bot_turns WHERE bot_id=${bot} AND day=${day}`.pipe(
    Effect.map((rows) => rows[0]!.n),
  );

export const readHealth = Effect.fn("MatterBotHealth.read")(
  function* (sql: SqlClient.SqlClient, bot: MatterBot) {
    const now = yield* DateTime.now;
    const iso = DateTime.formatIso(now);
    const cutoff = DateTime.formatIso(DateTime.subtract(now, { hours: 24 }));
    const family = ownedThreads(sql, bot.mainThreadId);
    const runs = sql`FROM orchestration_v2_projection_runs WHERE thread_id IN (${family}) AND status != 'queued'
    AND NOT (status='cancelled' AND COALESCE(json_extract(payload_json,'$.voiceHold'),0)=1)`;
    const [last] = yield* sql<{
      at: string;
      outcome: string;
    }>`SELECT COALESCE(completed_at, requested_at) AS at,status AS outcome ${runs}
    ORDER BY requested_at DESC,run_id DESC LIMIT 1`;
    const [failed] = yield* sql<{
      n: number;
    }>`SELECT COUNT(*) AS n ${runs} AND status='failed' AND completed_at BETWEEN ${cutoff} AND ${iso}`;
    const routines = yield* sql<{
      id: string;
      title: string;
      enabled: number;
      resume: string | null;
    }>`SELECT t.task_id AS id,t.title,t.enabled,
    p.resume FROM matter_bot_routines r JOIN scheduled_tasks t ON t.task_id=r.task_id
    LEFT JOIN matter_bot_usage_parks p ON p.task_id=t.task_id AND p.resume=t.next_run_at AND t.enabled=1
    WHERE r.bot_id=${bot.id} ORDER BY t.title,t.task_id`;
    const turns = yield* turnsOn(sql, bot.id, iso.slice(0, 10));
    return {
      botId: bot.id,
      name: bot.name,
      lastRun: last ?? null,
      failures24h: failed!.n,
      turns,
      cap: bot.usageCap,
      parked: routines.flatMap((r) =>
        r.resume ? [{ id: r.id, title: r.title, resume: r.resume }] : [],
      ),
      suggestions: [
        ...(bot.usageCap !== null && turns >= bot.usageCap ? [{ kind: "cap" as const }] : []),
        ...routines
          .filter((r) => !r.enabled)
          .map((r) => ({ kind: "routine" as const, id: r.id, title: r.title })),
      ],
    } satisfies MatterBotHealth;
  },
  Effect.mapError((cause) => new MatterBotError({ reason: "storage", cause })),
);
