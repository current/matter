import { useAtomValue } from "@effect/atom-react";
import {
  declinePendingApprovals,
  sendApprovalFeedback,
} from "@t3tools/client-runtime/state/thread-requests";
import { threadHandoffClosesComposer } from "@t3tools/client-runtime/state/peerLinks";
import {
  AuthOrchestrationOperateScope,
  MessageId,
  type ScopedThreadRef,
  type UsageLimitsReport,
} from "@t3tools/contracts";
import { collectProviderUsageLimits } from "@t3tools/shared/usageLimits";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { StyleSheet, View, useWindowDimensions, type LayoutChangeEvent } from "react-native";
import { KeyboardController, KeyboardStickyView } from "react-native-keyboard-controller";
import Animated, {
  FadeInDown,
  FadeOut,
  ReduceMotion,
  useDerivedValue,
  useSharedValue,
  type SharedValue,
} from "react-native-reanimated";

import { useComposerBottomInset } from "../../../../components/ComposerSurface";
import * as Dialog from "../../../../components/ui/Dialog";
import { uuidv4 } from "../../../../lib/uuid";
import { useQuietThreadShell } from "../../../../state/entities";
import {
  useRemoteEnvironmentRuntime,
  useSavedRemoteConnection,
} from "../../../../state/use-remote-environment-registry";
import { useEnvironmentScope } from "../../../../state/session";
import { threadEnvironment } from "../../../../state/threads";
import {
  clearThreadComposerError,
  threadComposerErrorsAtom,
} from "../../../../state/thread-composer-error";
import { useAtomCommand } from "../../../../state/use-atom-command";
import { setFreshSessionPending } from "../../../../state/use-composer-drafts";
import { useSelectedThreadRequests } from "../../../../state/use-selected-thread-requests";
import { useSelectedThreadWorktree } from "../../../../state/use-selected-thread-worktree";
import { useThreadComposerState } from "../../../../state/use-thread-composer-state";
import { scopedThreadKey } from "../../../../lib/scopedEntities";
import { MatterMergeSettlePrompt } from "../../merge/MatterMergeSettlePrompt.matter";
import { MatterWhisperPill } from "../../ribbon/MatterWhisperPill.matter";
import { ComposerErrorNotice } from "../../../threads/ComposerErrorNotice";
import { ComposerFeedback } from "../../../threads/ComposerFeedback";
import { ComposerPopoverHost } from "../../../threads/ComposerPopoverHost";
import { ComposerQueuedEditBanner } from "../../../threads/ComposerQueuedEdit";
import { ComposerUsageLimits } from "../../../threads/ComposerUsageLimits";
import { FreshSessionNotice } from "../../../threads/FreshSessionNotice";
import { ManagedRuntimeModeNotice } from "../../../threads/ManagedRuntimeModeNotice";
import { PendingApprovalCard } from "../../../threads/PendingApprovalCard";
import { PendingUserInputCard } from "../../../threads/PendingUserInputCard";
import { resumeThread } from "../../../threads/resume-thread";
import { useThreadTurnSubagents } from "../../../threads/ThreadAgentsSheet";
import { ThreadComposer } from "../../../threads/ThreadComposer";
import { ThreadGuestShareBar } from "../../../threads/ThreadGuestShareBar";
import { ThreadHandoffCard } from "../../../threads/ThreadHandoffCard";
import { ThreadSideChatsRow } from "../../../threads/ThreadSideChatsRow";
import { UsageLimitRecoveryCard } from "../../../threads/UsageLimitRecoveryCard";
import { useStartSideChat } from "../../../threads/useStartSideChat";
import { MATTER_CHAT_CARDS } from "./cards";
import { useMatterMotion } from "./chatMotion";
import { JumpToLatestButton } from "./JumpToLatestButton";
import { tapHaptic } from "../ui/haptics";
import { useLayoutMargin } from "../ui/tokens";

const PANEL_ENTERING = FadeInDown.duration(200).reduceMotion(ReduceMotion.System);
const PANEL_EXITING = FadeOut.duration(120).reduceMotion(ReduceMotion.System);
const USAGE_LIMITS_MAX_HEIGHT = 320;

/**
 * The thread's composer, mounted as the classic thread screen mounts it, with the notices that
 * stack above it. It owns the controller that re-renders on every streamed token, so that work
 * stays here and never reaches the transcript.
 */
