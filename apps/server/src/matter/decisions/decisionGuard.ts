// oxlint-disable-next-line effecttsgo/node-builtin-import -- synchronous content keys shared by projection reads and the write transaction
import * as NodeCrypto from "node:crypto";
import type { ThreadId } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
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

// Read on the writer inside commitCommand too. A visit/title change must not invalidate an answer.
export const currentSource = Effect.fn("DecisionInbox.currentSource")(function* (
  sql: SqlClient.SqlClient,
  thread: ThreadId,
  run: string,
) {
  const [row] = yield* sql<{
    item: string;
    text: string;
    message: string;
    updated: string;
    last_user: string;
  }>`
 SELECT i.turn_item_id item,json_extract(i.payload_json,'$.text') text,json_extract(i.payload_json,'$.messageId') message,i.updated_at updated,
 (SELECT message_id FROM orchestration_v2_projection_messages WHERE thread_id=t.thread_id AND role='user' ORDER BY created_at DESC,message_id DESC LIMIT 1) last_user
 FROM orchestration_v2_projection_threads t JOIN orchestration_v2_projection_runs r USING(thread_id)
 JOIN orchestration_v2_projection_turn_items i ON i.run_id=r.run_id AND i.thread_id=t.thread_id
 WHERE t.thread_id=${thread} AND r.run_id=${run} AND t.deleted_at IS NULL AND t.archived_at IS NULL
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
 AND i.type='assistant_message' AND i.parent_item_id IS NULL AND json_extract(i.payload_json,'$.delivery') IS NULL
 AND COALESCE(json_extract(i.payload_json,'$.phase'),'final_answer')='final_answer'
 AND i.status='completed' AND json_extract(i.payload_json,'$.streaming')=0
 ORDER BY json_extract(i.payload_json,'$.phase') IS NOT NULL DESC,i.ordinal DESC LIMIT 1`;
  return row?.text
    ? { ...row, revision: digest(thread, run, row.item, row.text, row.last_user ?? "") }
    : null;
});
