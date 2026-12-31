import { useAtomValue } from "@effect/atom-react";
import type { ChildThreadApproval } from "@t3tools/client-runtime/state/thread-requests";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";

import { childThreadApprovalsAtom } from "../../../../../state/threads";
import { ApprovalPanel } from "./ApprovalPanel";
import { useCardAway, useOperateAccess } from "./operateAccess";
import { useApprovalResponder } from "./useApprovalResponder";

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
  const { entry } = props;
  const access = useOperateAccess(entry.thread.environmentId);
  const away = useCardAway(entry.thread.environmentId);
  const responder = useApprovalResponder(entry.thread, entry.approval.requestId);
  return (
    <ApprovalPanel
      approval={entry.approval}
      from={entry.title}
      access={access}
      away={away}
      {...responder}
    />
  );
}
