import * as Schema from "effect/Schema";
import { ProjectId, RuntimeRequestId, ThreadId } from "./baseSchemas.ts";

const short = Schema.String.check(Schema.isMaxLength(60));
const text = Schema.String.check(Schema.isMaxLength(8000));
const source = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("prose_decision"),
    runId: Schema.String,
    itemId: Schema.String,
  }),
  Schema.Struct({
    kind: Schema.Literals(["user_input", "approval"]),
    requestId: RuntimeRequestId,
    questionId: Schema.optionalKey(Schema.String),
  }),
  Schema.Struct({
    kind: Schema.Literals(["email_draft", "message_draft", "sign_in"]),
    botId: Schema.String,
  }),
  Schema.Struct({
    kind: Schema.Literals([
      "proposed_plan",
      "secret_request",
      "link_request",
      "failed_run",
      "merge_settle",
      "orchestrate_wait",
      "escalation",
    ]),
  }),
]);
const action = Schema.Literals([
  "reply",
  "undo",
  "send_now",
  "snooze",
  "unsnooze",
  "dismiss",
  "restore",
]);
export const MatterDecisionAction = Schema.Struct({
  action,
  revision: Schema.NonEmptyString,
  actionId: Schema.NonEmptyString.check(Schema.isMaxLength(100)),
  optionIds: Schema.optionalKey(Schema.Array(short)),
  text: Schema.optionalKey(text),
  pendingId: Schema.optionalKey(Schema.String),
});
export type MatterDecisionAction = typeof MatterDecisionAction.Type;
export const MatterDecision = Schema.Struct({
  id: Schema.String,
  revision: Schema.String,
  source,
  rootThreadId: ThreadId,
  targetThreadId: ThreadId,
  projectId: ProjectId,
  sourceAnchor: Schema.String,
  createdAt: Schema.String,
  updatedAt: Schema.String,
  headline: short,
  contextLine: Schema.String.check(Schema.isMaxLength(110)),
  sourceExcerpt: Schema.String,
  options: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      label: Schema.String,
      replyText: Schema.String,
      recommended: Schema.optionalKey(Schema.Boolean),
    }),
  ),
  selectionMode: Schema.Literals(["single", "multi", "freeform"]),
  freeformAllowed: Schema.Boolean,
  urgency: Schema.Literals(["blocking", "optional"]),
  snoozedUntil: Schema.NullOr(Schema.String),
  dismissed: Schema.Boolean,
  pendingDispatch: Schema.NullOr(Schema.Struct({ id: Schema.String, sendAt: Schema.String })),
  failedDraft: Schema.NullOr(Schema.String),
  allowedActions: Schema.Array(Schema.Union([action, Schema.Literals(["answer", "open"])])),
});
export type MatterDecision = typeof MatterDecision.Type;
export const MatterDecisionSnapshot = Schema.Struct({
  revision: Schema.Number,
  decisions: Schema.Array(MatterDecision),
});
export type MatterDecisionSnapshot = typeof MatterDecisionSnapshot.Type;
