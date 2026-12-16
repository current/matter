import * as Schema from "effect/Schema";

import { MessageId, ThreadId } from "./baseSchemas.ts";

/**
 * Matter Orchestrate: a thread that plans and delegates instead of editing files itself, with a
 * host-kept ledger of the user's asks so a message sent mid-turn is never lost.
 */

/**
 * open: nobody has picked it up yet; the others are the lead's own word on it. planned: the lead
 * will start it later (its note says when).
 */
export const MatterOrchestratorAskState = Schema.Literals([
  "open",
  "planned",
  "delegated",
  "waiting_on_user",
  "done",
  "dropped",
]);
export type MatterOrchestratorAskState = typeof MatterOrchestratorAskState.Type;

/** The states a lead may set; `open` is only the host's. */
export const MatterOrchestratorAskUpdateState = Schema.Literals([
  "planned",
  "delegated",
  "waiting_on_user",
  "done",
  "dropped",
]);
export type MatterOrchestratorAskUpdateState = typeof MatterOrchestratorAskUpdateState.Type;

export const MATTER_ORCHESTRATOR_NOTE_MAX_LENGTH = 500;
/** How much of a message an ask keeps: enough to name it, never the whole prompt. */
export const MATTER_ORCHESTRATOR_ASK_TEXT_MAX_LENGTH = 400;

export const MatterOrchestratorAsk = Schema.Struct({
  /** The user message the ask came from. */
  messageId: MessageId,
  threadId: ThreadId,
  text: Schema.String,
  state: MatterOrchestratorAskState,
  /** The delegated task holding it, as `delegate_task` named it. */
  taskId: Schema.NullOr(Schema.String),
  /** The child thread holding it, when the lead named one. */
  childThreadId: Schema.NullOr(ThreadId),
  /** The outcome (done), the reason (dropped) or the question (waiting on the user). */
  note: Schema.NullOr(Schema.String),
  /** When the host reminded the lead of it; at most once. */
  remindedAt: Schema.NullOr(Schema.String),
  createdAt: Schema.String,
  updatedAt: Schema.String,
});
export type MatterOrchestratorAsk = typeof MatterOrchestratorAsk.Type;

export const MatterOrchestratorThreadState = Schema.Struct({
  threadId: ThreadId,
  enabled: Schema.Boolean,
  /** When Orchestrate was last turned on; null while it never was. */
  since: Schema.NullOr(Schema.String),
  asks: Schema.Array(MatterOrchestratorAsk),
});
export type MatterOrchestratorThreadState = typeof MatterOrchestratorThreadState.Type;

export const MatterOrchestratorSetRequest = Schema.Struct({ enabled: Schema.Boolean });
export type MatterOrchestratorSetRequest = typeof MatterOrchestratorSetRequest.Type;

/** An enabled thread's ask counts, for list rows: open asks and the decisions among them. */
export const MatterOrchestratorThreadSummary = Schema.Struct({
  threadId: ThreadId,
  /** Asks not yet done or dropped. */
  openAsks: Schema.Number,
  /** Asks the lead marked waiting on the user: decisions only the user can make. */
  waitingOnUser: Schema.Number,
});
export type MatterOrchestratorThreadSummary = typeof MatterOrchestratorThreadSummary.Type;

export const MatterOrchestratorThreadsResponse = Schema.Struct({
  threadIds: Schema.Array(ThreadId),
  /** Absent from servers that predate it; read `threadIds` with no counts then. */
  threads: Schema.optional(Schema.Array(MatterOrchestratorThreadSummary)),
});
export type MatterOrchestratorThreadsResponse = typeof MatterOrchestratorThreadsResponse.Type;
