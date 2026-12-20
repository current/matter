import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schedule from "effect/Schedule";
import * as HttpClient from "effect/http/HttpClient";
import * as SqlClient from "effect/sql/SqlClient";
import * as Statement from "effect/sql/Statement";

import { MANAGED_ENDPOINT_KEY_PATTERN } from "../deploymentConfig.ts";
import * as HookInbox from "../hooks/HookInbox.ts";
import * as Store from "../hooks/HookInboxStore.ts";
import * as Upstream from "../hooks/upstream.ts";

// The store owns one endpoint's tables, indexes and triggers. Namespace only SQL identifiers,
// leaving bound values (including opaque tokens and bodies) untouched.
const forEndpoint =
  (key: string): Statement.Transformer =>
  (statement, sql) => {
    if (!MANAGED_ENDPOINT_KEY_PATTERN.test(key)) return Effect.die("Invalid hook endpoint key");
    const [query, params] = statement.compile();
    return Effect.succeed(
      sql.unsafe(
        query.replaceAll(/\bheld_hooks\b|\bheld_hooks_/gu, (prefix) => `inbox_${key}_${prefix}`),
        params,
      ),
    );
  };

const deliver = (baseUrl: string, hook: Store.HeldHook) =>
  Upstream.sendUpstream(baseUrl, hook).pipe(
    Effect.catch(() => Effect.succeedNone),
    Effect.map((result): Store.DeliveryOutcome => {
      if (Option.isNone(result)) return "unreachable";
      const { status } = result.value;
      if ([502, 503, 504, Upstream.TUNNEL_OFFLINE_STATUS].includes(status)) return "unreachable";
      return status === 429 || status === 500 ? "busy" : "delivered";
    }),
  );

export const make = Effect.fn("LocalHookInbox.make")(function* (directory: string) {
  const path = yield* Path.Path;
  const http = yield* HttpClient.HttpClient;
  const context = yield* Layer.build(
    NodeSqliteClient.layer({
      filename: path.join(directory, "hook-inbox.sqlite"),
      pragmas: ["PRAGMA journal_mode = WAL"],
    }),
  );
  const sql = yield* SqlClient.SqlClient.pipe(Effect.provide(context));
  yield* sql`CREATE TABLE IF NOT EXISTS inbox_schedule (
    endpoint TEXT PRIMARY KEY, due INTEGER, revision INTEGER NOT NULL DEFAULT 0
  )`;

  const update = <A, E>(
    operation: HookInbox.HookInboxError["operation"],
    endpointKey: string,
    action: Effect.Effect<A, E, SqlClient.SqlClient>,
  ) =>
    sql.withTransaction(action).pipe(
      Effect.provideService(Statement.CurrentTransformer, forEndpoint(endpointKey)),
      Effect.provide(context),
      Effect.mapError((cause) => new HookInbox.HookInboxError({ operation, endpointKey, cause })),
    );
  const exists = (key: string) =>
    sql`SELECT 1 FROM inbox_schedule WHERE endpoint = ${key}`.pipe(
      Effect.map((rows) => rows.length > 0),
    );
  const service = HookInbox.HookInbox.of({
    hold: Effect.fn("LocalHookInbox.hold")(({ endpointKey, baseUrl, hook }) =>
      update(
        "hold",
        endpointKey,
        Effect.gen(function* () {
          if (!(yield* exists(endpointKey))) yield* Store.migrate;
          const due = yield* Store.hold(hook, baseUrl);
          if (due === null) return false;
          yield* sql`INSERT INTO inbox_schedule (endpoint, due) VALUES (${endpointKey}, ${due})
        ON CONFLICT(endpoint) DO UPDATE SET due = min(coalesce(due, excluded.due), excluded.due),
        revision = revision + 1`;
          return true;
        }),
      ),
    ),
    wake: Effect.fn("LocalHookInbox.wake")(({ endpointKey, baseUrl }) =>
      update(
        "wake",
        endpointKey,
        Effect.gen(function* () {
          if (!(yield* exists(endpointKey)) || !(yield* Store.wake(baseUrl))) return false;
          yield* sql`UPDATE inbox_schedule SET due = 0, revision = revision + 1 WHERE endpoint = ${endpointKey}`;
          return true;
        }),
      ),
    ),
    clear: Effect.fn("LocalHookInbox.clear")(({ endpointKey }) =>
      update(
        "clear",
        endpointKey,
        Effect.gen(function* () {
          if (!(yield* exists(endpointKey))) return;
          yield* Store.clear;
          yield* sql`UPDATE inbox_schedule SET due = NULL, revision = revision + 1 WHERE endpoint = ${endpointKey}`;
        }),
      ),
    ),
  });

  const drain = Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis;
    const pending = yield* sql<{ endpoint: string; revision: number }>`
      SELECT endpoint, revision FROM inbox_schedule WHERE due <= ${now} ORDER BY due`;
    yield* Effect.forEach(
      pending,
      ({ endpoint, revision }) =>
        Effect.gen(function* () {
          const next = yield* Store.deliverDue(deliver).pipe(
            Effect.provideService(Statement.CurrentTransformer, forEndpoint(endpoint)),
            Effect.provideService(HttpClient.HttpClient, http),
            Effect.provide(context),
            Effect.catchCause((cause) =>
              Cause.hasInterrupts(cause)
                ? Effect.interrupt
                : Effect.logWarning("Held webhook delivery failed").pipe(Effect.as(now + 60_000)),
            ),
          );
          // A concurrent hold, wake or clear takes precedence over this delivery's backoff.
          yield* sql`UPDATE inbox_schedule SET due = ${next} WHERE endpoint = ${endpoint} AND revision = ${revision}`;
        }),
      { concurrency: 4, discard: true },
    );
  });
  return { service, drain };
});

export const layer = (directory: string) =>
  Layer.effect(
    HookInbox.HookInbox,
    Effect.gen(function* () {
      const inbox = yield* make(directory);
      yield* inbox.drain.pipe(
        Effect.catch(() => Effect.logWarning("Could not read the local hook inbox")),
        Effect.repeat(Schedule.spaced("1 second")),
        Effect.forkScoped,
      );
      return inbox.service;
    }),
  );
