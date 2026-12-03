import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { useMemo } from "react";
import { StyleSheet, View } from "react-native";

import { useSelectedThreadPendingRequests } from "../../../../../state/use-thread-detail";
import { environmentThreadDetails } from "../../../../../state/threads";
import { ChatEnterRow } from "../ChatMotionHeight";
import { useChatThread } from "../ChatThreadContext";
import { useChatTranscript } from "../ChatTranscriptContext";
import { PendingApproval } from "./ApprovalCard";
import { ChildApprovals } from "./ChildApprovals";
import { PendingQuestions } from "./QuestionCard";

/**
 * Drawn once after the last message: requests that wait with no turn item to answer them in,
 * and approvals a child thread waits on.
 */
export function MatterChatFooterCards(_props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
}) {
  const thread = useChatThread();
  const { margin, columnWidth } = useChatTranscript();
  const pending = useSelectedThreadPendingRequests();
  const entries = useAtomValue(environmentThreadDetails.timelineVisibleTurnItemsAtom(thread));
  const shownRequestIds = useMemo(() => {
    const ids = new Set<string>();
    for (const entry of entries) {
      const { item } = entry;
      if (item.type === "approval_request" || item.type === "user_input_request") {
        ids.add(item.requestId);
      }
    }
    return ids;
  }, [entries]);
  const orphanApprovals = (pending?.approvals ?? []).filter(
    (approval) => !shownRequestIds.has(approval.requestId),
  );
  const firstInput = pending?.userInputs[0];
  const orphanInput = firstInput !== undefined && !shownRequestIds.has(firstInput.requestId);

  return (
    <View style={{ paddingHorizontal: margin }}>
      <View style={[styles.column, { width: columnWidth }]}>
        {orphanApprovals.map((approval) => (
          <ChatEnterRow key={approval.requestId} enter>
            <PendingApproval requestId={approval.requestId} />
          </ChatEnterRow>
        ))}
        {orphanInput ? (
          <ChatEnterRow enter>
            <PendingQuestions />
          </ChatEnterRow>
        ) : null}
        <ChildApprovals thread={thread} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  column: { alignSelf: "center", gap: 12 },
});
