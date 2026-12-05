import { threadHandoffClosesComposer } from "@t3tools/client-runtime/state/peerLinks";
import { threadRuntimeHasInterruptibleRun } from "@t3tools/client-runtime/state/thread-execution";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { ThreadPendingUserInput } from "@t3tools/client-runtime/state/thread-requests";
import { AuthOrchestrationOperateScope, type ScopedThreadRef } from "@t3tools/contracts";
import { useState } from "react";
import {
  StyleSheet,
  View,
  useColorScheme,
  useWindowDimensions,
  type LayoutChangeEvent,
} from "react-native";
import { KeyboardStickyView } from "react-native-keyboard-controller";
import Animated, {
  FadeInDown,
  FadeOut,
  ReduceMotion,
  useDerivedValue,
  useSharedValue,
  type SharedValue,
} from "react-native-reanimated";

import { useComposerBottomInset } from "../../../../components/ComposerSurface";
import { scopedThreadKey } from "../../../../lib/scopedEntities";
import { useQuietThreadShell } from "../../../../state/entities";
import { useRemoteEnvironmentRuntime } from "../../../../state/use-remote-environment-registry";
import { useEnvironmentScope } from "../../../../state/session";
import { threadEnvironment } from "../../../../state/threads";
import { useAtomCommand } from "../../../../state/use-atom-command";
import { useSelectedThreadRequests } from "../../../../state/use-selected-thread-requests";
import { useSelectedThreadPendingRequests } from "../../../../state/use-thread-detail";
import { useSelectedThreadWorktree } from "../../../../state/use-selected-thread-worktree";
import { MatterMergeSettlePrompt } from "../../merge/MatterMergeSettlePrompt.matter";
import { PendingApprovalCard } from "../../../threads/PendingApprovalCard";
import { PendingUserInputCard } from "../../../threads/PendingUserInputCard";
import { useThreadTurnSubagents } from "../../../threads/ThreadAgentsSheet";
import { ThreadGuestShareBar } from "../../../threads/ThreadGuestShareBar";
import { ThreadHandoffCard } from "../../../threads/ThreadHandoffCard";
import { ThreadSideChatsRow } from "../../../threads/ThreadSideChatsRow";
import { UsageLimitRecoveryCard } from "../../../threads/UsageLimitRecoveryCard";
import { MATTER_CHAT_CARDS } from "./cards";
import { composerRestPadding } from "../composer/ComposerCard";
import { MatterChatComposer } from "../composer/MatterChatComposer";
import { CHAT_GROUND_RGB } from "./chatColors";
import { useMatterMotion } from "./chatMotion";
import { ChatWorkPill } from "./ChatWorkPill";
import { JumpToLatestButton } from "./JumpToLatestButton";

/** Each chat's dock height when it last laid out, and the bare composer's, kept for its next open. */
const dockHeights = new Map<string, number>();
let composerHeight: number | null = null;

/**
 * The dock height a chat opens with, before the dock measures itself: the chat's own last one,
 * else `questionRoom` while a question hides the composer, else the composer's alone, else
 * `estimate`. The transcript leaves this much room at its end.
 */
export function openingDockHeight(
  threadKey: string,
  estimate: number,
  questionRoom: number | null,
): number {
  return dockHeights.get(threadKey) ?? questionRoom ?? composerHeight ?? estimate;
}

/**
 * The question card answers in the transcript. Its typed answer or Skip is the way out; a
 * question with neither keeps the composer, whose Stop is then the only way out.
 */
function questionHidesComposer(question: ThreadPendingUserInput | null): boolean {
  return (
    question !== null &&
    (question.dismissible || question.questions.some((entry) => entry.allowCustomAnswer !== false))
  );
}

/**
 * Whether a question hides the composer. Until the thread's requests load, which on a cold open
 * can come after the first page draws, its shell says whether a question holds it. Secret and
 * link cards count as input there but keep the composer.
 */
export function shellAwaitsQuestion(shell: EnvironmentThreadShell | null): boolean {
  const request = shell?.source.pendingRuntimeRequest;
  return request?.kind === "user_input" && request.userOnly !== true;
}

/** Home's composer is the dock's, empty: its first height stands in until a chat's dock lays out. */
export function primeComposerHeight(height: number) {
  composerHeight ??= height;
}

const PANEL_ENTERING = FadeInDown.duration(200).reduceMotion(ReduceMotion.System);
const PANEL_EXITING = FadeOut.duration(120).reduceMotion(ReduceMotion.System);

/**
 * Everything pinned over the transcript's end: the jump button, the thread's notices and cards,
 * the whisper pill and the composer. Its height is the transcript's bottom inset. A send leaves the
 * keyboard up, as Messages does, and brings a reader scrolled away back to the new message.
 */
export function ChatComposerDock(props: {
  readonly thread: ScopedThreadRef;
  /** The dock's height over the list's end, set on every layout. */
  readonly contentInsetEndAdjustment: SharedValue<number>;
  readonly scrollMessageToEnd: (options: { readonly animated: boolean }) => void;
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
  const pendingRequests = useSelectedThreadPendingRequests();
  const shell = useQuietThreadShell(thread);
  const serverConfig = useRemoteEnvironmentRuntime(thread.environmentId)?.serverConfig ?? null;
  const turnSubagents = useThreadTurnSubagents(thread);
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
  const questionHasExit =
    pendingRequests === null ? shellAwaitsQuestion(shell) : questionHidesComposer(activeUserInput);
  const composerHidden = questionHasExit || handedOff;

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

  const measureOverlay = (event: LayoutChangeEvent) => {
    const { height } = event.nativeEvent.layout;
    dockHeights.set(scopedThreadKey(thread.environmentId, thread.threadId), height);
    if (height === props.contentInsetEndAdjustment.get()) return;
    props.contentInsetEndAdjustment.set(height);
  };

  return (
    <KeyboardStickyView
      pointerEvents="box-none"
      style={StyleSheet.absoluteFill}
      offset={{ closed: 0, opened: composerBottomInset }}
    >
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
            <Animated.View style={styles.request} entering={PANEL_ENTERING} exiting={PANEL_EXITING}>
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
          <ChatWorkPill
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
          <View
            onLayout={(event) => {
              if (!composerHidden) composerHeight = event.nativeEvent.layout.height;
            }}
          >
            {composerHidden ? null : <ComposerBackdrop />}
            <MatterChatComposer
              environmentId={thread.environmentId}
              threadId={thread.threadId}
              readOnly={!canOperateThread}
              hidden={composerHidden}
              onSent={() => props.scrollMessageToEnd({ animated: !reduced })}
            />
          </View>
          {questionHasExit && !handedOff ? (
            // The question answers in the transcript, whose end keeps the composer's gap to the
            // screen's edge, clear of the home indicator.
            <View style={{ height: composerRestPadding(composerBottomInset) }} />
          ) : null}
        </View>
      </View>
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
  // Starts above the card, so a line scrolling under its top edge fades instead of being cut.
  backdrop: { position: "absolute", left: 0, right: 0, top: -24, bottom: 0 },
  dock: { position: "absolute", left: 0, right: 0, bottom: 0 },
  overlay: { width: "100%" },
  // Centred over the composer, clear of its corners and of what folds open above it.
  jump: { position: "absolute", bottom: "100%", marginBottom: 16, alignSelf: "center" },
  request: { paddingHorizontal: 16, paddingBottom: 12, gap: 12 },
});
