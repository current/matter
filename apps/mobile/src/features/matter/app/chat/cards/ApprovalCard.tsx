import type { ProviderApprovalDecision } from "@t3tools/contracts";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";

import { useEnvironmentScope } from "../../../../../state/session";
import {
  useQuietThreadStructure,
  useSelectedThreadPendingRequests,
} from "../../../../../state/use-thread-detail";
import { useSelectedThreadRequests } from "../../../../../state/use-selected-thread-requests";
import { useChatThread } from "../ChatThreadContext";
import { errorHaptic, successHaptic } from "../../ui/haptics";
import { APPROVAL_TITLES, approvalOutcome } from "./approvalOptions";
import { ApprovalPanel } from "./ApprovalPanel";
import type { MatterChatCardProps } from "./index";
import { SettledRow } from "./SettledRow";

type ApprovalItem = Extract<MatterChatCardProps["entry"]["item"], { type: "approval_request" }>;

/** An approval in the transcript: answerable while it waits, then one line saying how it went. */
export function ApprovalCard(props: MatterChatCardProps) {
  const item = props.entry.item;
  if (item.type !== "approval_request") return null;
  return <ApprovalTurnItem item={item} />;
}

function ApprovalTurnItem(props: { readonly item: ApprovalItem }) {
  // The light pending list decides; only a waiting approval mounts the answering hooks.
  const pending = useSelectedThreadPendingRequests()?.approvals.some(
    (approval) => approval.requestId === props.item.requestId,
  );
  if (pending) return <PendingApproval requestId={props.item.requestId} />;
  return <SettledApproval item={props.item} />;
}

/** Answers one of the chat's waiting approvals; the footer uses it for ones with no turn item. */
export function PendingApproval(props: { readonly requestId: string }) {
  const gt = useGT();
  const thread = useChatThread();
  const canOperate = useEnvironmentScope(thread.environmentId, AuthOrchestrationOperateScope);
  const requests = useSelectedThreadRequests();
  const [responding, setResponding] = useState<ProviderApprovalDecision | null>(null);
  const [error, setError] = useState<string | null>(null);
  const approval = requests.activePendingApprovals.find(
    (entry) => entry.requestId === props.requestId,
  );
  if (!approval) return null;
  return (
    <ApprovalPanel
      approval={approval}
      canOperate={canOperate}
      responding={responding}
      error={error}
      onRespond={async (decision) => {
        if (responding !== null) return;
        setResponding(decision);
        setError(null);
        const result = await requests.onRespondToApproval(approval.requestId, decision);
        setResponding(null);
        if (result?._tag === "Failure") {
          errorHaptic();
          setError(gt("Couldn't send your answer. Try again."));
        } else if (result) {
          successHaptic();
        }
      }}
    />
  );
}

function SettledApproval(props: { readonly item: ApprovalItem }) {
  const gt = useGT();
  const m = useMessages();
  const thread = useChatThread();
  const structure = useQuietThreadStructure(thread);
  const request =
    structure?.projection.runtimeRequests.find((entry) => entry.id === props.item.requestId) ??
    null;
  const outcome = approvalOutcome(request);
  const what = props.item.prompt?.trim() || m(APPROVAL_TITLES[props.item.requestKind]);
  switch (outcome) {
    case "allowed":
      return (
        <SettledRow
          symbol="checkmark.shield"
          tone="green"
          label={gt("Allowed", { $context: "a settled approval the user allowed" })}
          detail={what}
        />
      );
    case "denied":
      return (
        <SettledRow
          symbol="xmark.shield"
          tone="red"
          label={gt("Denied", { $context: "a settled approval the user denied" })}
          detail={request?.feedback ? `${what}\n${request.feedback}` : what}
        />
      );
    case "expired":
      return (
        <SettledRow symbol="clock" tone="secondary" label={gt("Approval expired")} detail={what} />
      );
    case "closed":
      return (
        <SettledRow symbol="shield" tone="secondary" label={gt("Approval closed")} detail={what} />
      );
  }
}
