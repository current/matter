import { isQueuedChatSend } from "@t3tools/client-runtime/matter/chat-scroll";
import { threadRuntimeIsActive } from "@t3tools/client-runtime/state/models";
import { useAtomValue } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import { Atom } from "effect/reactivity";
import { acknowledgedThreadMessagesAtom } from "../../../../state/acknowledged-thread-messages";
import { useThreadOutboxMessages } from "../../../../state/use-thread-outbox";
import { useChatCreationDetail } from "./chatCreation";
import { QUEUED_EDGE, QueuedPreview, QueuedTrace, useQueuedCount } from "./QueuedPreview";
import type { ChatScrollState } from "@t3tools/client-runtime/matter/chat-scroll";
import { ReadAloudBar } from "../../../read-aloud/ReadAloudBar";
import { threadHandoffClosesComposer } from "@t3tools/client-runtime/state/peerLinks";
import { threadRuntimeHasInterruptibleRun } from "@t3tools/client-runtime/state/thread-execution";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { ThreadPendingUserInput } from "@t3tools/client-runtime/state/thread-requests";
import {
  AuthOrchestrationOperateScope,
  isProviderNativeSubagentThread,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import { use, useEffect, useLayoutEffect, useRef, useState } from "react";
import { StyleSheet, View, useWindowDimensions, type LayoutChangeEvent } from "react-native";
import {
  KeyboardStickyView,
  useKeyboardState,
  useReanimatedKeyboardAnimation,
} from "react-native-keyboard-controller";
import Animated, {
  Easing,
  FadeInDown,
  FadeOut,
  ReduceMotion,
  useAnimatedReaction,
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";

import { usePageSlideDock } from "../navigation/PageSlideLayout";
import { questionTakesChoicesOnly } from "../composer/composerLogic";
import { oneRowDown, useShortKeyboardPage } from "../composer/oneRowBox";
import { useComposerBottomInset } from "../../../../components/ComposerSurface";
import { scopedThreadKey } from "../../../../lib/scopedEntities";
import { useQuietThreadShell, useSideChats } from "../../../../state/entities";
import { useRemoteEnvironmentRuntime } from "../../../../state/use-remote-environment-registry";
import { useEnvironmentScope } from "../../../../state/session";
import { environmentThreadDetails, threadEnvironment } from "../../../../state/threads";
import { useAtomCommand } from "../../../../state/use-atom-command";
import { useSelectedThreadRequests } from "../../../../state/use-selected-thread-requests";
import { useSelectedThreadPendingRequests } from "../../../../state/use-thread-detail";
import { useSelectedThreadWorktree } from "../../../../state/use-selected-thread-worktree";
import { MatterMergeSettlePrompt } from "../../merge/MatterMergeSettlePrompt.matter";
import { PendingApprovalCard } from "../../../threads/PendingApprovalCard";
import { PendingUserInputCard } from "../../../threads/PendingUserInputCard";
import { useThreadTurnSubagents } from "../../ribbon/useThreadTurnSubagents";
import { ThreadGuestShareBar } from "../../../threads/ThreadGuestShareBar";
import { ThreadHandoffCard } from "../../../threads/ThreadHandoffCard";
import { MissingWorkspaceCard } from "../../../threads/ThreadWorkspaceSheet";
import { useMissingWorkspace } from "../../../threads/useThreadWorkspace";
import { UsageLimitRecoveryCard } from "../../../threads/UsageLimitRecoveryCard";
import { MATTER_CHAT_CARDS } from "./cards";
import { composerKeyboardOffset, useComposerRestPadding } from "../composer/ComposerCard";
import { ComposerFold } from "../composer/ComposerFold";
import { animateComposerValue } from "../composer/composerMotion";
import { MachineAwayNotice } from "../composer/ComposerNotices";
import { MatterChatComposer } from "../composer/MatterChatComposer";
import { machinesAwayAtom } from "../machines/machinesAwayAtom";
import { useMachineAway } from "../machines/useMachineAway";
import { tabletopPadOverKeyboard } from "../navigation/shellLayout";
import { useTabletopPad } from "../navigation/TabletopDeck";
import { OrchestrateAsksLane, useOpenAsks } from "../orchestrate/OrchestrateAsksLane";
import { CALL_ROW_HEIGHT, LiveCallLane, useLaneCall } from "../phone/LiveCallLane";
import {
  useChatColumn,
  useBarReach,
  useLayoutMargin,
  useAccessibilityTextSize,
} from "../ui/tokens";
import { useMatterReply } from "../../replies/matterReplies";
import { KEYS_MIN_HEIGHT, useSoftwareKeyboard } from "../ui/useSoftwareKeyboard";
import { useVoiceModeInChat } from "../voice/voiceModeStore";
import { ChatFocusedReplyStage } from "./ChatFocusedReply";
import { useChatGround } from "./chatColors";
import { useMatterMotion } from "./chatMotion";
import { useBotChat } from "./bot/BotChatContext";
import { DUO_STAGE, useDuoStage } from "./bot/duoStage";
import { ChatBand, CHAT_BAND, ChatLiveLine, useChatLine, useShownChatLine } from "./ChatLiveLine";
import { ChatBandContext, useBandAbove } from "./chatBandSpace";
import { DockGround, JUMP_GAP } from "./DockGround";
import { DOCK_ARROW, type DockKeyboard } from "./dockKeyboard";
import { ChatWorkPill, PILL_HEIGHT, useChatWork } from "./ChatWorkPill";
import { CrampedChatContext } from "./crampedChat";
import { DockJump } from "./DockJump";
import { Presence } from "./JumpToLatestButton";
import { SubagentBar } from "./SubagentBar";
import { unsentSendsAtom } from "./unsentSends";

const NO_QUEUE = Atom.make(null);

const NO_ITEMS = Atom.make([]);
const NO_IDS: ReadonlySet<string> = new Set();
/** How long a message on its way into the running turn may take before it shows as waiting. */
const LATE_MS = 1000;

/** Of messages on their way (ids joined by spaces), the ones that have been for `LATE_MS`. */
function useLateMessages(waiting: string): ReadonlySet<string> {
  const [late, setLate] = useState(NO_IDS);
  if (waiting === "" && late.size > 0) setLate(NO_IDS);
  const since = useRef<ReadonlyMap<string, number>>(new Map());
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- times each message on a real clock
  useEffect(() => {
    const now = Date.now();
    const ids = waiting === "" ? [] : waiting.split(" ");
    since.current = new Map(ids.map((id) => [id, since.current.get(id) ?? now]));
    const timers = Array.from(since.current, ([id, from]) =>
      setTimeout(() => setLate((ids) => new Set(ids).add(id)), from + LATE_MS - now),
    );
    return () => timers.forEach(clearTimeout);
  }, [waiting]);
  return late;
}

function useQueuedMessage(thread: ScopedThreadRef, busy: boolean) {
  const { detailRef } = useChatCreationDetail(thread);
  const queue = useAtomValue(
    detailRef ? environmentThreadDetails.queueWorkflowAtom(detailRef) : NO_QUEUE,
  );
  const threadKey = scopedThreadKey(thread.environmentId, thread.threadId);
  const outbox = useThreadOutboxMessages()[threadKey] ?? [];
  // Acknowledged messages stay listed until the thread catches up with them.
  const acknowledged = useAtomValue(acknowledgedThreadMessagesAtom).filter(
    (message) => scopedThreadKey(message.environmentId, message.threadId) === threadKey,
  );
  const sent = [...acknowledged, ...outbox].filter((message) =>
    isQueuedChatSend(busy, message.dispatchMode),
  );
  // Their list lets go a commit after the message's own row has joined the chat.
  const joined = useAtomValue(
    detailRef && sent.length > 0
      ? environmentThreadDetails.timelineVisibleTurnItemsAtom(detailRef)
      : NO_ITEMS,
    (entries) =>
      entries
        .flatMap(({ item }) =>
          item.type === "user_message" && sent.some(({ messageId }) => messageId === item.messageId)
            ? item.messageId
            : [],
        )
        .join(" "),
  ).split(" ");
  // One the machine was away for is a bubble in the chat already.
  const unsent = useAtomValue(unsentSendsAtom);
  const waiting = sent.filter(
    ({ messageId }) => !joined.includes(messageId) && !unsent.has(messageId),
  );
  const away = useMachineAway(thread.environmentId) !== null;
  // One on its way into the running turn mostly joins it within moments: shown at once, it would
  // flash. While the machine is away it isn't on its way yet.
  const late = useLateMessages(
    away
      ? ""
      : waiting
          .filter((message) => message.dispatchMode === "steer")
          .map((message) => message.messageId)
          .join(" "),
  );
  const pending = waiting.filter(
    (message) => message.dispatchMode === "queue" || late.has(message.messageId),
  );
  const runs = queue?.queuedRuns ?? [];
  return {
    text: runs[0]?.text ?? pending[0]?.text ?? null,
    opens: runs.length > 0,
    count: new Set([...runs, ...pending].map((message) => message.messageId)).size,
  };
}

function QueuedMessage(props: {
  readonly text: string | null;
  readonly count: number;
  readonly onOpen: (() => void) | undefined;
  readonly height: SharedValue<number>;
}) {
  const { text, count } = props;
  // Kept while the line folds away, so it never folds empty.
  const [shown, setShown] = useState({ text, count });
  if (text !== null && (text !== shown.text || count !== shown.count)) setShown({ text, count });
  return (
    <ComposerFold open={text !== null} anchor="bottom" height={props.height}>
      <QueuedPreview
        text={text ?? shown.text ?? ""}
        count={text === null ? shown.count : count}
        onPress={props.onOpen}
      />
    </ComposerFold>
  );
}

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
  pillRoom: number | null,
): number {
  const kept = dockHeights.get(threadKey);
  if (kept !== undefined) return kept;
  return CHAT_BAND.room + (questionRoom ?? pillRoom ?? composerHeight ?? estimate);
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
const LINE_OUT = { duration: 80, reduceMotion: ReduceMotion.Never } as const;
const LINE_IN = { duration: 260, easing: Easing.in(Easing.quad), reduceMotion: ReduceMotion.Never };

/**
 * Everything pinned over the transcript's end: the jump button, the thread's notices and cards,
 * the whisper pill and the composer. Its height is the transcript's bottom inset. A send leaves the
 * keyboard up, as Messages does, and brings a reader scrolled away back to the new message.
 */
export function ChatComposerDock(props: {
  readonly pane: string;
  readonly thread: ScopedThreadRef;
  /** The dock's height over the list's end, set on every layout. */
  readonly contentInsetEndAdjustment: SharedValue<number>;
  readonly dockKeyboard: DockKeyboard;
  readonly pill: ChatScrollState["pill"];
  readonly onJumpToLatest: () => void;
}) {
  const { thread, dockKeyboard } = props;
  const bot = useBotChat();
  const threadKey = scopedThreadKey(thread.environmentId, thread.threadId);
  const replyActive = useMatterReply(threadKey) !== null;
  const windowHeight = useWindowDimensions().height;
  const largeText = useAccessibilityTextSize();
  const layoutMargin = useLayoutMargin();
  const stage = useDuoStage();
  const margin = stage ? DUO_STAGE.composer.leading : layoutMargin;
  // The card keeps to the transcript's column on a page wider than it (the Duo's inner display).
  const composerColumn = {
    width: "100%",
    maxWidth: useChatColumn() + 2 * margin,
  } as const;
  // Beside the bar the card starts or ends on it, as the transcript does.
  const barReach = useBarReach();
  const reach = stage
    ? { left: 0, right: DUO_STAGE.composer.leading - DUO_STAGE.composer.trailing }
    : barReach;
  const dockFrame = usePageSlideDock(reach.left, reach.right);
  const composerBottomInset = useComposerBottomInset();
  const restPadding = useComposerRestPadding(stage !== null);
  const canOperateThread = useEnvironmentScope(thread.environmentId, AuthOrchestrationOperateScope);
  const { selectedThreadCwd } = useSelectedThreadWorktree();
  const requests = useSelectedThreadRequests();
  const pendingRequests = useSelectedThreadPendingRequests();
  const shell = useQuietThreadShell(thread);
  const missingWorkspace = useMissingWorkspace(shell);
  const serverConfig = useRemoteEnvironmentRuntime(thread.environmentId)?.serverConfig ?? null;
  const turnSubagents = useThreadTurnSubagents(thread);
  const userInputMaxHeight = useDerivedValue(() => windowHeight * 0.55);
  const userInputProgress = useSharedValue(1);
  const userInputCoverage = useSharedValue(0);
  const [userInputCollapsed, setUserInputCollapsed] = useState(false);
  const [stopPending, setStopPending] = useState(false);
  // In the Duo's tabletop pose the composer is a pad filling the deck under its bar. The software
  // keyboard covers the whole deck as it rises, so the pad folds to the card's own height and
  // rides it up above the crease.
  const pad = useTabletopPad();
  const keyboard = useReanimatedKeyboardAnimation();
  // Always applied: Reanimated keeps the last height an animated style set after it leaves the
  // style, so the dock would stay the pad's height once the Duo unfolds.
  const padStyle = useAnimatedStyle(() => ({
    minHeight: tabletopPadOverKeyboard(pad, -keyboard.height.get()),
  }));
  // The deck's bar holds the jump button while the keyboard is down.
  const keyboardShown = useKeyboardState((state) => state.isVisible);
  const cramped = use(CrampedChatContext);
  const voiceHere = useVoiceModeInChat(thread.environmentId, thread.threadId);

  // The queued line leaves while a turn streams, when layout events reach a busy JS thread late and
  // the chat would drop by the whole line at once. So the dock is measured without the line, whose
  // height joins on the UI thread as it animates.
  const { contentInsetEndAdjustment } = props;
  const ownLine = useSharedValue(0);
  const queuedHeight = use(ChatBandContext)?.queuedLine ?? ownLine;
  const restHeight = useSharedValue(-1);
  const restParts = useRef<{ above?: number; below?: number }>({});
  const aboveHeight = useSharedValue(0);
  const bandTop = useSharedValue(0);
  const measureRest = (part: "above" | "below") => (event: LayoutChangeEvent) => {
    const { height } = event.nativeEvent.layout;
    // The message box turns inside a height that stays, but for a pixel's rounding.
    if (Math.abs((restParts.current[part] ?? -1) - height) < 0.5) return;
    restParts.current[part] = height;
    const { above, below } = restParts.current;
    if (above !== undefined) aboveHeight.set(above);
    if (above !== undefined && below !== undefined) restHeight.set(above + below);
  };
  const overBand = useDerivedValue(() => aboveHeight.get() + queuedHeight.get() + bandTop.get());
  useBandAbove(overBand);
  useAnimatedReaction(
    () => (pad > 0 || restHeight.get() < 0 ? null : restHeight.get() + queuedHeight.get()),
    (height) => {
      if (height !== null) contentInsetEndAdjustment.set(height);
    },
  );

  // Until its machine is back nobody can say what goes on in the chat, or answer what it asks.
  const away = useAtomValue(machinesAwayAtom, (machines) => machines.has(thread.environmentId));
  const saidWork = useChatWork({
    ...thread,
    subagents: turnSubagents?.subagents ?? [],
    backgroundTasks: shell?.pendingBackgroundTasks ?? [],
  });
  const work = away ? null : saidWork;
  const works = work !== null && work.summary.agents.length + work.summary.commands.length > 0;
  const awaitingUser = away
    ? false
    : pendingRequests === null
      ? shell?.hasPendingApprovals === true || shell?.hasPendingUserInput === true
      : pendingRequests.approvals.length > 0 || pendingRequests.userInputs.length > 0;
  const { line: chatLine, clock } = useChatLine({
    away,
    thread,
    pane: props.pane,
    shell,
    awaitingUser,
    pill: works,
  });
  const pill = !replyActive && (pad === 0 || keyboardShown) ? props.pill : null;
  // Handed off, a chat has no composer, and nothing works in it.
  const handedOff = threadHandoffClosesComposer(shell?.handoff ?? null);
  const questionHasExit =
    pendingRequests === null
      ? !away && shellAwaitsQuestion(shell)
      : questionHidesComposer(requests.activePendingUserInput);
  const composerHidden = questionHasExit || handedOff;
  const bandRoom =
    handedOff || (cramped && composerHidden) ? 0 : stage ? DUO_STAGE.workRoom : CHAT_BAND.room;

  // With the keyboard up a short page keeps one row over the message box: the agents pill's, which
  // says that work goes on, else the line's own. Side chats, asks and a call, which say nothing of the
  // work, take the row only while it is empty.
  const shortPage = useShortKeyboardPage();
  const short = pad === 0 && shortPage;
  const sideChats = useSideChats(thread).length > 0;
  const call = useLaneCall(thread);
  const asks = useOpenAsks(thread, shell?.latestRun ?? null);
  const yieldsRow =
    short &&
    bandRoom > 0 &&
    !replyActive &&
    (works ||
      ((chatLine === null || awaitingUser) && (sideChats || asks !== null || call !== null)));
  // Asks and a call stand over the row, where the agents pill and side chats stand under it.
  const overRow = yieldsRow && !works && !sideChats;
  const callRow = overRow && asks === null && call?.kind === "here";
  const capsule = callRow ? CALL_ROW_HEIGHT : PILL_HEIGHT;
  const keysShort = useSoftwareKeyboard() && short;
  const typingShort = keysShort && bandRoom > 0;
  const { reduced } = useMatterMotion();
  const yields = useSharedValue(yieldsRow ? 1 : 0);
  // The pill folds in and out on the same spring, so the two rows trade places and nothing moves.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drives the row's height on the UI thread as the agents pill comes and goes
  useLayoutEffect(() => {
    yields.set(animateComposerValue(yieldsRow ? 1 : 0, reduced));
  }, [reduced, yields, yieldsRow]);
  const bandSize = useSharedValue({ width: 0, height: bandRoom });
  useAnimatedReaction(
    () => yields.get() * bandSize.get().height,
    (row) => dockKeyboard.row.set(row),
  );
  // The Queued line leaves with it, and is back when the keyboard goes.
  const dropsQueue = short && bandRoom > 0;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tells the UI thread what the chat's room leaves out as the keyboard comes
  useLayoutEffect(() => dockKeyboard.dropsQueue.set(dropsQueue), [dockKeyboard, dropsQueue]);
  // The keyboard's start says so first; this holds where a chat joined or came back without one.
  useAnimatedReaction(
    () => -keyboard.height.get() > KEYS_MIN_HEIGHT,
    (up, before) => {
      if (up === before) return;
      if (up) dockKeyboard.keys.set(true);
      dockKeyboard.up.set(up);
    },
  );
  const typing = useDerivedValue(() =>
    short && bandRoom > 0 && dockKeyboard.keys.get() ? keyboard.progress.get() : 0,
  );
  // What stands over the row comes down as it closes, with the keyboard, and all of it with the
  // message box's top.
  const { box } = dockKeyboard;
  const lowered = useAnimatedStyle(() => ({
    transform: [{ translateY: typing.get() * dockKeyboard.row.get() }],
  }));
  const loweredAbove = useAnimatedStyle(() => ({
    transform: [
      {
        translateY: typing.get() * (dockKeyboard.row.get() + queuedHeight.get()) + oneRowDown(box),
      },
    ],
  }));
  // Gone where it stands as the keyboard starts, before the pill and the chat's last row reach it.
  const queuedInk = useSharedValue(1);
  useAnimatedReaction(
    () => typing.get() > 0.05,
    (closed, before) => {
      if (closed !== before) queuedInk.set(withTiming(closed ? 0 : 1, closed ? LINE_OUT : LINE_IN));
    },
  );
  const queuedStyle = useAnimatedStyle(() => ({
    opacity: queuedInk.get(),
    transform: [{ translateY: oneRowDown(box) }],
  }));
  const onBox = useAnimatedStyle(() => ({ transform: [{ translateY: oneRowDown(box) }] }));
  const line = useShownChatLine(chatLine, typingShort ? yieldsRow : pill !== null);
  const queued = useQueuedMessage(thread, threadRuntimeIsActive(shell?.runtime ?? null));
  const navigation = useNavigation();
  const openQueue = queued.opens ? () => navigation.navigate("ThreadQueue", thread) : undefined;
  // While the Queued line is away, whatever has the one row left says at its end how many wait.
  const queuedCount = useQueuedCount(queued.count);
  const trace = typingShort ? queuedCount : null;
  // The ground starts over the highest line without glass, and follows it down.
  const rowPlace = useAnimatedStyle(() => {
    const queued = queuedHeight.get() * (1 - typing.get());
    const line = queued > 0 ? Math.min(bandTop.get(), QUEUED_EDGE - queued) : bandTop.get();
    return { transform: [{ translateY: line + typing.get() * dockKeyboard.row.get() }] };
  });
  // Gone before the chat's last row reaches it, and back once it has left, however busy React is.
  const lineInk = useSharedValue(1);
  useAnimatedReaction(
    () => typing.get() * yields.get() > 0.5,
    (closed, before) => {
      if (closed !== before) lineInk.set(withTiming(closed ? 0 : 1, closed ? LINE_OUT : LINE_IN));
    },
  );
  const pillLane = useSharedValue(0);
  const pillGround = useAnimatedStyle(() => {
    const over = overRow ? typing.get() * (capsule + JUMP_GAP) : 0;
    return { transform: [{ translateY: -Math.max(pillLane.get(), over) }] };
  });
  const lineStyle = useAnimatedStyle(() => ({ opacity: lineInk.get() }));

  const interruptTurn = useAtomCommand(threadEnvironment.interruptTurn, {
    label: "thread interrupt",
    reportFailure: false,
  });

  if (shell === null) return null;
  const activeApproval = requests.activePendingApproval;
  const activeUserInput = requests.activePendingUserInput;
  const subagent = isProviderNativeSubagentThread(shell.source);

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
    // The pad's height says nothing about the dock's in any other pose.
    if (pad === 0) dockHeights.set(scopedThreadKey(thread.environmentId, thread.threadId), height);
    else contentInsetEndAdjustment.set(height);
  };

  // Voice Mode's stage holds the jump button while it runs here, clear of the orb.
  const voiceJump = voiceHere && !composerHidden && stage === null && pad === 0;
  // Over a chat scrolled up the stage is a bar, and the messages above it take their own touches.
  // One in one row leaves its room over it to the capsules that came down.
  // The views that take this never collapse: rebuilt around the field, they would drop its keyboard.
  const passes = voiceJump || keysShort ? "box-none" : "auto";
  // The card on the page asks, so no line repeats it; its row stays, so answering moves nothing.
  const covered = awaitingUser;
  const lineSays = line.showing && !covered && bandRoom > 0;
  // With no words of its own the row keeps the count alone.
  const bareTrace = yieldsRow || lineSays || replyActive ? null : trace;
  // The turn's time stands once: on the live line, else on what stands under it.
  const clockBelow = largeText || covered || !line.showing || !line.shown?.startedAt;

  return (
    <KeyboardStickyView
      pointerEvents="box-none"
      style={StyleSheet.absoluteFill}
      offset={{
        closed: 0,
        opened: composerHidden
          ? composerBottomInset
          : composerKeyboardOffset(restPadding, stage !== null),
      }}
    >
      <Animated.View pointerEvents="box-none" style={[styles.dock, dockFrame, padStyle]}>
        <Animated.View pointerEvents="box-none" style={onBox}>
          <ChatFocusedReplyStage threadKey={threadKey} style={[composerColumn, styles.centred]} />
        </Animated.View>
        <View
          collapsable={false}
          pointerEvents={passes}
          onLayout={measureOverlay}
          style={[styles.overlay, pad > 0 ? styles.grow : null]}
        >
          <Animated.View
            pointerEvents="box-none"
            onLayout={measureRest("above")}
            style={[styles.over, loweredAbove]}
          >
            <View style={handedOff ? { paddingBottom: composerBottomInset } : undefined}>
              <ThreadHandoffCard thread={shell} />
            </View>
            <UsageLimitRecoveryCard
              key={shell.latestRun?.runId}
              thread={shell}
              environmentId={thread.environmentId}
            />
            {missingWorkspace ? (
              <View style={[composerColumn, styles.centred, { paddingHorizontal: margin }]}>
                <MissingWorkspaceCard thread={shell} workspace={missingWorkspace} />
              </View>
            ) : null}
            <ThreadGuestShareBar threadRef={thread} canOperateThread={canOperateThread} />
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
                  environmentId={thread.environmentId}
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
            <LiveCallLane
              thread={thread}
              end={callRow && typingShort && pill !== null ? DOCK_ARROW.room : 0}
              queued={overRow && asks === null ? trace : null}
            />
          </Animated.View>
          <Animated.View
            pointerEvents={typingShort ? "none" : "box-none"}
            accessibilityElementsHidden={typingShort}
            style={[styles.over, queuedStyle]}
          >
            <QueuedMessage
              text={queued.text}
              count={queued.count}
              onOpen={openQueue}
              height={queuedHeight}
            />
          </Animated.View>
          <View
            pointerEvents="box-none"
            onLayout={measureRest("below")}
            style={pad > 0 ? styles.grow : null}
          >
            <Animated.View pointerEvents="box-none" style={onBox}>
              {pad > 0 || replyActive ? null : (
                <Animated.View pointerEvents="none" style={[styles.under, styles.row, rowPlace]}>
                  <Presence
                    visible={
                      (queued.text !== null && !typingShort) || lineSays || bareTrace !== null
                    }
                    onGone={() => undefined}
                    look="ground"
                  >
                    <DockGround />
                  </Presence>
                </Animated.View>
              )}
              {replyActive ? null : (
                <Animated.View pointerEvents="box-none" style={lowered}>
                  <OrchestrateAsksLane
                    thread={thread}
                    asks={asks}
                    queued={overRow ? trace : null}
                  />
                  <View style={[composerColumn, styles.centred]} pointerEvents="box-none">
                    <ReadAloudBar environmentId={thread.environmentId} threadId={thread.threadId} />
                  </View>
                </Animated.View>
              )}
              <View
                style={[composerColumn, styles.centred, styles.band]}
                pointerEvents="box-none"
                onLayout={(event) => {
                  const { y, width, height } = event.nativeEvent.layout;
                  bandTop.set(y);
                  bandSize.set({ width, height });
                }}
              >
                {bandRoom === 0 ? null : (
                  <ChatBand margin={margin} room={bandRoom} end={short ? DOCK_ARROW.room : 0}>
                    {replyActive ? null : (
                      <Animated.View pointerEvents="box-none" style={lineStyle}>
                        <ChatLiveLine
                          thread={thread}
                          pane={props.pane}
                          title={shell.title}
                          line={line}
                          covered={covered}
                          queued={yieldsRow ? null : trace}
                        />
                      </Animated.View>
                    )}
                  </ChatBand>
                )}
                {bareTrace === null ? null : (
                  <View pointerEvents="none" style={[styles.bareTrace, { left: margin }]}>
                    <QueuedTrace queued={bareTrace} first />
                  </View>
                )}
                {cramped && composerHidden ? null : (
                  <DockJump
                    pill={voiceJump ? null : pill}
                    onPress={props.onJumpToLatest}
                    compact={stage !== null}
                    rowless={bandRoom === 0}
                    above={overBand}
                    typing={typing}
                    yields={yields}
                    row={bandSize}
                    margin={margin}
                    sideChats={sideChats}
                    capsule={capsule}
                    over={overRow}
                  />
                )}
              </View>
              {replyActive ? null : (
                <View style={[composerColumn, styles.centred]} pointerEvents="box-none">
                  <ChatWorkPill
                    {...thread}
                    work={work}
                    queued={yieldsRow && !overRow ? trace : null}
                    onOpenQueue={openQueue}
                    clock={clockBelow ? clock : null}
                    arrow={typingShort && pill !== null}
                    height={pillLane}
                    providers={serverConfig?.providers}
                    stop={{
                      enabled: canOperateThread,
                      pending: stopPending,
                      run: () => void stopBackgroundWork(),
                    }}
                  />
                </View>
              )}
              {pad > 0 || replyActive ? null : (
                <View pointerEvents="none" style={styles.under}>
                  <DockGround />
                  <Animated.View style={[styles.row, pillGround]}>
                    <DockGround behind={capsule} />
                  </Animated.View>
                </View>
              )}
            </Animated.View>
            <View
              collapsable={false}
              pointerEvents={passes}
              style={pad > 0 ? styles.grow : null}
              onLayout={(event) => {
                // The bare Stop under a question's choices is no composer.
                const box = !questionTakesChoicesOnly(activeUserInput);
                if (box && !composerHidden && !subagent && pad === 0 && !bot?.direct)
                  composerHeight = event.nativeEvent.layout.height;
              }}
            >
              {pad > 0 || replyActive ? <KeyboardGapFade progress={keyboard.progress} /> : null}
              <View
                collapsable={false}
                pointerEvents={passes}
                style={[composerColumn, styles.centred, pad > 0 ? styles.grow : null]}
              >
                {subagent ? (
                  <SubagentBar
                    thread={thread}
                    shell={shell}
                    providers={serverConfig?.providers}
                    clock={clockBelow}
                  />
                ) : (
                  <MatterChatComposer
                    paneKey={props.pane + ":" + threadKey}
                    environmentId={thread.environmentId}
                    threadId={thread.threadId}
                    readOnly={!canOperateThread}
                    hidden={composerHidden}
                    grow={pad > 0}
                    box={box}
                    jump={voiceJump ? { pill, onPress: props.onJumpToLatest } : undefined}
                  />
                )}
              </View>
            </View>
            {composerHidden ? (
              <View style={[composerColumn, styles.centred, { paddingHorizontal: margin }]}>
                <MachineAwayNotice environmentId={thread.environmentId} />
              </View>
            ) : null}
            {questionHasExit && !handedOff ? (
              // The question answers in the transcript, whose end keeps the composer's gap to the
              // screen's edge, clear of the home indicator.
              <View style={{ height: restPadding }} />
            ) : null}
          </View>
        </View>
      </Animated.View>
    </KeyboardStickyView>
  );
}

/** How softly words end behind the card. */
const GAP_FADE = 24;
/** Taller than any keyboard the dock rides on. */
const UNDER_KEYBOARD = 600;

/**
 * Over the keyboard, words scrolling under the card end behind it rather than showing again in the
 * gap below it and through the keys.
 */
function KeyboardGapFade(props: { readonly progress: SharedValue<number> }) {
  const { rgb } = useChatGround();
  const style = useAnimatedStyle(() => ({ opacity: props.progress.get() }));
  return (
    <Animated.View
      pointerEvents="none"
      style={[StyleSheet.absoluteFill, styles.keyboardGap, style]}
    >
      <View
        style={{
          height: GAP_FADE,
          experimental_backgroundImage: `linear-gradient(to bottom, rgba(${rgb}, 0), rgb(${rgb}))`,
        }}
      />
      <View style={[styles.grow, { backgroundColor: `rgb(${rgb})` }]} />
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  keyboardGap: { top: "40%", bottom: -UNDER_KEYBOARD },
  dock: { position: "absolute", left: 0, right: 0, bottom: 0 },
  overlay: { width: "100%" },
  grow: { flexGrow: 1 },
  centred: { alignSelf: "center" },
  // Over the ground, which the next part of the dock draws.
  over: { zIndex: 1 },
  // The jump pill stands on what folds open under it.
  band: { zIndex: 1 },
  bareTrace: { position: "absolute", top: 0, bottom: CHAT_BAND.gap, justifyContent: "center" },
  // Its fade reaches over the composer's edge, behind the capsules there.
  under: { zIndex: -1 },
  // The lines over the capsules have no glass, so the ground starts over them while they show.
  row: { position: "absolute", top: 0, left: 0, right: 0 },
  request: { paddingHorizontal: 16, paddingBottom: 12, gap: 12 },
});
