import { useAtomValue } from "@effect/atom-react";
import { failureReason, failureRemedy } from "@t3tools/client-runtime/matter/failure-reason";
import { createResendIds } from "@t3tools/client-runtime/matter/resend-ids";
import { rebrandTimelineServerText } from "@t3tools/client-runtime/matter/timeline-server-text";
import { threadRuntimeIsActive } from "@t3tools/client-runtime/state/models";
import { resumeThread } from "@t3tools/client-runtime/state/resume-thread";
import { canRetryFailure } from "@t3tools/client-runtime/state/thread-execution";
import { isMatterBotFamilyThread } from "@t3tools/contracts/orchestrationV2";
import { useGT, useMessages } from "gt-react-native";
import { use, useState } from "react";
import { Keyboard, StyleSheet, View } from "react-native";

import { scopedThreadKey } from "../../../../../lib/scopedEntities";
import { uuidv4 } from "../../../../../lib/uuid";
import { useQuietThreadShell } from "../../../../../state/entities";
import { environmentThreadDetails, threadEnvironment } from "../../../../../state/threads";
import { useAtomCommand } from "../../../../../state/use-atom-command";
import { getComposerDraftSnapshot } from "../../../../../state/use-composer-drafts";
import { useThreadStructureValue } from "../../../../../state/use-thread-detail";
import { useMatterRootNavigation } from "../../navigation/matterRoutes";
import { errorHaptic, selectionHaptic } from "../../ui/haptics";
import { MButton } from "../../ui/MButton";
import { MText } from "../../ui/MText";
import { useChatThread } from "../ChatThreadContext";
import { ChatSendingContext, useChatTranscript } from "../ChatTranscriptContext";
import type { MatterChatCardProps } from "./index";
import { useCardAway } from "./operateAccess";
import { SettledRow } from "./SettledRow";
import { useWorkLane } from "./workLane";

type ErrorItem = Extract<MatterChatCardProps["entry"]["item"], { type: "error" }>;

const retries = createResendIds(uuidv4);

const plain = (text: string) => text.trim().replace(/\.$/u, "");

/** Why a turn failed, in the words the chat's row uses, and the one thing that gets past it. */
export function FailedRow({ item }: { readonly item: ErrorItem }) {
  const gt = useGT();
  const m = useMessages();
  const { failure } = item;
  const told = {
    lastError: failure.message,
    lastErrorClass: failure.class,
    lastErrorCode: failure.code,
  };
  const reason =
    failure.class === "usage_limit"
      ? gt`Usage limit reached`
      : rebrandTimelineServerText(failureReason(told, m) ?? gt`The agent couldn't finish`);
  const whole = rebrandTimelineServerText(failure.message);
  const said = plain(whole) === plain(reason) || plain(whole) === "Provider turn failed";
  return (
    <View>
      <SettledRow symbol="exclamationmark.circle" tone="red" label={reason} disclosure>
        {said ? undefined : (
          <MText variant="footnote" color="secondaryLabel" selectable>
            {whole}
          </MText>
        )}
      </SettledRow>
      <NextStep item={item} remedy={failureRemedy(told)} />
    </View>
  );
}

