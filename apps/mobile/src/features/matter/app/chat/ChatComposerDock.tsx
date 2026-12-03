import { threadHandoffClosesComposer } from "@t3tools/client-runtime/state/peerLinks";
import { threadRuntimeHasInterruptibleRun } from "@t3tools/client-runtime/state/thread-execution";
import { AuthOrchestrationOperateScope, type ScopedThreadRef } from "@t3tools/contracts";
import { useState } from "react";
import {
  StyleSheet,
  View,
  useColorScheme,
  useWindowDimensions,
  type LayoutChangeEvent,
} from "react-native";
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
import { useQuietThreadShell } from "../../../../state/entities";
import { useRemoteEnvironmentRuntime } from "../../../../state/use-remote-environment-registry";
import { useEnvironmentScope } from "../../../../state/session";
import { threadEnvironment } from "../../../../state/threads";
import { useAtomCommand } from "../../../../state/use-atom-command";
import { useSelectedThreadRequests } from "../../../../state/use-selected-thread-requests";
import { useSelectedThreadWorktree } from "../../../../state/use-selected-thread-worktree";
import { MatterMergeSettlePrompt } from "../../merge/MatterMergeSettlePrompt.matter";
import { MatterWhisperPill } from "../../ribbon/MatterWhisperPill.matter";
import { ComposerPopoverHost } from "../../../threads/ComposerPopoverHost";
import { PendingApprovalCard } from "../../../threads/PendingApprovalCard";
import { PendingUserInputCard } from "../../../threads/PendingUserInputCard";
import { useThreadTurnSubagents } from "../../../threads/ThreadAgentsSheet";
import { ThreadGuestShareBar } from "../../../threads/ThreadGuestShareBar";
import { ThreadHandoffCard } from "../../../threads/ThreadHandoffCard";
import { ThreadSideChatsRow } from "../../../threads/ThreadSideChatsRow";
import { UsageLimitRecoveryCard } from "../../../threads/UsageLimitRecoveryCard";
import { MATTER_CHAT_CARDS } from "./cards";
import { CHAT_GROUND_RGB } from "./chatColors";
import { ChatComposer } from "./ChatComposer";
import { useMatterMotion } from "./chatMotion";
import { JumpToLatestButton } from "./JumpToLatestButton";

const PANEL_ENTERING = FadeInDown.duration(200).reduceMotion(ReduceMotion.System);
const PANEL_EXITING = FadeOut.duration(120).reduceMotion(ReduceMotion.System);

/**
 * Everything pinned over the transcript's end: the jump button, the thread's notices and cards,
 * the whisper pill and the composer. Its height is the transcript's bottom inset, and it runs the
 * send choreography (close the keyboard, then follow the new message in).
 */
