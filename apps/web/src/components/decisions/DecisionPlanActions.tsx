import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, PlanId } from "@t3tools/contracts/baseSchemas";
import { matterRoomThreadBinding } from "@t3tools/contracts/matterBotRooms";
import type { MatterDecision } from "@t3tools/contracts/matterDecisions";
import { useGT } from "gt-react";
import { useState } from "react";
import { newMessageId } from "../../lib/utils";
import { useQuietThreadShell, useQuietThreadProjection } from "../../state/entities";
import { threadEnvironment } from "../../state/threads";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { approveMatterPlan } from "../chat/useMatterPlanApproval.matter";
import { Button } from "../ui/button";
import { Textarea } from "../ui/textarea";

export function DecisionPlanActions({
  environmentId,
  item,
  planId,
}: {
  environmentId: EnvironmentId;
  item: MatterDecision;
  planId: PlanId;
}) {
  const gt = useGT();
  const [feedback, setFeedback] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const threadId = item.targetThreadId;
  const threadRef = scopeThreadRef(environmentId, threadId);
  const thread = useQuietThreadShell(threadRef);
  const projection = useQuietThreadProjection(threadRef);
  const startTurn = useOrchestrationCommand(threadEnvironment.startTurn);
  const setInteractionMode = useOrchestrationCommand(threadEnvironment.setInteractionMode);
  const plan = projection?.projection.plans.findLast(
    (p) => p.kind === "proposed_plan" && p.status === "active",
  );
  if (
    !thread?.hasActionableProposedPlan ||
    thread.latestRun?.status !== "completed" ||
    thread.hasPendingApprovals ||
    thread.hasPendingUserInput ||
    matterRoomThreadBinding(threadId) ||
    plan?.kind !== "proposed_plan" ||
    plan.id !== planId ||
    plan.markdown !== item.sourceExcerpt ||
    thread.interactionMode !== "plan"
  )
    return null;
  const send = async () => {
    if (sending) return;
    setSending(true);
    const result =
      feedback === null
        ? await approveMatterPlan({
            threadRef,
            planId,
            planMarkdown: plan.markdown,
            thread,
            setInteractionMode,
            startTurn,
          })
        : await startTurn({
            environmentId,
            input: {
              threadId,
              message: { messageId: newMessageId(), role: "user", text: feedback, attachments: [] },
              runtimeMode: thread.runtimeMode,
              interactionMode: "plan",
              dispatchMode: "queue",
            },
          });
    if (result._tag === "Failure") setSending(false);
  };
  return feedback === null ? (
    <>
      <Button
        size="sm"
        disabled={sending}
        data-mbi-primary=""
        onClick={() => void send()}
      >{gt`Approve plan`}</Button>
      <Button
        variant="outline"
        size="sm"
        disabled={sending}
        onClick={() => setFeedback("")}
      >{gt`Request changes`}</Button>
    </>
  ) : (
    <div className="flex w-full flex-wrap justify-end gap-2">
      <Textarea
        aria-label={gt`Request changes`}
        value={feedback}
        onChange={(event) => setFeedback(event.target.value)}
        maxLength={8000}
      />
      <Button
        variant="ghost"
        size="sm"
        disabled={sending}
        onClick={() => setFeedback(null)}
      >{gt`Cancel`}</Button>
      <Button
        size="sm"
        disabled={sending || !feedback.trim()}
        onClick={() => void send()}
      >{gt`Send`}</Button>
    </div>
  );
}
