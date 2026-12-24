import { useAtomValue } from "@effect/atom-react";
import { threadRuntimeIsActive } from "@t3tools/client-runtime/state/models";
import { useGT } from "gt-react-native";
import { StyleSheet, View } from "react-native";

import { scopedThreadKey } from "../../../../../lib/scopedEntities";
import { useQuietThreadShell } from "../../../../../state/entities";
import { environmentThreadDetails } from "../../../../../state/threads";
import {
  appendComposerDraftText,
  getComposerDraftSnapshot,
} from "../../../../../state/use-composer-drafts";
import { focusMatterComposer } from "../../../replies/matterReplies";
import { MButton } from "../../ui/MButton";
import { MText } from "../../ui/MText";
import { selectionHaptic } from "../../ui/haptics";
import { useChatThread } from "../ChatThreadContext";
import { useChatTranscript } from "../ChatTranscriptContext";
import { afterUnanswered } from "./approvalOptions";
import type { MatterChatCardProps } from "./index";
import { SettledRow } from "./SettledRow";
import { useWorkLane } from "./workLane";

type RequestItem = Extract<
  MatterChatCardProps["entry"]["item"],
  { type: "approval_request" | "user_input_request" }
>;

/**
 * A request that ended with no answer, whatever ended it (a restart, Stop, a session that closed):
 * what that means, and a way to ask again.
 */
export function UnansweredRequest(props: {
  readonly item: RequestItem;
  readonly status: "expired" | "cancelled";
  readonly what: string | null | undefined;
}) {
  const gt = useGT();
  const thread = useChatThread();
  const { canReply } = useChatTranscript();
  const { lane, gap } = useWorkLane();
  const { item } = props;
  const working = threadRuntimeIsActive(useQuietThreadShell(thread)?.runtime ?? null);
  const after = useAtomValue(
    environmentThreadDetails.timelineVisibleTurnItemsAtom(thread),
    (entries) =>
      afterUnanswered(
        entries.map((entry) => entry.item),
        item,
      ),
  );
  const approval = item.type === "approval_request";
  // An agent can take a request back and carry on, such as when a hook of its own answered it.
  if (props.status === "cancelled" && (after === "wentOn" || (after === "last" && working))) {
    return (
      <SettledRow
        symbol={approval ? "shield" : "questionmark.bubble"}
        tone="secondary"
        label={approval ? gt`Approval closed` : gt`Question closed`}
        detail={props.what}
      />
    );
  }
  const row = (
    <SettledRow symbol="clock" tone="secondary" label={gt`Not answered`} detail={props.what} />
  );
  if (!canReply || working || after === "movedOn") return row;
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
      <View style={[styles.again, { paddingLeft: lane + gap }]}>
        <MText variant="footnote" color="secondaryLabel">
          {approval
            ? gt`The agent stopped waiting for your answer, so this didn’t go ahead.`
            : gt`The agent stopped waiting for your answer.`}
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
  again: { alignItems: "flex-start", gap: 10, paddingBottom: 6 },
});
