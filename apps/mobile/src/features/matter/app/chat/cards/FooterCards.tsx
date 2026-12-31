import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2ProjectedTurnItem } from "@t3tools/contracts/orchestrationV2";
import * as Atom from "effect/reactivity/Atom";
import { useMemo } from "react";
import { StyleSheet, View } from "react-native";

import { useSelectedThreadPendingRequests } from "../../../../../state/use-thread-detail";
import { environmentThreadDetails } from "../../../../../state/threads";
import { useChatCreationDetail } from "../chatCreation";
import { useChatThread } from "../ChatThreadContext";
import { ChatColumnBox } from "../ChatColumn";
import { useChatTranscript } from "../ChatTranscriptContext";
import { ChatFooterDesignCards } from "../../canvas/ChatDesignTurnCards";
import { PendingApproval } from "./ApprovalCard";
import { ChildApprovals } from "./ChildApprovals";
import { PendingQuestions } from "./QuestionCard";

const NO_ENTRIES_ATOM = Atom.make<ReadonlyArray<OrchestrationV2ProjectedTurnItem>>([]);

/**
 * Drawn once after the last message: requests that wait with no turn item to answer them in,
 * and approvals a child thread waits on.
 */
export function MatterChatFooterCards(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
}) {
  const thread = useChatThread();
  const { detailRef } = useChatCreationDetail(thread);
  const { margin } = useChatTranscript();
  const pending = useSelectedThreadPendingRequests();
  const entries = useAtomValue(
    detailRef === null
      ? NO_ENTRIES_ATOM
      : environmentThreadDetails.timelineVisibleTurnItemsAtom(detailRef),
  );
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
      <ChatColumnBox style={styles.column}>
        <ChatFooterDesignCards
          environmentId={props.environmentId}
          threadId={props.threadId}
          entries={entries}
        />
        {orphanApprovals.map((approval) => (
          <PendingApproval key={approval.requestId} requestId={approval.requestId} />
        ))}
        {orphanInput ? <PendingQuestions /> : null}
        <ChildApprovals thread={thread} />
      </ChatColumnBox>
    </View>
  );
}

const styles = StyleSheet.create({
  column: { gap: 12 },
});
