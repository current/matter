import * as Schema from "effect/Schema";
import {
  PlanId,
  TurnItemId,
  NonNegativeInt,
  ProjectId,
  RuntimeRequestId,
  ThreadId,
} from "./baseSchemas.ts";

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
  // Older cached prose decisions and remote hosts can lack previews.
  visualCategory: Schema.optionalKey(
    Schema.Literals(["ui", "code", "plan", "pr", "approval", "draft", "question"]),
  ),
  meta: Schema.optionalKey(
    Schema.Struct({
      projectName: Schema.String,
      branch: Schema.optionalKey(Schema.String),
      providerDriver: Schema.optionalKey(Schema.String),
      waitingSinceMs: Schema.Number,
    }),
  ),
  media: Schema.optionalKey(
    Schema.Array(
      Schema.Union([
        Schema.TaggedStruct("workspace-file", { path: Schema.String }),
        Schema.TaggedStruct("attachment", {
          attachmentId: Schema.String,
          fileName: Schema.String,
          mimeType: Schema.String,
        }),
        Schema.TaggedStruct("tool-output-image", { itemId: TurnItemId, index: NonNegativeInt }),
      ]),
    ).check(Schema.isMaxLength(3)),
  ),
  diffSummary: Schema.optionalKey(
    Schema.Struct({
      files: Schema.Array(
        Schema.Struct({
          path: Schema.String,
          additions: NonNegativeInt,
          deletions: NonNegativeInt,
        }),
      ),
      totalFiles: Schema.optionalKey(NonNegativeInt),
      totalAdditions: NonNegativeInt,
      totalDeletions: NonNegativeInt,
      previewPath: Schema.optionalKey(Schema.String),
      previewLines: Schema.optionalKey(Schema.Array(Schema.String)),
    }),
  ),
  planPreview: Schema.optionalKey(
    Schema.Struct({
      planId: PlanId,
      steps: Schema.Array(Schema.String).check(Schema.isMaxLength(5)),
      totalSteps: NonNegativeInt,
    }),
  ),
  approvalPreview: Schema.optionalKey(
    Schema.Struct({
      commandOrTool: Schema.String,
      target: Schema.optionalKey(Schema.String),
      risk: Schema.optionalKey(Schema.Literals(["normal", "elevated"])),
    }),
  ),
  draftPreview: Schema.optionalKey(
    Schema.Struct({
      kind: Schema.Literals(["email_draft", "message_draft"]),
      recipient: Schema.optionalKey(Schema.String),
      subject: Schema.optionalKey(Schema.String),
      snippet: Schema.String,
    }),
  ),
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
