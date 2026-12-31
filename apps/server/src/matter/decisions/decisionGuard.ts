// oxlint-disable-next-line effecttsgo/node-builtin-import -- synchronous content keys shared by projection reads and the write transaction
import * as NodeCrypto from "node:crypto";
import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";

export const digest = (...parts: string[]) =>
  NodeCrypto.createHash("sha256").update(JSON.stringify(parts)).digest("hex");
export interface DecisionGuard {
  runId: string;
  revision: string;
  commandId: string;
}
export const decisionGuard = Context.Reference<DecisionGuard | null>("matter/decisionGuard", {
  defaultValue: () => null,
});

const encodeTargets = Schema.encodeSync(
  Schema.fromJsonString(Schema.Array(Schema.Struct({ thread: Schema.String, run: Schema.String }))),
);
type Target = { thread: ThreadId; run: string };
export const currentSources = Effect.fn("DecisionInbox.currentSources")(function* (
  sql: SqlClient.SqlClient,
  targets: readonly Target[],
) {
  if (!targets.length) return [];
  const rows = yield* sql<{
    thread: string;
    run: string;
    item: string;
    text: string;
    message: string;
    updated: string;
    last_user: string;
  }>`
 SELECT t.thread_id thread, r.run_id run, i.turn_item_id item,json_extract(i.payload_json,'$.text') text,json_extract(i.payload_json,'$.messageId') message,i.updated_at updated,
 (SELECT message_id FROM orchestration_v2_projection_messages WHERE thread_id=t.thread_id AND role='user' ORDER BY created_at DESC,message_id DESC LIMIT 1) last_user
 FROM json_each(${encodeTargets(targets)}) target
 CROSS JOIN orchestration_v2_projection_threads t ON t.thread_id=json_extract(target.value,'$.thread')
 CROSS JOIN orchestration_v2_projection_runs r ON r.thread_id=t.thread_id AND r.run_id=json_extract(target.value,'$.run')
 JOIN orchestration_v2_projection_turn_items i ON i.run_id=r.run_id AND i.thread_id=t.thread_id
 WHERE t.deleted_at IS NULL AND t.archived_at IS NULL
 AND json_extract(t.payload_json,'$.settledOverride') IS NOT 'settled'
 AND json_extract(t.payload_json,'$.lineage.parentThreadId') IS NULL
 AND r.status='completed' AND json_extract(r.payload_json,'$.unattended') IS NOT 1
 AND NOT EXISTS(SELECT 1 FROM orchestration_v2_projection_runs x WHERE x.thread_id=t.thread_id AND (x.ordinal>r.ordinal OR (x.run_id<>r.run_id AND x.status IN ('queued','preparing','starting','running','waiting'))))
 AND NOT EXISTS(SELECT 1 FROM orchestration_v2_projection_messages m WHERE m.thread_id=t.thread_id AND m.role='user' AND (m.created_at>COALESCE(r.completed_at,i.updated_at) OR (m.message_id=json_extract(r.payload_json,'$.userMessageId') AND (json_extract(m.payload_json,'$.scheduledTaskId') IS NOT NULL OR json_extract(m.payload_json,'$.idleCompaction') IS NOT NULL OR json_extract(m.payload_json,'$.workflowScript')=1))))
 AND NOT EXISTS(SELECT 1 FROM orchestration_v2_projection_runtime_requests WHERE thread_id=t.thread_id AND status='pending')
 AND NOT EXISTS(SELECT 1 FROM orchestration_v2_projection_plans WHERE thread_id=t.thread_id AND kind='proposed_plan' AND status='active')
 AND NOT EXISTS(SELECT 1 FROM orchestration_v2_projection_turn_items b
 JOIN orchestration_v2_projection_threads child ON child.thread_id=b.thread_id
 WHERE b.status IN ('pending','running','waiting') AND b.type IN ('secret_request','link_request')
 AND child.deleted_at IS NULL AND child.archived_at IS NULL
 AND (b.thread_id=t.thread_id OR json_extract(child.payload_json,'$.lineage.rootThreadId')=t.thread_id OR json_extract(child.payload_json,'$.lineage.parentThreadId')=t.thread_id))
 AND i.turn_item_id=(SELECT a.turn_item_id FROM orchestration_v2_projection_turn_items a
 WHERE a.run_id=r.run_id AND a.thread_id=t.thread_id
 AND a.type='assistant_message' AND a.parent_item_id IS NULL AND json_extract(a.payload_json,'$.delivery') IS NULL
 AND COALESCE(json_extract(a.payload_json,'$.phase'),'final_answer')='final_answer'
 AND a.status='completed' AND json_extract(a.payload_json,'$.streaming')=0
 ORDER BY json_extract(a.payload_json,'$.phase') IS NOT NULL DESC,a.ordinal DESC LIMIT 1)`;
  return rows.flatMap((row) =>
    row.text
      ? [{ ...row, revision: digest(row.thread, row.run, row.item, row.text, row.last_user ?? "") }]
      : [],
  );
});

// Read on the writer inside commitCommand too. A visit/title change must not invalidate an answer.
export const currentSource = Effect.fn("DecisionInbox.currentSource")(function* (
  sql: SqlClient.SqlClient,
  thread: ThreadId,
  run: string,
) {
  const [row] = yield* currentSources(sql, [{ thread, run }]);
  return row ?? null;
});
