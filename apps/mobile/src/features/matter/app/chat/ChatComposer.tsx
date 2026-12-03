import { useAtomValue } from "@effect/atom-react";
import {
  declinePendingApprovals,
  sendApprovalFeedback,
} from "@t3tools/client-runtime/state/thread-requests";
import {
  MessageId,
  type EnvironmentId,
  type ThreadId,
  type UsageLimitsReport,
} from "@t3tools/contracts";
import { collectProviderUsageLimits } from "@t3tools/shared/usageLimits";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { StyleSheet, View } from "react-native";
import { KeyboardController } from "react-native-keyboard-controller";
import Animated, { FadeInDown, FadeOut, ReduceMotion } from "react-native-reanimated";

import { useComposerBottomInset } from "../../../../components/ComposerSurface";
import * as Dialog from "../../../../components/ui/Dialog";
import { scopedThreadKey } from "../../../../lib/scopedEntities";
import { uuidv4 } from "../../../../lib/uuid";
import { useQuietThreadShell } from "../../../../state/entities";
import {
  clearThreadComposerError,
  threadComposerErrorsAtom,
} from "../../../../state/thread-composer-error";
import { threadEnvironment } from "../../../../state/threads";
import { useAtomCommand } from "../../../../state/use-atom-command";
import { setFreshSessionPending } from "../../../../state/use-composer-drafts";
import {
  useRemoteEnvironmentRuntime,
  useSavedRemoteConnection,
} from "../../../../state/use-remote-environment-registry";
import { useSelectedThreadRequests } from "../../../../state/use-selected-thread-requests";
import { useSelectedThreadWorktree } from "../../../../state/use-selected-thread-worktree";
import { useThreadComposerState } from "../../../../state/use-thread-composer-state";
import { ComposerErrorNotice } from "../../../threads/ComposerErrorNotice";
import { ComposerFeedback } from "../../../threads/ComposerFeedback";
import { ComposerQueuedEditBanner } from "../../../threads/ComposerQueuedEdit";
import { ComposerUsageLimits } from "../../../threads/ComposerUsageLimits";
import { FreshSessionNotice } from "../../../threads/FreshSessionNotice";
import { ManagedRuntimeModeNotice } from "../../../threads/ManagedRuntimeModeNotice";
import { resumeThread } from "../../../threads/resume-thread";
import { ThreadComposer } from "../../../threads/ThreadComposer";
import { useStartSideChat } from "../../../threads/useStartSideChat";
import { tapHaptic } from "../ui/haptics";

const PANEL_ENTERING = FadeInDown.duration(200).reduceMotion(ReduceMotion.System);
const PANEL_EXITING = FadeOut.duration(120).reduceMotion(ReduceMotion.System);
const USAGE_LIMITS_MAX_HEIGHT = 320;

export interface ChatComposerProps {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  /** The reader can't write to this thread: a read-only connection or a guest. */
  readonly readOnly: boolean;
  /** A question or a handoff takes the composer's place; it stays mounted, keeping its draft. */
  readonly hidden: boolean;
  /** A send is about to close the keyboard; `onSent` follows once the server takes it. */
  readonly onSendStart: () => void;
  /** The server took a message, so the transcript can follow it in. */
  readonly onSent: (closingKeyboard: boolean) => void;
}

/**
 * The composer seam. The chat screen owns everything around it (notices, cards, the jump button
 * and the transcript's inset); this file only mounts a composer, today the classic one, with the
 * notices that belong to its own draft and send.
 */