export function ChatComposerDock(props: {
  readonly thread: ScopedThreadRef;
  /** The dock's height over the list's end, set on every layout. */
  readonly contentInsetEndAdjustment: SharedValue<number>;
  /** The dock's height changed. */
  readonly onResize: () => void;
  readonly scrollMessageToEnd: (options: {
    readonly animated: boolean;
    readonly closeKeyboard: boolean;
  }) => Promise<void>;
  readonly freeze: SharedValue<boolean>;
  readonly onSendingChange: (sending: boolean) => void;
  readonly jumpVisible: boolean;
  readonly onJumpToLatest: () => void;
}) {
  const { thread } = props;
  const { reduced } = useMatterMotion();
  const windowHeight = useWindowDimensions().height;
  const composerBottomInset = useComposerBottomInset();
  const canOperateThread = useEnvironmentScope(thread.environmentId, AuthOrchestrationOperateScope);
  const { selectedThreadCwd } = useSelectedThreadWorktree();
  const requests = useSelectedThreadRequests();
  const shell = useQuietThreadShell(thread);
  const serverConfig = useRemoteEnvironmentRuntime(thread.environmentId)?.serverConfig ?? null;
  const turnSubagents = useThreadTurnSubagents(thread);
  const popoverHeight = useSharedValue(0);
  const userInputMaxHeight = useDerivedValue(() => windowHeight * 0.55);
  const userInputProgress = useSharedValue(1);
  const userInputCoverage = useSharedValue(0);
  const [userInputCollapsed, setUserInputCollapsed] = useState(false);
  const [stopPending, setStopPending] = useState(false);

  const interruptTurn = useAtomCommand(threadEnvironment.interruptTurn, {
    label: "thread interrupt",
    reportFailure: false,
  });

  if (shell === null) return null;
  const activeApproval = requests.activePendingApproval;
  const activeUserInput = requests.activePendingUserInput;
  const handedOff = threadHandoffClosesComposer(shell.handoff);
  const composerHidden = activeUserInput !== null || handedOff;

  const stopThread = () => {
    const runId = threadRuntimeHasInterruptibleRun(shell.runtime)
      ? (shell.runtime?.activeRunId ?? null)
      : null;
    if (!canOperateThread || runId === null) return;
    return interruptTurn({
      environmentId: thread.environmentId,
      input: { threadId: thread.threadId, runId },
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

  const onSent = (closingKeyboard: boolean) => {
    // Commit the new row before UIKit picks the closing scroll offset, then follow it down.
    requestAnimationFrame(() => {
      void (closingKeyboard ? KeyboardController.dismiss() : Promise.resolve())
        .then(() => props.scrollMessageToEnd({ animated: !reduced, closeKeyboard: false }))
        .catch(() => props.freeze.set(false))
        .finally(() => props.onSendingChange(false));
    });
  };

  const measureOverlay = (event: LayoutChangeEvent) => {
    const { height } = event.nativeEvent.layout;
    if (height === props.contentInsetEndAdjustment.get()) return;
    props.contentInsetEndAdjustment.set(height);
    props.onResize();
  };

  return (
    <KeyboardStickyView
      pointerEvents="box-none"
      style={StyleSheet.absoluteFill}
      offset={{ closed: 0, opened: composerBottomInset }}
    >
      {/* The classic composer's menus float in this host. */}
      <ComposerPopoverHost hidden={composerHidden} popoverHeight={popoverHeight}>
        <View pointerEvents="box-none" style={styles.dock}>
          <View onLayout={measureOverlay} style={styles.overlay}>
            <JumpToLatestButton
              visible={props.jumpVisible}
              onPress={props.onJumpToLatest}
              style={styles.jump}
            />
            <View style={handedOff ? { paddingBottom: composerBottomInset } : undefined}>
              <ThreadHandoffCard thread={shell} />
            </View>
            <UsageLimitRecoveryCard
              key={shell.latestRun?.runId}
              thread={shell}
              environmentId={thread.environmentId}
            />
            <ThreadGuestShareBar threadRef={thread} canOperateThread={canOperateThread} />
            <ThreadSideChatsRow environmentId={thread.environmentId} threadId={thread.threadId} />
            <MatterMergeSettlePrompt
              thread={shell}
              serverConfig={serverConfig}
              canOperateThread={canOperateThread}
            />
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
              backgroundTasks={shell.pendingBackgroundTasks}
              providers={serverConfig?.providers}
              stop={{
                enabled: canOperateThread,
                pending: stopPending,
                run: () => void stopBackgroundWork(),
              }}
            />
            <View>
              {composerHidden ? null : <ComposerBackdrop />}
              <ChatComposer
                environmentId={thread.environmentId}
                threadId={thread.threadId}
                readOnly={!canOperateThread}
                hidden={composerHidden}
                onSendStart={() => props.onSendingChange(true)}
                onSent={onSent}
              />
            </View>
          </View>
        </View>
      </ComposerPopoverHost>
    </KeyboardStickyView>
  );
}

/**
 * The page fading out behind the floating composer, so text scrolling under it doesn't show
 * through its margins and the strip below it. Static: it never repaints while the list scrolls.
 */
function ComposerBackdrop() {
  const page = useColorScheme() === "dark" ? CHAT_GROUND_RGB.dark : CHAT_GROUND_RGB.light;
  return (
    <View
      pointerEvents="none"
      style={[
        styles.backdrop,
        {
          experimental_backgroundImage: `linear-gradient(to bottom, rgba(${page}, 0) 0%, rgba(${page}, 0.92) 45%, rgb(${page}) 70%)`,
        },
      ]}
    />
  );
}

const styles = StyleSheet.create({
  backdrop: { position: "absolute", left: 0, right: 0, top: 12, bottom: 0 },
  dock: { position: "absolute", left: 0, right: 0, bottom: 0 },
  overlay: { width: "100%" },
  // Centred over the composer, clear of its corners and of what folds open above it.
  jump: { position: "absolute", bottom: "100%", marginBottom: 16, alignSelf: "center" },
  request: { paddingHorizontal: 16, paddingBottom: 12, gap: 12 },
});
