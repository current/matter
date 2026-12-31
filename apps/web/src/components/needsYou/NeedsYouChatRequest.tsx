import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { useGT } from "gt-react";
import type { ReactNode } from "react";

import { environmentThreadDetails } from "../../state/threads";
import { approvalTitle } from "../bots/matter/inbox/botInboxMeta";
import { NeedsYouApproval, NeedsYouQuestion } from "./NeedsYouRequest";

/** What a chat asks, read only while its row is open, or `fallback` when it can't be shown here. */
export function NeedsYouChatRequest({
  environmentId,
  threadId,
  requestId,
  canOperate,
  note,
  utilities,
  fallback,
}: {
  readonly environmentId: EnvironmentId;
  /** The chat that asks, which can be a subagent of the listed one. */
  readonly threadId: ThreadId;
  /** One request of it; its first otherwise. */
  readonly requestId?: string;
  readonly canOperate: boolean;
  readonly note?: string | null;
  readonly utilities: ReactNode;
  readonly fallback: ReactNode;
}) {
  const gt = useGT();
  const requests = useAtomValue(
    environmentThreadDetails.pendingRequestsAtom({ environmentId, threadId }),
  );
  const asked = (request: { readonly requestId: string }) =>
    requestId === undefined || request.requestId === requestId;
  const approval = requests?.approvals.find(asked);
  const input = approval ? undefined : requests?.userInputs.find(asked);
  const shared = { environmentId, threadId, canOperate, note: note ?? null, utilities };
  if (approval)
    return (
      <NeedsYouApproval
        key={approval.requestId}
        {...shared}
        approval={approval}
        heading={approvalTitle(approval.requestKind, approval.appName, gt)}
      />
    );
  if (input) return <NeedsYouQuestion key={input.requestId} {...shared} input={input} />;
  return fallback;
}
