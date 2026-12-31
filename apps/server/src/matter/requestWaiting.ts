import { RuntimeRequestId, ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  isListedThreadLineage,
  type OrchestrationV2ThreadShell,
} from "@t3tools/contracts/orchestrationV2";
import * as Effect from "effect/Effect";
import type * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";

// The one rule for what a chat waits on the user for. A bot's Talk refuses spoken words by it
// before a send (MatterBotService), again as the send commits (EventSink), and a linked
// environment answers by it for a task delegated there (t3_thread_read's `requestWaiting`).

/** A request that waits on the user, and the chat that asks. */
export interface WaitingRequest {
  readonly kind: "approval" | "question";
  readonly requestId: RuntimeRequestId;
  readonly threadId: ThreadId;
}

type Shell = Pick<
  OrchestrationV2ThreadShell,
  "id" | "lineage" | "pendingRuntimeRequest" | "activityRunStatus" | "status"
>;

const LIVE_RUN = ["preparing", "starting", "running", "waiting"];

/** The run a thread works in right now; older shells omit the field, so its status stands in. */
const runIsLive = (thread: Pick<Shell, "activityRunStatus" | "status">) =>
  thread.activityRunStatus !== undefined
    ? thread.activityRunStatus !== null
    : LIVE_RUN.includes(thread.status);

/** A request that has no answer yet, and whether the run that raised it still goes. */
export interface PendingRequest {
  readonly id: RuntimeRequestId;
  readonly threadId: ThreadId;
  readonly kind: string;
  /** Null when its run is not on record; the chat's own run then stands in for it. */
  readonly runLive: boolean | null;
}

/**
 * Every unanswered request of these chats. A request belongs to the run that raised it (through
 * the node that asks), so one an ended run left behind is told from one a later run of the same
 * chat raised: a thread's summary names a single request and cannot tell them apart.
 */
export const readPendingRequests = (
  sql: SqlClient.SqlClient,
  threadIds: ReadonlyArray<ThreadId>,
): Effect.Effect<ReadonlyArray<PendingRequest>, SqlError.SqlError> =>
  threadIds.length === 0
    ? Effect.succeed([])
    : sql<{
        readonly id: string;
        readonly thread_id: string;
        readonly kind: string;
        readonly run_status: string | null;
      }>`
        SELECT request.runtime_request_id AS id, request.thread_id, request.kind,
          (
            SELECT run.status FROM orchestration_v2_projection_nodes node
            JOIN orchestration_v2_projection_runs run ON run.run_id = node.run_id
            WHERE node.node_id = request.node_id
          ) AS run_status
        FROM orchestration_v2_projection_runtime_requests request
        WHERE request.status = 'pending' AND request.kind <> 'auth_refresh'
          AND request.thread_id IN ${sql.in(threadIds)}
        ORDER BY request.created_at, request.runtime_request_id
      `.pipe(
        Effect.map((rows) =>
          rows.map((row) => ({
            id: RuntimeRequestId.make(row.id),
            threadId: ThreadId.make(row.thread_id),
            kind: row.kind,
            runLive: row.run_status === null ? null : LIVE_RUN.includes(row.run_status),
          })),
        ),
      );

/**
 * `rootThreadId` and the chats shown inside it at any depth: subagents, side chats and workflow
 * steps. A fork is the user's own chat, so it and what it owns stay out.
 */
export function ownedThreadIds(
  rootThreadId: ThreadId,
  family: ReadonlyArray<Pick<Shell, "id" | "lineage">>,
): ReadonlySet<ThreadId> {
  const owned = new Set<ThreadId>([rootThreadId]);
  // Parents come before their children in no particular order, so sweep until nothing is added.
  for (let grew = true; grew;) {
    grew = false;
    for (const thread of family) {
      const parent = thread.lineage.parentThreadId;
      if (
        owned.has(thread.id) ||
        parent === null ||
        !owned.has(parent) ||
        isListedThreadLineage(thread.lineage)
      )
        continue;
      owned.add(thread.id);
      grew = true;
    }
  }
  return owned;
}

/**
 * What `rootThreadId` waits on the user for, an approval before a question. The root's request
 * always counts; an owned chat's only while the run that raised it goes (`requests`, each judged
 * by its own run). Without them, and for a card that is no such request (a secret, a link), the
 * chat's current run stands in. `rootIsTask` holds the root to the owned chats' rule.
 */
export function requestWaitingIn(
  rootThreadId: ThreadId,
  family: ReadonlyArray<Shell>,
  options: {
    readonly rootIsTask?: boolean;
    readonly requests?: ReadonlyArray<PendingRequest>;
  } = {},
): WaitingRequest | null {
  const owned = ownedThreadIds(rootThreadId, family);
  const always = (threadId: ThreadId) => threadId === rootThreadId && options.rootIsTask !== true;
  const asking: Array<{ readonly kind: string } & Omit<WaitingRequest, "kind">> = [];
  const read = new Set<string>();
  const byId = new Map(family.map((thread) => [thread.id, thread] as const));
  for (const request of options.requests ?? []) {
    read.add(request.id);
    const thread = byId.get(request.threadId);
    if (thread === undefined || !owned.has(thread.id)) continue;
    if (!always(thread.id) && !(request.runLive ?? runIsLive(thread))) continue;
    asking.push({ kind: request.kind, requestId: request.id, threadId: thread.id });
  }
  for (const thread of family) {
    const request = thread.pendingRuntimeRequest;
    if (request === null || request.kind === "auth_refresh" || !owned.has(thread.id)) continue;
    if (read.has(request.id) || (!always(thread.id) && !runIsLive(thread))) continue;
    asking.push({ kind: request.kind, requestId: request.id, threadId: thread.id });
  }
  const first = asking.find((request) => request.kind !== "user_input") ?? asking[0];
  if (first === undefined) return null;
  return {
    kind: first.kind === "user_input" ? "question" : "approval",
    requestId: first.requestId,
    threadId: first.threadId,
  };
}