function NextStep(props: {
  readonly item: ErrorItem;
  readonly remedy: ReturnType<typeof failureRemedy>;
}) {
  const { item, remedy } = props;
  const gt = useGT();
  const thread = useChatThread();
  const root = useMatterRootNavigation();
  const shell = useQuietThreadShell(thread);
  const { canReply } = useChatTranscript();
  const { lane, gap } = useWorkLane();
  // It leaves as the message joins: gone later, its room would move the message once it rests.
  const sending = use(ChatSendingContext);
  const retryable = useThreadStructureValue(
    thread,
    (structure) => structure !== null && canRetryFailure(structure, item),
  );
  const last = useAtomValue(
    environmentThreadDetails.timelineVisibleTurnItemsAtom(thread),
    (entries) =>
      entries.findLast(({ item: { type } }) => type === "user_message" || type === "error")?.item
        .id === item.id,
  );
  if (shell === null || !canReply || !last || sending) return null;
  // The run that failed ends a moment after its failure shows; the button is there by then.
  const active = threadRuntimeIsActive(shell.runtime ?? null);
  if (active && shell.latestRun?.runId !== item.runId) return null;
  const button =
    remedy === "sign-in" ? (
      <MButton
        size="small"
        variant="tinted"
        title={gt`Sign In`}
        held={active}
        onPress={() =>
          root.navigate("Main", {
            screen: "SettingsTab",
            params: {
              screen: "ProviderAccount",
              params: {
                environmentId: thread.environmentId,
                instanceId: shell.modelSelection.instanceId,
              },
              initial: false,
            },
          })
        }
      />
    ) : remedy === "model" ? (
      isMatterBotFamilyThread(shell) ? null : (
        <MButton
          size="small"
          variant="tinted"
          title={gt`Choose Another Model`}
          held={active}
          onPress={() => {
            Keyboard.dismiss();
            root.navigate(
              ...([
                "ThreadSettingsSheet",
                { ...thread, draftKey: scopedThreadKey(thread.environmentId, thread.threadId) },
              ] as never),
            );
          }}
        />
      )
    ) : retryable ? (
      <TryAgain thread={shell} failure={item.id} held={active} />
    ) : null;
  if (button === null) return null;
  return <View style={[styles.next, { paddingLeft: lane + gap }]}>{button}</View>;
}

function TryAgain(props: {
  readonly thread: NonNullable<ReturnType<typeof useQuietThreadShell>>;
  /** The failure it retries: one message each, however often it is tapped. */
  readonly failure: string;
  readonly held: boolean;
}) {
  const { thread } = props;
  const gt = useGT();
  const away = useCardAway(thread.environmentId);
  const [sending, setSending] = useState(false);
  const [failed, setFailed] = useState(false);
  const setRuntimeMode = useAtomCommand(threadEnvironment.setRuntimeMode, { reportFailure: false });
  const setInteractionMode = useAtomCommand(threadEnvironment.setInteractionMode, {
    reportFailure: false,
  });
  const startTurn = useAtomCommand(threadEnvironment.startTurn, { reportFailure: false });
  const resumeQueue = useAtomCommand(threadEnvironment.resumeThreadQueue, {
    reportFailure: false,
  });
  const retry = async () => {
    selectionHaptic();
    setFailed(false);
    setSending(true);
    const threadKey = scopedThreadKey(thread.environmentId, thread.id);
    const draft = getComposerDraftSnapshot(threadKey);
    const retried = `${threadKey}:${props.failure}`;
    const result = await resumeThread({
      thread,
      retry: true,
      resumableRunId: null,
      queueHeld: false,
      runtimeMode: draft.runtimeMode ?? thread.runtimeMode,
      interactionMode: draft.interactionMode ?? thread.interactionMode,
      modelSelection: draft.modelSelection ?? null,
      ...retries.take(retried),
      createdAt: new Date().toISOString(),
      setRuntimeMode,
      setInteractionMode,
      startTurn,
      resumeQueue,
    });
    retries.settle(retried, result);
    if (result._tag !== "Failure") return;
    errorHaptic();
    setSending(false);
    setFailed(true);
  };
  return (
    <>
      {failed ? (
        <MText variant="footnote" color="errorInk" accessibilityLiveRegion="polite">
          {gt`That didn't go through.`}
        </MText>
      ) : null}
      <MButton
        size="small"
        variant="tinted"
        title={gt`Try Again`}
        loading={sending}
        disabled={away !== null}
        held={props.held}
        onPress={() => void retry()}
      />
    </>
  );
}

const styles = StyleSheet.create({
  next: { alignItems: "flex-start", gap: 8, paddingTop: 4, paddingBottom: 6 },
});
