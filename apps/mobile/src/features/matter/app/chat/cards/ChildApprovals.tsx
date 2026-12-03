import { useAtomValue } from "@effect/atom-react";
import type { ChildThreadApproval } from "@t3tools/client-runtime/state/thread-requests";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  AuthOrchestrationOperateScope,
  type ProviderApprovalDecision,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useState } from "react";

import { useEnvironmentScope } from "../../../../../state/session";
import { childThreadApprovalsAtom, threadEnvironment } from "../../../../../state/threads";
import { useAtomCommand } from "../../../../../state/use-atom-command";
import { errorHaptic, successHaptic } from "../../ui/haptics";
import { ApprovalPanel } from "./ApprovalPanel";

/** Approvals a subagent or delegated child is waiting on, answered here without opening it. */
export function ChildApprovals(props: { readonly thread: ScopedThreadRef }) {
  const approvals = useAtomValue(childThreadApprovalsAtom(props.thread));
  return approvals.map((entry) => (
    <ChildApproval
      key={`${entry.thread.environmentId}:${entry.thread.threadId}:${entry.approval.requestId}`}
      entry={entry}
    />
  ));
}

function ChildApproval(props: { readonly entry: ChildThreadApproval }) {
  const gt = useGT();
  const { entry } = props;
  const canOperate = useEnvironmentScope(entry.thread.environmentId, AuthOrchestrationOperateScope);
  const respond = useAtomCommand(threadEnvironment.respondToApproval, { reportFailure: false });
  const [responding, setResponding] = useState<ProviderApprovalDecision | null>(null);
  const [error, setError] = useState<string | null>(null);
  return (
    <ApprovalPanel
      approval={entry.approval}
      from={entry.title}
      canOperate={canOperate}
      responding={responding}
      error={error}
      onRespond={async (decision) => {
        if (!canOperate || responding !== null) return;
        setResponding(decision);
        setError(null);
        const result = await respond({
          environmentId: entry.thread.environmentId,
          input: {
            threadId: entry.thread.threadId,
            requestId: entry.approval.requestId,
            decision,
          },
        });
        setResponding(null);
        if (result._tag === "Failure") {
          if (isAtomCommandInterrupted(result)) return;
          errorHaptic();
          const failure = squashAtomCommandFailure(result);
          setError(
            failure instanceof Error
              ? failure.message
              : gt("Couldn't send your answer. Try again."),
          );
        } else {
          successHaptic();
        }
      }}
    />
  );
}
