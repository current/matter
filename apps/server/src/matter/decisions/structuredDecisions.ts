import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import { RuntimeRequestId, PlanId } from "@t3tools/contracts/baseSchemas";
import type { MatterDecision } from "@t3tools/contracts/matterDecisions";
import {
  isListedThreadLineage,
  matterBotFamilyBotId,
  OrchestrationV2TurnItemJson,
  OrchestrationV2AppThreadJson,
  type OrchestrationV2AppThread,
} from "@t3tools/contracts/orchestrationV2";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import { digest } from "./decisionGuard.ts";

function planSteps(markdown: string) {
  const lines = markdown.replace(/^```[^]*?^```.*$/gm, "").split("\n");
  const collect = (pattern: RegExp) =>
    lines.flatMap((line) => {
      const text = pattern
        .exec(line)?.[1]
        ?.replace(/\[([ xX])\]\s*|[*_`]/g, "")
        .trim();
      return text ? [text.slice(0, 110)] : [];
    });
  const numbered = collect(/^ {0,3}\d+[.)]\s+(.+)/);
  const bullets = numbered.length ? numbered : collect(/^ {0,3}[-*+]\s+(.+)/);
  const steps = bullets.length ? bullets : collect(/^#{2,4}\s+(.+)/);
  return { steps: steps.slice(0, 5), totalSteps: steps.length };
}

export function card(
  thread: OrchestrationV2AppThread,
  source: MatterDecision["source"],
  anchor: string,
  revision: string,
  at: string,
  headline: string,
  detail = "",
): MatterDecision {
  return {
    id: digest(thread.id, source.kind, anchor),
    source,
    sourceAnchor: anchor,
    visualCategory:
      source.kind === "proposed_plan"
        ? "plan"
        : source.kind === "merge_settle"
          ? "pr"
          : source.kind === "approval"
            ? "approval"
            : "question",
    revision,
    rootThreadId: isListedThreadLineage(thread.lineage) ? thread.id : thread.lineage.rootThreadId,
    targetThreadId: thread.id,
    projectId: thread.projectId,
    createdAt: at,
    updatedAt: at,
    headline: headline.slice(0, 60),
    contextLine: detail.slice(0, 110),
    sourceExcerpt: detail,
    options: [],
    selectionMode: "freeform",
    freeformAllowed: false,
    urgency: source.kind === "merge_settle" ? "optional" : "blocking",
    snoozedUntil: null,
    dismissed: false,
    pendingDispatch: null,
    failedDraft: null,
    allowedActions: ["merge_settle", "failed_run", "orchestrate_wait"].includes(source.kind)
      ? ["open", "snooze", "dismiss"]
      : ["open", "snooze"],
  };
}
type Row = {
  thread_id: string;
  kind:
    | "user_input"
    | "approval"
    | "proposed_plan"
    | "secret_request"
    | "link_request"
    | "orchestrate_wait"
    | "merge_settle"
    | "failed_run";
  anchor: string;
  at: string;
  detail: string | null;
  request: string | null;
  live: number;
  run_status: string | null;
};
const decode = Schema.decodeUnknownOption(Schema.fromJsonString(OrchestrationV2TurnItemJson));
const RECOMMENDED_LABEL = /^(?:\(recommended\)\s+(.+?)|(.+?)\s*\(recommended\))$/i;

function structuredOption(
  option: { readonly label: string; readonly value?: string | undefined },
  index: number,
): MatterDecision["options"][number] {
  const match = RECOMMENDED_LABEL.exec(option.label.trim());
  const label = (match?.[1] ?? match?.[2])?.trim();
  const replyText = option.value ?? option.label;
  return label
    ? { id: String(index), label, replyText, recommended: true }
    : { id: String(index), label: option.label, replyText };
}

// Do not select private request payloads. Only the secure timeline card can display their fields.
export const structuredQuery = (sql: SqlClient.SqlClient) => sql<Row>`
 SELECT q.thread_id,CASE WHEN q.kind='user_input' THEN 'user_input' ELSE 'approval' END kind,
 COALESCE(i.turn_item_id,q.runtime_request_id) anchor,q.created_at at,
 CASE WHEN i.type IN ('user_input_request','approval_request') THEN i.payload_json END detail,q.runtime_request_id request,
 json_extract(q.payload_json,'$.responseCapability.type') IN ('live','message') live, r.status run_status
 FROM orchestration_v2_projection_runtime_requests q
 LEFT JOIN orchestration_v2_projection_nodes n ON n.node_id=q.node_id
 LEFT JOIN orchestration_v2_projection_runs r ON r.run_id=n.run_id
 LEFT JOIN orchestration_v2_projection_turn_items i ON i.thread_id=q.thread_id AND (n.run_id IS NULL OR i.run_id=n.run_id)
 AND i.type IN ('user_input_request','approval_request') AND json_extract(i.payload_json,'$.requestId')=q.runtime_request_id
 WHERE q.status='pending' AND q.kind<>'auth_refresh'
 UNION ALL SELECT i.thread_id,i.type,i.turn_item_id,i.updated_at,NULL,NULL,0,NULL
 FROM orchestration_v2_projection_threads active
 CROSS JOIN orchestration_v2_projection_turn_items i ON i.thread_id=active.thread_id
 CROSS JOIN orchestration_v2_projection_runs r ON r.run_id=i.run_id
 -- Keep the active-item partial index eligible on hosts with long histories.
 WHERE active.archived_at IS NULL AND active.deleted_at IS NULL AND i.status IN ('pending','running','waiting') AND i.status='waiting' AND i.type IN ('secret_request','link_request')
 AND ((i.type='secret_request' AND r.status IN ('preparing','starting','running','waiting')) OR
 (i.type='link_request' AND NOT EXISTS(SELECT 1 FROM orchestration_v2_projection_runs later WHERE later.thread_id=i.thread_id AND later.status='completed' AND later.requested_at>i.updated_at)))
 UNION ALL SELECT p.thread_id,'proposed_plan',i.turn_item_id,i.updated_at,COALESCE(json_extract(p.payload_json,'$.markdown'),json_extract(i.payload_json,'$.markdown')),p.plan_id,0,NULL
 FROM orchestration_v2_projection_plans p CROSS JOIN orchestration_v2_projection_turn_items i ON i.run_id=p.run_id AND i.type='proposed_plan' AND json_extract(i.payload_json,'$.planId')=p.plan_id
 WHERE p.status='active' AND p.kind='proposed_plan' AND i.status='completed'
 AND NOT EXISTS(SELECT 1 FROM orchestration_v2_projection_runs r WHERE r.thread_id=p.thread_id AND r.requested_at>i.updated_at)
 UNION ALL SELECT a.thread_id,'orchestrate_wait',a.message_id,a.updated_at,a.note,NULL,0,NULL FROM matter_orchestrator_asks a JOIN matter_orchestrator_threads o USING(thread_id) WHERE o.enabled=1 AND a.state='waiting_on_user'
 UNION ALL SELECT t.thread_id,'merge_settle',CAST(json_extract(link.value,'$.number') AS TEXT),
 COALESCE(json_extract(link.value,'$.snapshot.mergedAt'),json_extract(link.value,'$.snapshot.updatedAt')),NULL,NULL,0,NULL
 FROM orchestration_v2_projection_threads t JOIN json_each(t.payload_json,'$.pullRequests') link
 WHERE t.deleted_at IS NULL AND t.archived_at IS NULL AND (CASE WHEN json_valid(t.payload_json) THEN json_type(t.payload_json,'$.pullRequests[0]') END) IS NOT NULL
 AND json_extract(link.value,'$.snapshot.state')='merged' AND json_extract(link.value,'$.source')!='stack-dismissed'
 AND julianday(COALESCE(json_extract(link.value,'$.snapshot.mergedAt'),json_extract(link.value,'$.snapshot.updatedAt'))) >= julianday('now','-3 days')
 UNION ALL SELECT t.thread_id,'failed_run',json_extract(r.payload_json,'$.userMessageId'),r.completed_at,NULL,NULL,0,NULL FROM orchestration_v2_projection_threads t
 CROSS JOIN orchestration_v2_projection_runs r ON r.thread_id=t.thread_id
 AND r.ordinal=(SELECT x.ordinal FROM orchestration_v2_projection_runs x WHERE x.thread_id=t.thread_id ORDER BY x.ordinal DESC LIMIT 1)
 WHERE t.archived_at IS NULL AND t.deleted_at IS NULL AND r.status='failed'
 AND r.completed_at>COALESCE(json_extract(t.payload_json,'$.lastVisitedAt'),'')`;

const decodeThread = Schema.decodeUnknownOption(
  Schema.fromJsonString(OrchestrationV2AppThreadJson),
);
const encodeIds = Schema.encodeSync(Schema.fromJsonString(Schema.Array(Schema.String)));
const decisionThreads = Effect.fn("DecisionInbox.threads")(function* (
  sql: SqlClient.SqlClient,
  ids: readonly string[],
) {
  const threads = new Map<string, OrchestrationV2AppThread>();
  if (!ids.length) return threads;
  const rows = yield* sql<{
    payload_json: string;
  }>`SELECT payload_json FROM orchestration_v2_projection_threads
    WHERE thread_id IN (SELECT value FROM json_each(${encodeIds([...new Set(ids)])}))`;
  for (const row of rows) {
    const result = decodeThread(row.payload_json);
    if (result._tag === "Some") threads.set(result.value.id, result.value);
  }
  return threads;
});

export const structuredDecisions = Effect.fn("DecisionInbox.structured")(function* (
  sql: SqlClient.SqlClient,
  find: (ids: readonly string[]) => ReturnType<typeof decisionThreads> = (ids) =>
    decisionThreads(sql, ids),
) {
  const rows = yield* structuredQuery(sql).pipe(NodeSqliteClient.readOnly);
  const threads = yield* find(rows.map((row) => row.thread_id));
  const parents = yield* find(
    [...threads.values()].flatMap(({ lineage }) =>
      isListedThreadLineage(lineage) || threads.has(lineage.rootThreadId)
        ? []
        : [lineage.rootThreadId],
    ),
  );
  const result: MatterDecision[] = [];
  for (const row of rows) {
    const thread = threads.get(row.thread_id);
    if (
      !thread ||
      thread.deletedAt ||
      thread.archivedAt ||
      thread.settledOverride === "settled" ||
      matterBotFamilyBotId(thread) ||
      thread.lineage.sideChat ||
      thread.lineage.workflowStep ||
      !row.anchor
    )
      continue;
    if (!isListedThreadLineage(thread.lineage)) {
      if (
        row.run_status &&
        !["preparing", "starting", "running", "waiting"].includes(row.run_status)
      )
        continue;
      const parent =
        threads.get(thread.lineage.rootThreadId) ?? parents.get(thread.lineage.rootThreadId);
      if (!parent || parent.archivedAt || parent.deletedAt || parent.settledOverride === "settled")
        continue;
    }
    const revision = digest(row.anchor, row.at, row.detail ?? "");
    const { kind } = row;
    if (kind === "user_input" || kind === "approval") {
      if (!row.request) continue;
      const requestId = RuntimeRequestId.make(row.request);
      const base = card(
        thread,
        { kind, requestId },
        row.anchor,
        revision,
        row.at,
        kind === "approval" ? "Approval required" : "Question",
      );
      const item = row.detail ? decode(row.detail) : null;
      if (kind === "approval" && item?._tag === "Some" && item.value.type === "approval_request") {
        const { prompt, appName, requestKind, fullAccessOverride } = item.value;
        const command = prompt?.trim() || appName || requestKind;
        result.push({
          ...base,
          approvalPreview: {
            commandOrTool: command.slice(0, 180),
            ...(appName && command !== appName ? { target: appName } : {}),
            ...(fullAccessOverride ? { risk: "elevated" as const } : {}),
          },
        });
        continue;
      }
      const questions =
        item?._tag === "Some" && item.value.type === "user_input_request"
          ? item.value.questions
          : [];
      const q = questions[0];
      if (
        q &&
        questions.length === 1 &&
        !q.multiSelect &&
        row.live &&
        !q.options.some((o) => o.preview)
      ) {
        result.push({
          ...base,
          source: { kind: "user_input", requestId, questionId: q.id },
          headline: q.question.slice(0, 60),
          contextLine: q.header.slice(0, 110),
          sourceExcerpt: [
            q.question,
            ...q.options.map((o) => o.label + " · " + o.description),
          ].join("\n"),
          selectionMode: "single",
          freeformAllowed: q.allowCustomAnswer !== false,
          options: q.options.map(structuredOption),
          allowedActions: ["answer", "open", "snooze"],
        });
      } else result.push(base);
    } else {
      const title = {
        secret_request: "Private input needed",
        link_request: "Link machine",
        failed_run: "Run failed",
        merge_settle: "Merged pull request",
        proposed_plan: "Review plan",
        orchestrate_wait: "Decision needed",
      }[kind];
      const base = card(thread, { kind }, row.anchor, revision, row.at, title, row.detail ?? "");
      result.push(
        kind === "proposed_plan" && row.request && row.detail
          ? {
              ...base,
              planPreview: { planId: PlanId.make(row.request), ...planSteps(row.detail) },
            }
          : base,
      );
    }
  }
  return result;
});
