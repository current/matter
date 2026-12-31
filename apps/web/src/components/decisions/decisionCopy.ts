import type { MatterDecision } from "@t3tools/contracts/matterDecisions";
import type { useGT } from "gt-react";

type Gt = ReturnType<typeof useGT>;

export function decisionKindLabel(item: MatterDecision, gt: Gt): string {
  switch (item.visualCategory ?? "question") {
    case "ui":
      return gt`Design`;
    case "code":
      return gt`Code`;
    case "pr":
      return gt`Pull request`;
    case "approval":
      return gt`Approval`;
    case "plan":
      return gt`Plan`;
    case "draft":
      return gt`Draft`;
    case "question":
      return gt`Question`;
  }
}

const WORDED = new Set<MatterDecision["source"]["kind"]>([
  "prose_decision",
  "user_input",
  "email_draft",
  "message_draft",
  "sign_in",
]);

/** Whether its headline says what is asked; the others only say what kind of thing waits. */
export const decisionHasHeadline = (item: MatterDecision) => WORDED.has(item.source.kind);

export function decisionHeading(item: MatterDecision, gt: Gt): string {
  switch (item.source.kind) {
    case "merge_settle":
      return gt`Pull request #${{ number: item.sourceAnchor }} merged`;
    case "secret_request":
      return gt`Private input needed`;
    case "link_request":
      return gt`Link machine`;
    case "failed_run":
      return gt`Run failed`;
    case "proposed_plan":
      return gt`Review plan`;
    case "approval":
      return gt`Approval required`;
    case "orchestrate_wait":
      return gt`Decision needed`;
    default:
      return item.headline;
  }
}
