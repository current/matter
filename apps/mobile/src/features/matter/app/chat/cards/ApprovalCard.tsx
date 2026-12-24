import { useAtomValue } from "@effect/atom-react";
import { threadRuntimeIsActive } from "@t3tools/client-runtime/state/models";
import type { RunId, RuntimeRequestId } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";
import { StyleSheet, View } from "react-native";

import { scopedThreadKey } from "../../../../../lib/scopedEntities";
import { useQuietThreadShell } from "../../../../../state/entities";
import { environmentThreadDetails } from "../../../../../state/threads";
import {
  appendComposerDraftText,
  getComposerDraftSnapshot,
} from "../../../../../state/use-composer-drafts";
import {
  useQuietThreadStructure,
  useSelectedThreadPendingRequests,
} from "../../../../../state/use-thread-detail";
import {
  matchesThreadRequestFocus,
  resolveRuntimeRequestRunId,
} from "../../../../threads/threadRequestFocus";
import { focusMatterComposer } from "../../../replies/matterReplies";
import { MButton } from "../../ui/MButton";
import { MText } from "../../ui/MText";
import { selectionHaptic } from "../../ui/haptics";
import { ChatSwap } from "../ChatMotionHeight";
import { useChatThread } from "../ChatThreadContext";
import { useChatTranscript } from "../ChatTranscriptContext";
import { APPROVAL_TITLES, approvalOutcome } from "./approvalOptions";
import { ApprovalPanel } from "./ApprovalPanel";
import type { MatterChatCardProps } from "./index";
import { useCardAway, useOperateAccess } from "./operateAccess";
import { SettledRow } from "./SettledRow";
import { useApprovalResponder } from "./useApprovalResponder";
import { useWorkLane } from "./workLane";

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
  return (
    <ChatSwap swapKey={pending ? "pending" : "settled"}>
      {pending ? (
        <PendingApproval requestId={props.item.requestId} runId={props.item.runId} />
      ) : (
        <SettledApproval item={props.item} />
      )}
    </ChatSwap>
  );
}

/** Answers one of the chat's waiting approvals; the footer uses it for ones with no turn item. */
export function PendingApproval(props: {
  readonly requestId: RuntimeRequestId;
  readonly runId?: RunId | null;
}) {
  const thread = useChatThread();
  const transcript = useChatTranscript();
  const access = useOperateAccess(thread.environmentId);
  const away = useCardAway(thread.environmentId);
  const approval = useSelectedThreadPendingRequests()?.approvals.find(
    (entry) => entry.requestId === props.requestId,
  );
  const structure = useQuietThreadStructure(
    transcript.highlightedRequest && props.runId === undefined ? thread : null,
  );
  const responder = useApprovalResponder(thread, props.requestId);
  if (!approval) return null;
  const resolvedRunId =
    props.runId ?? resolveRuntimeRequestRunId(structure?.projection, props.requestId);
  const highlighted = matchesThreadRequestFocus(transcript.highlightedRequest, {
    requestId: props.requestId,
    runId: resolvedRunId,
  });
  return (
    <ApprovalPanel
      approval={approval}
      access={access}
      away={away}
      highlighted={highlighted}
      {...responder}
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
          tone="secondary"
          label={gt({ context: "a settled approval the user allowed" })`Allowed`}
          detail={what}
        />
      );
    case "denied":
      return (
        <SettledRow
          symbol="xmark.shield"
          tone="secondary"
          label={gt({ context: "a settled approval the user denied" })`Denied`}
          detail={request?.feedback ? `${what}\n${request.feedback}` : what}
        />
      );
    case "expired":
      return <ExpiredApproval item={props.item} what={what} />;
    case "closed":
      return (
        <SettledRow symbol="shield" tone="secondary" label={gt`Approval closed`} detail={what} />
      );
  }
}

/** The agent's session ended before an answer came: what that means, and a way to ask again. */
function ExpiredApproval(props: {
  readonly item: ApprovalItem;
  readonly what: string | null | undefined;
}) {
  const gt = useGT();
  const thread = useChatThread();
  const { canReply } = useChatTranscript();
  const { lane, gap } = useWorkLane();
  const working = threadRuntimeIsActive(useQuietThreadShell(thread)?.runtime ?? null);
  const movedOn = useAtomValue(
    environmentThreadDetails.timelineVisibleTurnItemsAtom(thread),
    (entries) => {
      const at = entries.findIndex(({ item }) => item.id === props.item.id);
      return at === -1 || entries.slice(at + 1).some(({ item }) => item.type === "user_message");
    },
  );
  const row = (
    <SettledRow
      symbol="clock"
      tone="secondary"
      label={gt`Not answered in time`}
      detail={props.what}
    />
  );
  if (!canReply || working || movedOn) return row;
  const askAgain = () => {
    const words = gt`Try that again`;
    const key = scopedThreadKey(thread.environmentId, thread.threadId);
    const { text } = getComposerDraftSnapshot(key);
    if (!text.endsWith(words)) appendComposerDraftText(key, text.trim() ? `\n\n${words}` : words);
    selectionHaptic();
    focusMatterComposer(key);
  };
  return (
    <View>
      {row}
      <View style={[styles.expired, { paddingLeft: lane + gap }]}>
        <MText variant="footnote" color="secondaryLabel">
          {gt`The agent stopped waiting for your answer, so this didn’t go ahead.`}
        </MText>
        <MButton
          size="small"
          variant="tinted"
          title={gt`Ask to Try Again`}
          accessibilityHint={gt`Puts “Try that again” in the message box`}
          onPress={askAgain}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  expired: { alignItems: "flex-start", gap: 10, paddingBottom: 6 },
});