export function ChatComposer(props: {
  readonly thread: ScopedThreadRef;
  /** The composer's height over the list's end, set on every layout. */
  readonly contentInsetEndAdjustment: SharedValue<number>;
  readonly scrollMessageToEnd: (options: {
    readonly animated: boolean;
    readonly closeKeyboard: boolean;
  }) => Promise<void>;
  readonly freeze: SharedValue<boolean>;
  readonly onSendingChange: (sending: boolean) => void;
  readonly jumpVisible: boolean;
  readonly onJumpToLatest: () => void;
}) {
  const gt = useGT();
  const { thread } = props;
  const threadKey = scopedThreadKey(thread.environmentId, thread.threadId);
  const { reduced } = useMatterMotion();
  const margin = useLayoutMargin();
  const windowHeight = useWindowDimensions().height;
  const composerBottomInset = useComposerBottomInset();
  const canOperateThread = useEnvironmentScope(thread.environmentId, AuthOrchestrationOperateScope);
  const { selectedThreadCwd } = useSelectedThreadWorktree();
  const startSideChat = useStartSideChat();
  const composer = useThreadComposerState({ startSideChat });
  const requests = useSelectedThreadRequests();
  const shell = useQuietThreadShell(thread);
  const runtime = useRemoteEnvironmentRuntime(thread.environmentId);
  const savedConnection = useSavedRemoteConnection(thread.environmentId);
  const serverConfig = runtime?.serverConfig ?? null;
  const connectionState = runtime?.connectionState ?? "available";
  const turnSubagents = useThreadTurnSubagents(thread);
  const composerError = useAtomValue(threadComposerErrorsAtom)[threadKey]?.message ?? null;
  const popoverHeight = useSharedValue(0);
  const userInputMaxHeight = useDerivedValue(() => windowHeight * 0.55);
  const userInputProgress = useSharedValue(1);
  const userInputCoverage = useSharedValue(0);
  const [userInputCollapsed, setUserInputCollapsed] = useState(false);
  const [usageLimits, setUsageLimits] = useState<UsageLimitsReport | null>(null);
  const [stopPending, setStopPending] = useState(false);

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
  const composerHidden =
    activeUserInput !== null || threadHandoffClosesComposer(selectedThread.handoff);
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
      environmentId: thread.environmentId,
      input: { threadId: thread.threadId, runId: composer.interruptibleRunId },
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

  const stopBackgroundWork = async () => {
    if (stopPending || !canOperateThread) return;
    setStopPending(true);
    await interruptTurn({
      environmentId: thread.environmentId,
      input: { threadId: thread.threadId },
    });
    setStopPending(false);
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
      props.onSendingChange(true);
    });
    if (messageId === null) return messageId;
    tapHaptic();
    setUsageLimits(null);
    // Commit the new row before UIKit picks the closing scroll offset, then follow it down.
    requestAnimationFrame(() => {
      void (closingKeyboard ? KeyboardController.dismiss() : Promise.resolve())
        .then(() => props.scrollMessageToEnd({ animated: !reduced, closeKeyboard: false }))
        .catch(() => props.freeze.set(false))
        .finally(() => props.onSendingChange(false));
    });
    return messageId;
  };

  const measureOverlay = (event: LayoutChangeEvent) => {
    props.contentInsetEndAdjustment.set(event.nativeEvent.layout.height);
  };

  return (
    <KeyboardStickyView
      pointerEvents="box-none"
      style={StyleSheet.absoluteFill}
      offset={{ closed: 0, opened: composerBottomInset }}
    >
      <ComposerPopoverHost hidden={composerHidden} popoverHeight={popoverHeight}>
        <View pointerEvents="box-none" style={styles.dock}>
          <View onLayout={measureOverlay} style={styles.overlay}>
            <JumpToLatestButton
              visible={props.jumpVisible}
              onPress={props.onJumpToLatest}
              style={[styles.jump, { right: margin }]}
            />
            {composer.queuedRunEdit !== null ? (
              <Animated.View entering={PANEL_ENTERING} exiting={PANEL_EXITING}>
                <ComposerQueuedEditBanner
                  saving={composer.isSavingQueuedEdit}
                  onCancel={composer.cancelQueuedRunEdit}
                />
              </Animated.View>
            ) : null}
            <View
              style={
                threadHandoffClosesComposer(selectedThread.handoff)
                  ? { paddingBottom: composerBottomInset }
                  : undefined
              }
            >
              <ThreadHandoffCard thread={selectedThread} />
            </View>
            <UsageLimitRecoveryCard
              key={selectedThread.latestRun?.runId}
              thread={selectedThread}
              environmentId={thread.environmentId}
            />
            <ThreadGuestShareBar threadRef={thread} canOperateThread={canOperateThread} />
            <ThreadSideChatsRow environmentId={thread.environmentId} threadId={thread.threadId} />
            {composer.feedbackSubmissions.map((submission) => (
              <ComposerFeedback
                key={submission.id}
                submission={submission}
                onDismiss={() => composer.dismissFeedback(submission.id)}
              />
            ))}
            <MatterMergeSettlePrompt
              thread={selectedThread}
              serverConfig={serverConfig}
              canOperateThread={canOperateThread}
            />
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
                  environmentId={thread.environmentId}
                  maxHeight={USAGE_LIMITS_MAX_HEIGHT}
                  onClose={() => setUsageLimits(null)}
                />
              </Animated.View>
            ) : null}
            {/* Package C's cards answer these in the transcript; until one is registered, the
                classic cards answer them here. */}
            {activeApproval !== null && MATTER_CHAT_CARDS.approval_request === undefined ? (
              <Animated.View
                style={styles.request}
                entering={PANEL_ENTERING}
                exiting={PANEL_EXITING}
              >
                <PendingApprovalCard
                  canOperateThread={canOperateThread}
                  approval={activeApproval}
                  respondingApprovalId={requests.respondingApprovalId}
                  onRespond={requests.onRespondToApproval}
                />
              </Animated.View>
            ) : null}
            {activeUserInput !== null && MATTER_CHAT_CARDS.user_input_request === undefined ? (
              <Animated.View
                style={[styles.request, { paddingBottom: composerBottomInset }]}
                entering={PANEL_ENTERING}
                exiting={PANEL_EXITING}
              >
                <PendingUserInputCard
                  environmentId={thread.environmentId}
                  threadId={thread.threadId}
                  workspaceRoot={selectedThreadCwd}
                  canOperateThread={canOperateThread}
                  pendingUserInput={activeUserInput}
                  maxHeight={userInputMaxHeight}
                  collapsed={userInputCollapsed}
                  onToggleCollapsed={() => setUserInputCollapsed((value) => !value)}
                  onStopThread={stopThread}
                  cardProgress={userInputProgress}
                  cardCoverage={userInputCoverage}
                  drafts={requests.activePendingUserInputDrafts}
                  answers={requests.activePendingUserInputAnswers}
                  respondingUserInputId={requests.respondingUserInputId}
                  onSelectOption={requests.onSelectUserInputOption}
                  onChangeCustomAnswer={requests.onChangeUserInputCustomAnswer}
                  onSubmit={requests.onSubmitUserInput}
                  onDismiss={requests.onDismissUserInput}
                />
              </Animated.View>
            ) : null}
            <MatterWhisperPill
              environmentId={thread.environmentId}
              threadId={thread.threadId}
              subagents={turnSubagents?.subagents ?? []}
              backgroundTasks={selectedThread.pendingBackgroundTasks}
              providers={serverConfig?.providers}
              stop={{
                enabled: canOperateThread,
                pending: stopPending,
                run: () => void stopBackgroundWork(),
              }}
            />
            <View style={composerHidden ? styles.hidden : undefined}>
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
                environmentId={thread.environmentId}
                projectCwd={selectedThreadCwd}
                draftKey={composer.composerDraftKey ?? undefined}
                followUpBehavior={approvalsRedirect ? "steer" : composer.followUpBehavior}
                canSteerActiveTurn={composer.canSteerActiveTurn}
                hidden={composerHidden}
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
          </View>
        </View>
      </ComposerPopoverHost>
    </KeyboardStickyView>
  );
}

const styles = StyleSheet.create({
  dock: { position: "absolute", left: 0, right: 0, bottom: 0 },
  overlay: { width: "100%" },
  jump: { position: "absolute", bottom: "100%", marginBottom: 12 },
  usage: { paddingHorizontal: 16, paddingBottom: 8 },
  request: { paddingHorizontal: 16, paddingBottom: 12, gap: 12 },
  hidden: { display: "none" },
});
