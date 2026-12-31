import { IsoDateTime, TrimmedNonEmptyString, type ThreadId } from "@t3tools/contracts/baseSchemas";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import { MatterBotError } from "./MatterBotStore.ts";
import { maskMemoryCredentials } from "./memory/credentials.ts";

const query = TrimmedNonEmptyString.check(Schema.isMaxLength(256));
const limit = Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 30 })));
const date = Schema.optionalKey(
  Schema.Union([IsoDateTime, Schema.String.check(Schema.isPattern(/^\d{4}-\d\d-\d\d$/))]),
);
export const SearchHistory = Schema.Struct({
  query: Schema.optionalKey(query),
  queries: Schema.optionalKey(
    Schema.Array(query).check(Schema.isMinLength(1), Schema.isMaxLength(4)),
  ),
  scope: Schema.optionalKey(Schema.Literals(["this_chat", "my_chats"])),
  before: date,
  after: date,
  limit,
}).check(
  Schema.makeFilter(
    (input) => !!input.query !== !!input.queries || "Supply either query or queries.",
  ),
);
export const ReadHistory = Schema.Struct({
  messageId: TrimmedNonEmptyString,
  threadId: Schema.optionalKey(TrimmedNonEmptyString),
  limit,
});
export const HistoryMessage = Schema.Struct({
  threadId: Schema.String,
  messageId: Schema.String,
  role: Schema.Literals(["user", "assistant"]),
  createdAt: Schema.String,
  text: Schema.String,
});
export type HistoryRequest = typeof SearchHistory.Type | typeof ReadHistory.Type;

export const botHistory = Effect.fn("MatterBot.history")(function* (
  sql: SqlClient.SqlClient,
  botId: string,
  threads: readonly ThreadId[],
  input: HistoryRequest,
) {
  const read = "messageId" in input;
  const count = input.limit ?? (read ? 9 : 12);
  const where = [
    sql.in("m.thread_id", threads),
    sql`m.streaming=0 AND m.role IN ('user','assistant') AND r.status='completed'
      AND json_extract(r.payload_json,'$.channelOrigin') IS NULL
      AND json_extract(r.payload_json,'$.botPeer') IS NULL
      AND json_extract(m.payload_json,'$.hidden') IS NOT 1
      AND json_extract(m.payload_json,'$.notification') IS NULL
      AND (m.role='assistant' OR json_extract(m.payload_json,'$.createdBy')='user')
      AND NOT EXISTS (SELECT 1 FROM matter_bot_sources s WHERE s.bot=${botId} AND s.source='message/'||m.message_id AND s.forgotten=1)`,
  ];
  const text = sql`json_extract(m.payload_json,'$.text')`;
  if (!read) {
    if (input.before) where.push(sql`julianday(m.created_at)<julianday(${input.before})`);
    if (input.after) where.push(sql`julianday(m.created_at)>=julianday(${input.after})`);
    const variants = input.queries ?? (input.query ? [input.query] : []);
    if (!variants.length) return yield* new MatterBotError({ reason: "invalid_request" });
    const terms = variants.map((q) => q.trim().split(/\s+/));
    if (terms.some((words) => words.length > 16))
      return yield* new MatterBotError({ reason: "invalid_request" });
    where.push(
      sql.or(
        terms.map((words) =>
          sql.and(words.map((word) => sql`instr(lower(${text}),lower(${word}))>0`)),
        ),
      ),
    );
  }
  const messages = sql`SELECT m.thread_id AS threadId,m.message_id AS messageId,m.role,
      m.created_at AS createdAt,substr(${text},1,${read ? 4000 : 600}) AS text
    FROM orchestration_v2_projection_messages m JOIN orchestration_v2_projection_runs r
      ON r.run_id=m.run_id AND r.thread_id=m.thread_id WHERE ${sql.and(where)}`;
  const rows = read
    ? sql<typeof HistoryMessage.Type>`WITH visible AS NOT MATERIALIZED (${messages}),
        anchor AS (SELECT createdAt,messageId FROM visible WHERE messageId=${input.messageId}),
        older AS (SELECT * FROM visible WHERE (createdAt,messageId)<(SELECT * FROM anchor)
          ORDER BY createdAt DESC,messageId DESC LIMIT ${Math.floor(count / 2)}),
        newer AS (SELECT * FROM visible WHERE (createdAt,messageId)>=(SELECT * FROM anchor)
          ORDER BY createdAt,messageId LIMIT ${Math.ceil(count / 2)})
        SELECT * FROM older UNION ALL SELECT * FROM newer ORDER BY createdAt,messageId`
    : sql<
        typeof HistoryMessage.Type
      >`${messages} ORDER BY createdAt DESC,messageId DESC LIMIT ${count}`;
  return (yield* rows.pipe(
    Effect.mapError((cause) => new MatterBotError({ reason: "storage", cause })),
  )).map((row) => ({ ...row, text: maskMemoryCredentials(row.text) }));
});