export function ChatComposer(props: ChatComposerProps) {
  const gt = useGT();
  const thread = { environmentId: props.environmentId, threadId: props.threadId };
  const threadKey = scopedThreadKey(props.environmentId, props.threadId);
  const canOperateThread = !props.readOnly;
  const composerBottomInset = useComposerBottomInset();
  const { selectedThreadCwd } = useSelectedThreadWorktree();
  const startSideChat = useStartSideChat();
  const composer = useThreadComposerState({ startSideChat });
  const requests = useSelectedThreadRequests();
  const shell = useQuietThreadShell(thread);
  const runtime = useRemoteEnvironmentRuntime(props.environmentId);
  const savedConnection = useSavedRemoteConnection(props.environmentId);
  const serverConfig = runtime?.serverConfig ?? null;
  const connectionState = runtime?.connectionState ?? "available";
  const composerError = useAtomValue(threadComposerErrorsAtom)[threadKey]?.message ?? null;
  const [usageLimits, setUsageLimits] = useState<UsageLimitsReport | null>(null);

  const interruptTurn = useAtomCommand(threadEnvironment.interruptTurn, {
    label: "thread interrupt",
    reportFailure: false,
  });
  const resumeThreadQueue = useAtomCommand(threadEnvironment.resumeThreadQueue, {
    label: "resume queue",
    reportFailure: false,
  });
  const continueThreadRun = useAtomCommand(threadEnvironment.startTurn, {
    label: "continue thread",
    reportFailure: false,
  });
  const setRuntimeMode = useAtomCommand(threadEnvironment.setRuntimeMode, {
    label: "set thread runtime mode",
    reportFailure: false,
  });
  const setInteractionMode = useAtomCommand(threadEnvironment.setInteractionMode, {
    label: "set thread interaction mode",
    reportFailure: false,
  });

  if (shell === null) return null;
  const selectedThread = {
    ...shell,
    modelSelection: composer.modelSelection ?? shell.modelSelection,
    runtimeMode: composer.runtimeMode ?? shell.runtimeMode,
    interactionMode: composer.interactionMode ?? shell.interactionMode,
  };
  const activeApproval = requests.activePendingApproval;
  const activeUserInput = requests.activePendingUserInput;
  const approvalsRedirect = requests.activePendingApprovals.length > 0 && activeUserInput === null;
  const freshSessionAvailable =
    canOperateThread &&
    composer.queuedRunEdit === null &&
    activeApproval === null &&
    activeUserInput === null &&
    selectedThread.latestRun != null &&
    serverConfig?.environment.capabilities.freshContext === true;
  const hasCompactableConversation = composer.selectedThreadFeed.some(
    (entry) =>
      entry.type === "message" &&
      entry.message.role === "user" &&
      ((entry.message.attachments?.length ?? 0) > 0 ||
        entry.message.text.trim().toLowerCase() !== "/compact"),
  );
  const usageReport =
    usageLimits === null
      ? null
      : collectProviderUsageLimits(
          selectedThread.modelSelection.instanceId,
          serverConfig?.providers ?? [],
          serverConfig?.usageLimitSources ?? [],
          Date.parse(usageLimits.createdAt),
          selectedThread.modelSelection.model,
        );

  const stopThread = () => {
    if (!canOperateThread || composer.interruptibleRunId === null) return;
    return interruptTurn({
      environmentId: props.environmentId,
      input: { threadId: props.threadId, runId: composer.interruptibleRunId },
    });
  };

  const resumeQueue = async () => {
    await resumeThread({
      thread: shell,
      resumableRunId: composer.resumableRunId,
      queueHeld: composer.queueHeld,
      runtimeMode: composer.runtimeMode ?? shell.runtimeMode,
      interactionMode: composer.interactionMode ?? shell.interactionMode,
      modelSelection: composer.modelSelection,
      messageId: MessageId.make(uuidv4()),
      createdAt: new Date().toISOString(),
      setRuntimeMode,
      setInteractionMode,
      startTurn: continueThreadRun,
      resumeQueue: resumeThreadQueue,
    });
  };

  // Sending to a thread with an approval open declines it and redirects the agent, as the classic
  // screen does; approval feedback goes back as the answer instead.
  const sendMessage = async (
    followUp?: Parameters<typeof composer.onSendMessage>[0],
    stillSendable?: () => boolean,
  ) => {
    const approvals = requests.activePendingApprovals;
    const beforeDispatch = approvalsRedirect
      ? async (text: string, hasAttachmentsOrContext: boolean) => {
          if (stillSendable?.() === false || requests.respondingApprovalId !== null) return false;
          const target = approvals[0];
          if (target?.supportsFeedback) {
            if (hasAttachmentsOrContext) {
              Dialog.alert(
                gt("Approval feedback"),
                gt("Send approval feedback without attachments or added context."),
              );
              return false;
            }
            return (await sendApprovalFeedback(target, text, requests.onRespondToApproval))
              ? ("responded" as const)
              : false;
          }
          return (
            (await declinePendingApprovals(approvals, requests.onRespondToApproval)) &&
            stillSendable?.() !== false
          );
        }
      : undefined;
    let closingKeyboard = false;
    const messageId = await composer.onSendMessage(followUp, beforeDispatch, () => {
      if (!KeyboardController.isVisible()) return;
      closingKeyboard = true;
      props.onSendStart();
    });
    if (messageId === null) return messageId;
    tapHaptic();
    setUsageLimits(null);
    props.onSent(closingKeyboard);
    return messageId;
  };

  return (
    <>
      {composer.queuedRunEdit !== null ? (
        <Animated.View entering={PANEL_ENTERING} exiting={PANEL_EXITING}>
          <ComposerQueuedEditBanner
            saving={composer.isSavingQueuedEdit}
            onCancel={composer.cancelQueuedRunEdit}
          />
        </Animated.View>
      ) : null}
      {composer.feedbackSubmissions.map((submission) => (
        <ComposerFeedback
          key={submission.id}
          submission={submission}
          onDismiss={() => composer.dismissFeedback(submission.id)}
        />
      ))}
      {freshSessionAvailable ? <FreshSessionNotice threadKey={threadKey} /> : null}
      {canOperateThread ? (
        <ManagedRuntimeModeNotice
          threadKey={threadKey}
          threadRuntimeMode={selectedThread.runtimeMode}
          supportedRuntimeModes={
            serverConfig?.providers.find(
              (provider) => provider.instanceId === selectedThread.modelSelection.instanceId,
            )?.supportedRuntimeModes
          }
          policy={serverConfig?.managedPolicy}
        />
      ) : null}
      {composerError !== null ? (
        <Animated.View entering={PANEL_ENTERING} exiting={PANEL_EXITING}>
          <ComposerErrorNotice
            message={composerError}
            onDismiss={() => clearThreadComposerError(threadKey)}
          />
        </Animated.View>
      ) : null}
      {usageReport !== null && activeUserInput === null ? (
        <Animated.View style={styles.usage} entering={PANEL_ENTERING} exiting={PANEL_EXITING}>
          <ComposerUsageLimits
            report={usageReport}
            environmentId={props.environmentId}
            maxHeight={USAGE_LIMITS_MAX_HEIGHT}
            onClose={() => setUsageLimits(null)}
          />
        </Animated.View>
      ) : null}
      <View style={props.hidden ? styles.hidden : undefined}>
        <ThreadComposer
          canOperateThread={canOperateThread}
          placeholder={
            activeApproval
              ? activeApproval.supportsFeedback
                ? gt("Send feedback to decline this request")
                : gt("Send a message to decline and redirect the agent")
              : gt("Ask anything")
          }
          onChangeInteractionMode={composer.setInteractionMode}
          connectionState={connectionState}
          environmentLabel={savedConnection?.environmentLabel ?? null}
          selectedThread={selectedThread}
          compactBeforeSend={composer.compactBeforeSend}
          hasCompactableConversation={hasCompactableConversation && !composer.isCompacting}
          {...(freshSessionAvailable
            ? { onFreshSession: () => setFreshSessionPending(threadKey, true) }
            : {})}
          offersSideChat={
            composer.sideChatUnavailableReason === null &&
            canOperateThread &&
            composer.queuedRunEdit === null &&
            activeApproval === null &&
            activeUserInput === null
          }
          serverConfig={serverConfig}
          queueCount={composer.selectedThreadQueueCount}
          activeThreadBusy={composer.activeThreadBusy}
          redirectsApproval={approvalsRedirect}
          canStopThread={composer.interruptibleRunId !== null}
          environmentId={props.environmentId}
          projectCwd={selectedThreadCwd}
          draftKey={composer.composerDraftKey ?? undefined}
          followUpBehavior={approvalsRedirect ? "steer" : composer.followUpBehavior}
          canSteerActiveTurn={composer.canSteerActiveTurn}
          hidden={props.hidden}
          queuedEdit={
            composer.queuedRunEdit === null
              ? null
              : {
                  edit: composer.queuedRunEdit,
                  saving: composer.isSavingQueuedEdit,
                  onRemoveExistingAttachment: composer.onRemoveQueuedEditAttachment,
                }
          }
          bottomInset={composerBottomInset}
          onChangeDraftMessage={composer.onChangeDraftMessage}
          onPickDraftMedia={composer.onPickDraftMedia}
          onPickDraftFiles={composer.onPickDraftFiles}
          onNativePasteImages={composer.onNativePasteImages}
          onNativePasteText={composer.onNativePasteText}
          onRemoveDraftImage={composer.onRemoveDraftImage}
          onStopThread={() => void stopThread()}
          onResumeQueue={composer.canResume ? resumeQueue : null}
          onSendMessage={sendMessage}
          onShowUsageLimits={setUsageLimits}
          canSwitchProvider={composer.canSwitchThreadProvider}
        />
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  usage: { paddingHorizontal: 16, paddingBottom: 8 },
  hidden: { display: "none" },
});
