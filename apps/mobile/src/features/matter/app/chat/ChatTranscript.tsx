import { reflowShare } from "./replyReflow";
import { toServerClock } from "@t3tools/client-runtime/clock";
import { isQueuedChatSend } from "@t3tools/client-runtime/matter/chat-scroll";
import { DEFAULT_BASE_FONT_SIZE } from "../../../../lib/appearancePreferences";
import { useAtomValue } from "@effect/atom-react";
import { useIsFocused } from "@react-navigation/native";
import { currentNativeLayoutMetrics } from "../../../../native/native-layout-metrics";
import { ACCESSIBILITY_FONT_SCALE, BOT_BUBBLE, BotGroupTailContext } from "./bot/BotChatContext";
import type { ChatScrollState } from "@t3tools/client-runtime/matter/chat-scroll";
import {
  ChatScrollRefContext,
  EndAnchor,
  NativeAnchorContext,
  CHAT_SCROLL_VIEW,
  MeasuredRow,
  ScrollRowsContext,
  chatScrollKey,
  handedFolds,
  savedAnchor,
  useChatScroll,
} from "./useChatScroll";
import { sentHere, transcriptScrollRows } from "./chatScrollRows";
import { threadRuntimeIsActive } from "@t3tools/client-runtime/state/models";
import { EMPTY_THREAD_HISTORY_META } from "@t3tools/client-runtime/state/thread-history-merge";
import {
  INITIAL_THREAD_HISTORY_AUTO_LOAD_STATE,
  resolveThreadHistoryPrefetchDistance,
  threadErrorText,
  type ThreadHistoryAutoLoadState,
  type ThreadHistoryAutoLoadViewport,
  type ThreadSyncError,
} from "@t3tools/client-runtime/state/threads";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { PROVIDER_DISPLAY_NAMES } from "@t3tools/contracts/model";
import { isDelegatedAppThread } from "@t3tools/contracts/orchestrationV2";
import * as DateTime from "effect/DateTime";
import * as Atom from "effect/reactivity/Atom";
import { useGT, useMessages } from "gt-react-native";
import {
  use,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ComponentRef,
  type ReactNode,
  type RefObject,
} from "react";
import {
  ActivityIndicator,
  Dimensions,
  StyleSheet,
  View,
  useColorScheme,
  useWindowDimensions,
  type LayoutChangeEvent,
  type NativeScrollEvent,
} from "react-native";
import {
  KeyboardChatScrollView,
  type KeyboardChatScrollViewRef,
} from "react-native-keyboard-controller";
import Animated, {
  measure,
  ReduceMotion,
  runOnJS,
  runOnUI,
  useAnimatedReaction,
  useAnimatedRef,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";

import type { FilePreviewSource } from "../../../../components/ui/FilePreviewModal.types";
import { useChatBarInset } from "./useChatBarInset";
import { isAppActive, useAppActive } from "../../../../lib/appState";
import { scopedThreadKey } from "../../../../lib/scopedEntities";
import { useStableCallback } from "../../../../lib/useStableCallback";
import { useQuietThreadShell } from "../../../../state/entities";
import {
  useQuietThreadStructure,
  useSelectedThreadPendingRequests,
} from "../../../../state/use-thread-detail";
import { useRemoteEnvironmentRuntime } from "../../../../state/use-remote-environment-registry";
import { environmentThreadDetails, threadEnvironment } from "../../../../state/threads";
import { useAtomCommand } from "../../../../state/use-atom-command";
import { acknowledgedThreadMessagesAtom } from "../../../../state/acknowledged-thread-messages";
import type { QueuedThreadMessage } from "../../../../state/thread-outbox-model";
import { useThreadOutboxMessages } from "../../../../state/use-thread-outbox";
import { selectPendingAcknowledgedMessages } from "../../../threads/pending-thread-feed";
import { COMPOSER_COLLAPSED_CHROME } from "../../../threads/ThreadComposer";
import {
  finishThreadMessageJump,
  pendingThreadMessageJump,
  subscribeThreadMessageJump,
} from "@t3tools/client-runtime/thread-message-jump";
import {
  finishThreadRequestFocus,
  matchesThreadRequestFocus,
  pendingThreadRequestFocus,
  resolveRuntimeRequestRunId,
  subscribeThreadRequestFocus,
  type PendingThreadRequestFocus,
} from "../../../threads/threadRequestFocus";
import { MATTER_CHAT_CARDS, MatterChatFooterCards } from "./cards";
import { setChatLiveFacts } from "./chatLiveLineStore";
import { chatItemPhase } from "./cards/chatAiStatus";
import { useBotChat } from "./bot/BotChatContext";
import { DUO_STAGE, useDuoStage } from "./bot/duoStage";
import { DUO_LANDSCAPE_DISCS } from "../navigation/shellLayout";
import { dropSlideTable, landSlideTable, moveSlideTable, nextSlideId } from "./chatSlideTable";
import { ChatColumnBox, ChatRowPage } from "./ChatColumn";
import { ChatRowView } from "./ChatMessageRows";
import {
  afterCommitMount,
  ChatEndContext,
  ChatShell,
  ChatSlideRow,
  beginChatRelayout,
  isRelaying,
  keepRelaying,
  listChatSlide,
  listChatEnd,
  takeChatRelayout,
  type ChatEndState,
} from "./ChatMotionHeight";
import { resolveChatTranscriptOpening, useChatCreationDetail } from "./chatCreation";
import {
  advanceChatHistory,
  chatHistoryScroll,
  chatHistoryViewport,
  type ChatHistoryEvent,
} from "./chatHistoryPrefetch";
import { chatProseStyle, useChatLinkHandlers, useChatMarkdownStyle } from "./chatMarkdown";
import { MATTER_SPINNER_DELAY_MS, useMatterMotion } from "./chatMotion";
import { SentRise } from "./SentRise";
import { chatTopClearance, TITLE_HEIGHT } from "./chatHeaderEdgeMetrics";
import { useInterfaceFontFamilies } from "../ui/interfaceFontStore";
import { MATTER_REDUCED_TIMING } from "../ui/motion";
import {
  BotTitleHeightContext,
  FOLDED_BAR,
  RailChatTitle,
  useSideStatusBar,
} from "./ChatHeaderEdge";
import { chatOpeningKey, chatPageDrawn, chatPageGone } from "./chatOpening";
import { ChatThreadContext } from "./ChatThreadContext";
import { ChatSelectTextSheet } from "./ChatSelectTextSheet";
import {
  ChatColumnContext,
  ChatLiveWorkContext,
  ChatSendingContext,
  ChatTranscriptContext,
  type ChatColumn,
  type ChatTextSelection,
  type ChatTranscriptValue,
} from "./ChatTranscriptContext";
import {
  chatRowShape,
  arrivedRowKeys,
  buildChatTranscriptRows,
  leadAtWindowStart,
  openingFirstIndex,
  reactionMessageId,
  reuseChatRows,
  sentSpacing,
  type ChatPendingMessage,
  type ChatRow,
  type ChatTurnEntry,
} from "./chatTranscriptRows";
import { useMessageReactions } from "./useMessageReactions";
import { useMatterNavigationMode } from "../navigation/matterNavigationStore";
import { putBackRefusedChat } from "../composer/carriedDrafts";
import { openHomeComposer } from "../home/openHomeComposer";
import { useMatterNavigation } from "../navigation/matterRoutes";
import { useHideWorkSetting } from "./hideWorkStore";
import {
  PageContentWidthContext,
  ShellChromeContext,
  ShellSideInsetsContext,
} from "../navigation/shellChrome";
import { withVoiceEntries } from "../voice/voiceChatEntries";
import { useVoiceChatEntries } from "../voice/voiceTranscriptStore";
import { MButton } from "../ui/MButton";
import { HIDES_KEYBOARD } from "../ui/keyboardGround";
import { useMachineAway } from "../machines/useMachineAway";
import { unsentSendsAtom } from "./unsentSends";
import { MEmptyState } from "../ui/MEmptyState";
import { MText } from "../ui/MText";
import { useChatColumn, useBarReach, useLayoutMargin, useUnderBarReach } from "../ui/tokens";

const WINDOW_ROWS = 40;
/** Long enough for an opening chat's rows to measure, so none of them springs into place. */
const OPENING_MS = 600;
/** Loads in a row a page that isn't full makes by itself. */
const FILL_LOADS = 4;
/** How long after its first page draws a chat's window starts to grow: past the drawer's slide. */
const GROW_AFTER_MS = 550;
/** Rows that join the window per step: few, so no step holds UIKit for long. */
const GROW_ROWS = 4;
const GROW_RETRY_MS = 150;
/** The list's children around its rows: the header, then the cards, the status line and kept room. */
const AROUND_ROWS = 4;
/** The newest steps a working subagent's own chat keeps open. */
const SUBAGENT_STEPS = 4;
const NO_OUTBOX: ReadonlyArray<never> = [];
const NO_KEYS: ReadonlySet<string> = new Set();
const NO_ROWS: ReadonlyArray<never> = [];
/** How far below the header a jump lands a reply's target. */
const JUMP_CLEARANCE = 12;
const NO_QUEUE = Atom.make(null);
const NO_ENTRIES_ATOM = Atom.make<ReadonlyArray<ChatTurnEntry>>([]);
const NO_SEQUENCE_ATOM = Atom.make(0);
const BOT_ROWS = { phaseOf: chatItemPhase };
const DIRECT_ROWS = { ...BOT_ROWS, direct: true };
const NO_STATUS_ATOM = Atom.make("live" as const);
const NO_EMPTY_STATUS_ATOM = Atom.make("empty" as const);
const NO_ERROR_ATOM = Atom.make<ThreadSyncError | null>(null);
const NO_HISTORY_ATOM = Atom.make(EMPTY_THREAD_HISTORY_META);

/**
 * A chat whose rows come from outside the thread store (an Aside chat, read over HTTP), drawn by
 * the same transcript and cards. Its footer stands in for the thread's cards and status row.
 */
export interface ChatTranscriptSource {
  readonly entries: Atom.Atom<ReadonlyArray<ChatTurnEntry>>;
  readonly pending: ReadonlyArray<ChatPendingMessage>;
  /** The first read hasn't answered. */
  readonly loading: boolean;
  /** The chat no longer exists. */
  readonly gone: boolean;
  readonly working: boolean;
  /** Cards after the rows, shut as the turn ends like the thread's footer cards. */
  readonly cards: ReactNode;
  /** The live status line under them. */
  readonly status: ReactNode;
}

function pendingMessage(
  message: QueuedThreadMessage,
  acknowledged: boolean,
  queued: boolean,
): ChatPendingMessage {
  return {
    messageId: message.messageId,
    text: message.text,
    context: message.context,
    attachmentCount: message.attachments.length,
    createdAtMs: Date.parse(message.createdAt),
    acknowledged,
    queued,
  };
}
const hasCard = (type: string) => MATTER_CHAT_CARDS[type] !== undefined;

/** A row the transcript draws: one of the thread's, or one that left it and is springing shut. */
interface ShownRow {
  readonly row: ChatRow;
  readonly leaving: boolean;
}

/**
 * `next` as rows to draw, keeping each row that left since `previous` after the row it followed,
 * marked leaving, until its shell has shut. Rows arriving there go before it, so a reply its fold
 * makes way for lands where it will rest; a message the user sent goes after them, at the end they
 * sent it to. A row that comes back while leaving opens again.
 */
function withLeavingRows(
  previous: ReadonlyArray<ShownRow>,
  next: ReadonlyArray<ChatRow>,
): ReadonlyArray<ShownRow> {
  const keys = new Set(next.map((row) => row.key));
  const before = new Set(previous.map((shown) => shown.row.key));
  const after = new Map<string | null, ShownRow[]>();
  let anchor: string | null = null;
  for (const shown of previous) {
    if (keys.has(shown.row.key)) {
      anchor = shown.row.key;
      continue;
    }
    const list = after.get(anchor) ?? [];
    list.push(shown.leaving ? shown : { row: shown.row, leaving: true });
    after.set(anchor, list);
  }
  const result: ShownRow[] = [];
  let leaving = after.get(null) ?? [];
  for (const row of next) {
    const stayed = before.has(row.key);
    if (stayed || row.kind === "user" || row.kind === "pending") {
      result.push(...leaving);
      leaving = [];
    }
    result.push({ row, leaving: false });
    if (stayed) leaving = after.get(row.key) ?? [];
  }
  result.push(...leaving);
  return result;
}

function sameShown(a: ReadonlyArray<ShownRow>, b: ReadonlyArray<ShownRow>): boolean {
  return (
    a.length === b.length &&
    a.every((shown, index) => shown.row === b[index]!.row && shown.leaving === b[index]!.leaving)
  );
}

export function ChatTranscript({
  listRef,
  contentInsetEndAdjustment,
  end,
  source = null,
  ...props
}: {
  readonly thread: ScopedThreadRef;
  /** Pending approval/question `(runId, requestId)` to scroll to and highlight on open. */
  readonly focusRequest?: PendingThreadRequestFocus | null;
  /** Rows from outside the thread store; the thread's own when absent. */
  readonly source?: ChatTranscriptSource | null;
  readonly workspaceRoot: string | null;
  readonly canReply: boolean;
  readonly chatArtifacts?: boolean;
  readonly reactionBotId?: string | null;
  readonly discussionId?: string | null;
  readonly listRef: RefObject<KeyboardChatScrollViewRef | null>;
  /** The composer's height over the list's end, kept by the composer on the UI thread. */
  readonly contentInsetEndAdjustment: SharedValue<number>;
  readonly keyboardOffset: number;
  readonly end: ChatEndState;
  readonly pane: string;
  readonly onPreview: (source: FilePreviewSource) => void;
  readonly onPill: (pill: ChatScrollState["pill"]) => void;
  readonly onCramped?: (cramped: boolean) => void;
  readonly onKeyboard?: (inset: number) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { thread } = props;
  const threadKey = scopedThreadKey(thread.environmentId, thread.threadId);
  const stage = useDuoStage();
  const layoutMargin = useLayoutMargin();
  const margin = stage ? DUO_STAGE.leading : layoutMargin;
  const trailing = stage ? DUO_STAGE.trailing : layoutMargin;
  const reach = useUnderBarReach();
  // Beside the bar the column starts or ends on it, a margin wider.
  const barReach = useBarReach();
  const pendingReveal = useRef<string | null>(null);
  // The page's size until the transcript lays out: the window less the sides kept clear for the
  // Duo's vertical bar, by the shell or, for a chat pushed over it, by its page, whose own insets
  // come later. So the first page lays its rows out at the width they keep.
  const sides = use(ShellSideInsetsContext);
  const [viewport, setViewport] = useState(() => {
    const window = Dimensions.get("window");
    const { left, right } = currentNativeLayoutMetrics()?.safeArea ?? sides;
    return {
      width: Math.round(window.width - left - right),
      height: Math.round(window.height),
    };
  });
  // On the flat Duo the list keeps the whole page's width, so nothing clips a row while the
  // sidebar slides, and its rows take the pane's width as the slide starts.
  const pageSlide = use(PageContentWidthContext);
  const readingWidth = pageSlide?.openPaneWidth == null ? null : pageSlide.shellWidth;
  const paned = pageSlide?.contentEdge != null;
  const lead = readingWidth === null ? barReach.left + barReach.right : 0;
  const pageWidth = pageSlide?.width ?? null;
  // The list stands on the page's bottom at a height no page reaches, its top clipped: a page that
  // grows or shrinks (the device folding or turning) moves only the clip, so the end stays put in
  // the frame that changes it, and rows above it take the change.
  const listHeight = Math.max(LIST_HEIGHT, viewport.height);
  const above = listHeight - viewport.height;
  const width = pageWidth ?? viewport.width;
  const measuredWidth = useRef(viewport.width);
  const laidOut = useRef(false);
  const measures = pageWidth === null;
  // The page can keep its size as the shell stops naming its width (half-open upright), so no
  // layout event follows to say what it measures.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- takes the width native last measured
  useLayoutEffect(() => {
    if (!measures) return;
    const measured = measuredWidth.current;
    setViewport((current) =>
      Math.abs(current.width - measured) > 1 ? { ...current, width: measured } : current,
    );
  }, [measures]);
  const scrollKey = chatScrollKey(props.pane, thread.environmentId, thread.threadId);
  const [folds, setFolds] = useState<ReadonlyMap<string, boolean>>(
    () => handedFolds(scrollKey) ?? new Map(),
  );
  const [selecting, setSelecting] = useState<ChatTextSelection | null>(null);
  const [opened, setOpened] = useState(false);
  const [onScreen, setOnScreen] = useState(false);
  // A chat from outside the thread store (or a newly queued creation not yet delivered to the
  // server) reads none of the thread's detail atoms: an early subscribe would hit 404, flash
  // "deleted", and sleep in retry backoff while the host creates the thread.
  const { failedCreation, detailRef } = useChatCreationDetail(source === null ? thread : null);
  const threadEntries = useAtomValue(
    source?.entries ??
      (detailRef === null
        ? NO_ENTRIES_ATOM
        : environmentThreadDetails.timelineVisibleTurnItemsAtom(detailRef)),
  );
  const threadStatus = useAtomValue(
    source === null
      ? detailRef === null
        ? NO_EMPTY_STATUS_ATOM
        : environmentThreadDetails.statusAtom(detailRef)
      : NO_STATUS_ATOM,
  );
  const discussionError = useAtomValue(
    props.discussionId && detailRef !== null
      ? environmentThreadDetails.errorAtom(detailRef)
      : NO_ERROR_ATOM,
  );
  const status =
    source === null ? threadStatus : source.gone ? "deleted" : source.loading ? "empty" : "live";
  const away = useMachineAway(source === null ? thread.environmentId : null);
  const history = useAtomValue(
    source === null && detailRef !== null
      ? environmentThreadDetails.historyAtom(detailRef)
      : NO_HISTORY_ATOM,
  );
  // A bot is sent what you say to it, so its chat already holds the real messages.
  const botChat = useBotChat();
  const voiceEntries = useVoiceChatEntries(source === null && botChat === null ? thread : null);
  const queue = useAtomValue(
    detailRef ? environmentThreadDetails.queueWorkflowAtom(detailRef) : NO_QUEUE,
  );
  const queuedIds = queue?.queuedRuns.map((run) => run.messageId) ?? [];
  const { entries, spokenRows } = withVoiceEntries(
    threadEntries,
    voiceEntries,
    history.hasMoreHistory,
    queuedIds,
  );
  const shell = useQuietThreadShell(thread);
  const working = source?.working ?? threadRuntimeIsActive(shell?.runtime ?? null);
  const outbox = useThreadOutboxMessages()[threadKey] ?? NO_OUTBOX;
  // A sent message leaves the outbox before the server's copy arrives; it stays on screen
  // meanwhile (as the classic feed keeps it), so its row never unmounts and re-enters.
  const allAcknowledged = useAtomValue(acknowledgedThreadMessagesAtom);
  const awaitsServer = allAcknowledged.some(
    (message) => scopedThreadKey(message.environmentId, message.threadId) === threadKey,
  );
  // The sequence moves with every event of a running turn; it matters only while one waits.
  const sequence = useAtomValue(
    awaitsServer && detailRef !== null
      ? environmentThreadDetails.sequenceAtom(detailRef)
      : NO_SEQUENCE_ATOM,
  );
  const acknowledged = selectPendingAcknowledgedMessages(allAcknowledged, {
    threadKey,
    queuedMessages: outbox,
    sequence,
    projectedMessages: undefined,
  });
  // A message for the running turn stays over the composer until the server's own row takes over:
  // drawn as sent meanwhile, it would lift the chat to a place the next update moves. One sent while
  // its machine was away has no such update to come, so it is a bubble from the start.
  const unsent = useAtomValue(unsentSendsAtom);
  const waits = (message: QueuedThreadMessage) =>
    isQueuedChatSend(working, message.dispatchMode) &&
    !unsent.has(message.messageId) &&
    !entries.some(
      ({ item }) => item.type === "user_message" && item.messageId === message.messageId,
    );
  const pending: ReadonlyArray<ChatPendingMessage> = source?.pending ?? [
    ...acknowledged.map((message) => pendingMessage(message, true, waits(message))),
    ...outbox.map((message) => pendingMessage(message, false, waits(message))),
  ];
  const { zen } = useMatterNavigationMode();
  const hideWorkSetting = useHideWorkSetting().value || zen;
  // Every bot conversation hides its work; a reply's menu shows its tool calls.
  const hideWork = botChat !== null || hideWorkSetting;
  const queued = new Set<string>(queuedIds);
  for (const message of pending) if (message.queued) queued.add(message.messageId);
  const queuedKeys = Array.from(queued, (id) => "msg:" + (spokenRows.get(id) ?? id));
  // A turn's end never moves the line being read: where the page can't take the height its steps
  // give up, or no reply ends the turn (why it failed does), they stay until the next message, until
  // they are off the top, or until the chat reopens.
  const newest = entries.findLast(
    ({ item }) =>
      hasCard(item.type) || (item.type === "assistant_message" && item.text.trim().length > 0),
  );
  const prompt =
    entries.findLast(({ item }) => item.type === "user_message" && !queued.has(item.messageId))
      ?.item.id ?? null;
  const [turnEnd, setTurnEnd] = useState<{ working: boolean; held: string | null }>({
    working,
    held: null,
  });
  if (turnEnd.working !== working)
    setTurnEnd({
      working,
      held:
        working || (newest?.item.type === "assistant_message" && end.takesFold.get())
          ? null
          : prompt,
    });
  const holdsSteps = !working && turnEnd.held !== null && turnEnd.held === prompt;
  const foldSteps = () => setTurnEnd((current) => ({ ...current, held: null }));
  useAnimatedReaction(
    () => holdsSteps && end.stepsAbove.get(),
    (above, before) => {
      if (above && before !== true) runOnJS(foldSteps)();
    },
    [holdsSteps, end],
  );
  const built = buildChatTranscriptRows(
    queued.size
      ? entries.filter(
          (entry) => entry.item.type !== "user_message" || !queued.has(entry.item.messageId),
        )
      : entries,
    pending.filter((message) => !queued.has(message.messageId)),
    {
      hasCard,
      folds,
      working,
      holdsSteps,
      spokenRows,
      hideWork,
      // A subagent's chat opens on its work: its brief is all it has to say until it reports.
      openTail: shell !== null && isDelegatedAppThread(shell.source) ? SUBAGENT_STEPS : 0,
      queued,
      artifactThreadId: props.chatArtifacts && !source ? thread.threadId : null,
      bot: botChat === null ? null : botChat.direct ? DIRECT_ROWS : BOT_ROWS,
    },
  );
  const [shownRows, setShownRows] = useState(built.rows);
  const rows = reuseChatRows(shownRows, built.rows);
  if (rows !== shownRows) setShownRows(rows);
  // Rows that come with the first sync were in the chat before it opened, so they open with it.
  const [synced, setSynced] = useState(false);
  if (!synced && (status === "live" || status === "deleted")) setSynced(true);
  const [arrival, setArrival] = useState({ rows, hidden: built.hidden, arrived: NO_KEYS });
  if (arrival.rows !== rows) {
    // oxlint-disable-next-line react/purity -- Reads the clock only in the render-phase adjustment that runs when the rows change, to tell a sync from live rows.
    const now = synced ? Date.now() : Number.MAX_SAFE_INTEGER;
    setArrival({
      rows,
      hidden: built.hidden,
      arrived: arrivedRowKeys(arrival.rows, rows, arrival.arrived, now, arrival.hidden),
    });
  }

  const columnWidth = Math.max(0, Math.min(width + lead - margin - trailing, useChatColumn()));
  const [laidWidth, setLaidWidth] = useState(columnWidth);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- lists the end so the sidebar's fold can free its shells before the render that gives it a new width
  useEffect(() => listChatEnd(end), [end]);
  // Rows still opening (laid out free) or already freed take a new width at once.
  const freeRows = !opened || isRelaying(end);
  if (laidWidth !== columnWidth && (takeChatRelayout(end) || freeRows)) {
    setLaidWidth(columnWidth);
  }
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- frees the shells' native heights on the UI thread before the rows take the new width
  useLayoutEffect(() => {
    if (laidWidth === columnWidth) {
      if (isRelaying(end)) keepRelaying(end);
      return;
    }
    beginChatRelayout(end);
    runOnUI((next: number) => {
      "worklet";
      requestAnimationFrame(() => runOnJS(setLaidWidth)(next));
    })(columnWidth);
  }, [columnWidth, laidWidth, end]);
  const slidePane = paned && pageSlide ? laidWidth + margin + trailing : null;
  const slideVisible = pageSlide?.visible;
  const slideEdge = pageSlide?.contentEdge;
  const slideWidth = pageSlide?.shellWidth ?? 0;
  const staged = stage !== null;
  const { height: pageHeight } = useWindowDimensions();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- stands the rewrapped rows where the old wrap had them, on the UI thread, before the frame that draws them
  useLayoutEffect(() => {
    runOnUI(() => {
      "worklet";
      if (slidePane === null || !slideEdge) {
        dropSlideTable(end.slide);
        end.slide.pane.set(-1);
        return;
      }
      landSlideTable(end, slidePane, slideWidth - slideEdge.get(), pageHeight, staged);
    })();
  }, [end, slidePane, slideEdge, slideWidth, pageHeight, staged]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- moves the rows with the sidebar's edge on the UI thread, in the frame the edge moves
  useEffect(() => {
    if (!slideEdge) return;
    const id = nextSlideId();
    runOnUI(() => {
      "worklet";
      slideEdge.addListener(id, (edge) => moveSlideTable(end.slide, slideWidth - edge));
    })();
    return () => {
      runOnUI(() => {
        "worklet";
        slideEdge.removeListener(id);
      })();
    };
  }, [end, slideEdge, slideWidth]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- lets the settle timer see a slide a finger holds open
  useEffect(() => {
    if (slidePane === null || !slideVisible) return;
    return listChatSlide(end, () => Math.abs(slideVisible.get() - slidePane) >= 0.5);
  }, [end, slidePane, slideVisible]);
  // The chat opens on the newest rows that fill its first page, set in the render that first has
  // rows (any earlier row would mount only to leave). Once that page has drawn, the window grows a
  // few rows at a time to WINDOW_ROWS; earlier ones join as the reader asks for them.
  const [chosenFirstKey, setFirstKey] = useState<string | null | undefined>(undefined);
  const [restoreKey] = useState(() => savedAnchor(scrollKey));
  const restoreIndex = restoreKey ? rows.findIndex((row) => row.key === restoreKey) : -1;
  const openingIndex =
    chosenFirstKey === undefined && rows.length > 0
      ? restoreIndex >= 0
        ? Math.max(0, restoreIndex - 1)
        : openingFirstIndex(rows, viewport.height, columnWidth, WINDOW_ROWS)
      : -1;
  const openingFirstKey =
    openingIndex < 0 ? undefined : openingIndex > 0 ? rows[openingIndex]!.key : null;
  if (chosenFirstKey === undefined && openingFirstKey !== undefined) setFirstKey(openingFirstKey);
  const firstKey = chosenFirstKey === undefined ? openingFirstKey : chosenFirstKey;
  const firstIndex =
    firstKey === null || firstKey === undefined
      ? 0
      : Math.max(
          0,
          rows.findIndex((row) => row.key === firstKey),
        );
  const jumpTo = useSyncExternalStore(subscribeThreadMessageJump, () =>
    pendingThreadMessageJump(threadKey),
  );
  const jumpIndex =
    jumpTo === null
      ? -1
      : rows.findIndex(
          (row) =>
            (row.kind === "user" || row.kind === "assistant") && row.item.messageId === jumpTo,
        );
  // A reply its settled turn folded away comes back with that turn's steps.
  const jumpGroup = jumpTo === null ? undefined : built.folded.get(jumpTo);
  if (jumpGroup !== undefined && folds.get(jumpGroup) !== true) {
    setFolds(new Map(folds).set(jumpGroup, true));
  }
  const storeRequestFocus = useSyncExternalStore(subscribeThreadRequestFocus, () =>
    pendingThreadRequestFocus(threadKey),
  );
  const activeRequestFocus = storeRequestFocus ?? props.focusRequest ?? null;
  const focusStructure = useQuietThreadStructure(activeRequestFocus !== null ? detailRef : null);
  const focusRequestIndex =
    activeRequestFocus === null
      ? -1
      : rows.findIndex(
          (row) =>
            row.kind === "card" &&
            (row.entry.item.type === "approval_request" ||
              row.entry.item.type === "user_input_request") &&
            matchesThreadRequestFocus(activeRequestFocus, {
              requestId: row.entry.item.requestId,
              runId:
                row.entry.item.runId ??
                resolveRuntimeRequestRunId(focusStructure?.projection, row.entry.item.requestId),
            }),
        );
  const pendingRequests = useSelectedThreadPendingRequests();
  const focusIsPendingFooter =
    activeRequestFocus !== null &&
    focusRequestIndex < 0 &&
    ((pendingRequests?.approvals.some((approval) =>
      matchesThreadRequestFocus(activeRequestFocus, {
        requestId: approval.requestId,
        runId: resolveRuntimeRequestRunId(focusStructure?.projection, approval.requestId),
      }),
    ) ??
      false) ||
      (pendingRequests?.userInputs.some((input) =>
        matchesThreadRequestFocus(activeRequestFocus, {
          requestId: input.requestId,
          runId: resolveRuntimeRequestRunId(focusStructure?.projection, input.requestId),
        }),
      ) ??
        false));
  const [dismissedHighlightKey, setDismissedHighlightKey] = useState<string | null>(null);
  const handledRequestFocusRef = useRef<string | null>(null);
  const focusRequestKey =
    activeRequestFocus === null
      ? null
      : `${activeRequestFocus.runId}:${activeRequestFocus.requestId}`;
  const highlightedRequest =
    activeRequestFocus !== null && focusRequestKey !== dismissedHighlightKey
      ? activeRequestFocus
      : null;
  // A reply's target or focused approval/question above the window joins it first.
  const targetRevealIndex =
    jumpIndex >= 0 ? jumpIndex : focusRequestIndex >= 0 ? focusRequestIndex : -1;
  if (targetRevealIndex >= 0 && targetRevealIndex < firstIndex) {
    setFirstKey(rows[Math.max(0, targetRevealIndex - 2)]!.key);
  }
  const [drawn, setDrawn] = useState(false);
  // The first page draws once the cached thread has loaded: its rows, a failed creation, or the
  // spinner or empty state standing in for them.
  const { loading, drawable } = resolveChatTranscriptOpening({
    rowCount: rows.length,
    status,
    failedCreation: failedCreation !== null,
  });
  // A loading page is drawable (it shows the spinner), and the drawer starts back once it commits.
  const drewLoading = loading && (drawn || drawable);
  const chrome = use(ShellChromeContext);
  const sideBar = useSideStatusBar();
  const showsRailTitle = sideBar && !chrome?.zen && source === null && botChat === null;
  const [railHeight, setRailHeight] = useState(TITLE_HEIGHT);
  const botHeight = use(BotTitleHeightContext);
  const barInset = useChatBarInset();
  const topClearance = chatTopClearance(
    showsRailTitle && chrome?.sidebarFold == null ? FOLDED_BAR : barInset,
    showsRailTitle
      ? { kind: "rail", height: railHeight }
      : botChat !== null && chrome?.sidebarFold
        ? {
            kind: "bot",
            top: stage ? DUO_LANDSCAPE_DISCS.top : chrome.barTop,
            height: botHeight,
          }
        : null,
  );
  // Rows loading while the drawer closes wait for the slide to finish before mounting.
  const drawerOffset = chrome?.drawer?.offset ?? null;
  const [openedLoading, setOpenedLoading] = useState(false);
  if (drewLoading && !openedLoading) setOpenedLoading(true);
  const [slideClosed, setSlideClosed] = useState(
    () => drawerOffset === null || drawerOffset.get() <= 0.5,
  );
  const awaitsSlide = openedLoading && !slideClosed;
  useAnimatedReaction(
    () => awaitsSlide && (drawerOffset === null || drawerOffset.get() <= 0.5),
    (closed, before) => {
      if (closed && before !== true) runOnJS(setSlideClosed)(true);
    },
    [awaitsSlide, drawerOffset],
  );
  const holdsRows = awaitsSlide && rows.length > 0;
  const windowed = holdsRows
    ? NO_ROWS
    : firstIndex > 0
      ? leadAtWindowStart(rows.slice(firstIndex))
      : rows;
  const [shown, setShown] = useState<ReadonlyArray<ShownRow>>([]);
  const nextShown = withLeavingRows(shown, windowed);
  if (!sameShown(shown, nextShown)) setShown(nextShown);

  const { regular, semibold } = useInterfaceFontFamilies();
  const { fontScale } = useWindowDimensions();
  const botTone = BOT_BUBBLE[useColorScheme() === "dark" ? "dark" : "light"];
  const ink = stage?.colors?.ink ?? botTone.ink;
  const chatMarkdownStyle = useChatMarkdownStyle(botChat?.direct ? botTone.surface : undefined);
  const scale = (chatMarkdownStyle.fontSize ?? DEFAULT_BASE_FONT_SIZE) / DEFAULT_BASE_FONT_SIZE;
  // A bot's bubbles keep Messages' leading: Body's 22pt on 17pt text, and about 1.2 times the text
  // at accessibility sizes, where the chat's own, scaled with the text, opens the lines by half again.
  const markdownStyle = botChat?.direct
    ? {
        ...chatMarkdownStyle,
        fontSize: Math.round((stage ? DUO_STAGE.fontSize : 15) * scale),
        lineHeight: Math.round((stage ? DUO_STAGE.lineHeight : 22) * scale),
        color: ink,
        strongColor: ink,
        mutedColor: ink,
        ...(stage
          ? {
              linkColor: ink,
              listBullet: DUO_STAGE.listBullet,
              boldFontFamily: semibold,
              boldFontWeight: semibold === regular ? undefined : ("normal" as const),
            }
          : {}),
      }
    : botChat !== null &&
        chatMarkdownStyle.fontSize !== undefined &&
        chatMarkdownStyle.lineHeight !== undefined
      ? {
          ...chatMarkdownStyle,
          lineHeight: Math.min(
            chatMarkdownStyle.lineHeight,
            fontScale > ACCESSIBILITY_FONT_SCALE
              ? chatMarkdownStyle.fontSize * 1.2
              : Math.round((chatMarkdownStyle.fontSize * 22) / 17),
          ),
        }
      : botChat === null
        ? chatProseStyle(chatMarkdownStyle, scale, fontScale, semibold)
        : chatMarkdownStyle;
  const runtime = useRemoteEnvironmentRuntime(thread.environmentId);
  const connected = runtime?.connectionState === "connected";
  const providers = runtime?.serverConfig?.providers;
  const agentDriver = providers?.find(
    (provider) => provider.instanceId === shell?.modelSelection.instanceId,
  )?.driver;
  const agentName =
    agentDriver === undefined ? null : (PROVIDER_DISPLAY_NAMES[agentDriver] ?? null);
  const links = useChatLinkHandlers({
    thread,
    workspaceRoot: props.workspaceRoot,
    onPreview: props.onPreview,
  });
  const reactionTarget =
    props.reactionBotId && status === "live" && source === null
      ? { botId: props.reactionBotId, threadId: thread.threadId }
      : null;
  const latest = reactionTarget
    ? entries.findLast((entry) => reactionMessageId(entry, thread.threadId))
    : undefined;
  const readOnlyReactions =
    shell?.settledOverride === "settled" ||
    shell?.handoff?.state === "pending" ||
    shell?.handoff?.state === "departing";
  const { reactions, failed: reactionsFailed } = useMessageReactions(
    thread.environmentId,
    reactionTarget,
    (messageId) =>
      !readOnlyReactions &&
      entries.some((entry) => reactionMessageId(entry, thread.threadId) === messageId),
    reactionTarget
      ? {
          latestId: latest ? reactionMessageId(latest, thread.threadId) : null,
          readOnly: readOnlyReactions,
        }
      : undefined,
  );
  const openPane = pageSlide?.openPaneWidth ?? null;
  const stageColumn: ChatColumn = {
    width: openPane === null ? laidWidth : Math.max(0, openPane - margin - trailing),
    tableBleed: 0,
  };
  const column: ChatColumn = {
    width: laidWidth,
    // Aside keeps its scrollable tables inside the same inset as the transcript cards.
    tableBleed: source === null ? Math.max(0, (width - lead - laidWidth) / 2) : 0,
  };
  const liveGroup = built.live;
  const liveWork =
    (hideWork || botChat !== null) && liveGroup !== null
      ? {
          open: liveGroup.open,
          onToggle: () => value.onToggleGroup(liveGroup.key, !liveGroup.open),
        }
      : null;

  const loadEarlier = useAtomCommand(threadEnvironment.loadEarlierHistory, {
    label: "load earlier thread history",
    reportFailure: false,
  });
  const hasEarlier = firstIndex > 0 || history.hasMoreHistory;
  // Its room stays once the first message has joined, so nothing under it moves then.
  const [hadEarlier, setHadEarlier] = useState(hasEarlier);
  if (hasEarlier && !hadEarlier) setHadEarlier(true);
  const showEarlier = () => {
    if (firstIndex > 0) {
      setFirstKey(rows[Math.max(0, firstIndex - WINDOW_ROWS)]!.key);
      return;
    }
    setFirstKey(null);
    void loadEarlier({ environmentId: thread.environmentId, input: { threadId: thread.threadId } });
  };

  const [rowViews] = useState(() => new Map<string, ComponentRef<typeof View>>());
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears the temporary highlight ring after focusing an approval/question card
  useEffect(() => {
    if (focusRequestKey === null || dismissedHighlightKey === focusRequestKey) return;
    const timer = setTimeout(() => setDismissedHighlightKey(focusRequestKey), 3_500);
    return () => clearTimeout(timer);
  }, [focusRequestKey, dismissedHighlightKey]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- waits two UI frames, so the native views of the opening page are mounted before it grows
  useLayoutEffect(() => {
    runOnUI(() => {
      "worklet";
      requestAnimationFrame(() => requestAnimationFrame(() => runOnJS(setOnScreen)(true)));
    })();
  }, []);
  const [growing, setGrowing] = useState(false);
  const drawnKey = chatOpeningKey(thread.environmentId, thread.threadId);
  const signaled = useRef<string | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tells the drawer and Home the first page is committed, then waits for UIKit to have mounted and drawn it
  useLayoutEffect(() => {
    if (!drawable || drawn) return;
    // Whoever waits starts on the UI thread once this commit has mounted (the drawer's slide in the
    // next frame), not once the JS thread is through the work the chat's mount sets off: its
    // effects, the closing chat's teardown and the data that follows the open.
    if (signaled.current !== drawnKey) {
      signaled.current = drawnKey;
      chatPageDrawn(drawnKey);
    }
    afterCommitMount(() =>
      runOnUI(() => {
        "worklet";
        requestAnimationFrame(() => runOnJS(setDrawn)(true));
      })(),
    );
  }, [drawable, drawn, drawnKey]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- timers from the first page, or from held rows joining: once the opened chat has measured its heights spring, and once the drawer's slide is past the window grows
  useEffect(() => {
    if (!drawn || holdsRows) return;
    const settle = setTimeout(() => {
      end.settled.set(true);
      setOpened(true);
    }, OPENING_MS);
    const grow = setTimeout(() => setGrowing(true), GROW_AFTER_MS);
    return () => {
      clearTimeout(settle);
      clearTimeout(grow);
    };
  }, [drawn, holdsRows, end]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- an opening drawer waits only on a chat that shows
  useEffect(() => () => chatPageGone(drawnKey), [drawnKey]);
  const scrollRef = useAnimatedRef<Animated.ScrollView>();
  const containerRef = useAnimatedRef<View>();
  const contentTop = useSharedValue(above + topClearance);

  const momentum = useSharedValue(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- provide native geometry for history prefetch
  useLayoutEffect(() => {
    contentTop.set(above + topClearance);
    const inner = listRef.current?.getInnerViewRef();
    if (inner) containerRef(inner as never);
  }, [contentTop, above, topClearance, listRef, containerRef]);
  const navigation = useMatterNavigation();
  const focused = useIsFocused();
  const active = useAppActive();
  const visible = focused && active && onScreen && !holdsRows;
  const canPrefetch =
    visible &&
    opened &&
    source === null &&
    detailRef !== null &&
    (status === "live" || (status === "cached" && firstIndex > 0)) &&
    jumpTo === null &&
    hasEarlier &&
    history.error === null;
  // A cached window is a page too. Only its last prepend exposes the server cursor.
  const leading = firstIndex > 0 ? rows[firstIndex]!.key : history.historyCursor;
  const historyState = useRef<ThreadHistoryAutoLoadState>(INITIAL_THREAD_HISTORY_AUTO_LOAD_STATE);
  const historyY = useSharedValue<number | null>(null);
  const historyReach = resolveThreadHistoryPrefetchDistance(viewport.height, Infinity);
  const prefetch = useStableCallback(
    (
      key: string,
      boundary: string | null,
      type: ChatHistoryEvent,
      sample: ThreadHistoryAutoLoadViewport,
      historyLoading?: boolean,
    ) => {
      if (
        !canPrefetch ||
        key !== threadKey ||
        boundary !== leading ||
        !listRef.current ||
        !navigation.isFocused() ||
        !isAppActive() ||
        isRelaying(end) ||
        pendingThreadMessageJump(key) !== null
      )
        return;
      const state = historyState.current;
      if (type === "layout-settled" && state.phase !== "settling") return;
      const next = advanceChatHistory(
        state,
        type,
        sample,
        leading,
        historyLoading ?? history.loading,
      );
      historyState.current = next.state;
      if (next.effect?.target.kind === "top") showEarlier();
    },
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reset native gesture intent across navigation, jumps and programmatic positioning
  useLayoutEffect(() => {
    if (!canPrefetch) return;
    return () => {
      historyState.current = INITIAL_THREAD_HISTORY_AUTO_LOAD_STATE;
      historyY.set(null);
    };
  }, [canPrefetch, historyY]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- settle each prepend at the measured offset before considering another page
  useLayoutEffect(() => {
    const previous = historyState.current.lastScroll;
    if (!canPrefetch || !previous || historyState.current.phase === "idle") return;
    prefetch(
      threadKey,
      leading,
      "sync",
      {
        ...previous,
        scrollOffset: previous.offset,
        timestampMs: performance.now(),
        suppressed: false,
      },
      history.loading,
    );
    if (historyState.current.phase !== "settling") return;
    afterCommitMount(() =>
      runOnUI(() => {
        "worklet";
        requestAnimationFrame(() => {
          const list = measure(scrollRef);
          const content = measure(containerRef);
          if (!list || !content || end.relayoutTail.get() > 0) return;
          runOnJS(prefetch)(
            threadKey,
            leading,
            "layout-settled",
            chatHistoryViewport(
              list.pageY - content.pageY,
              content.height,
              list.height,
              contentTop.get(),
              end.insetBottom.get(),
              performance.now(),
            ),
          );
        });
      })(),
    );
  }, [
    canPrefetch,
    threadKey,
    leading,
    history.loading,
    prefetch,
    scrollRef,
    containerRef,
    contentTop,
    end,
  ]);
  const reportHistory = (event: NativeScrollEvent, type: "begin" | "scroll" | "intent-up") => {
    "worklet";
    historyY.set(event.contentOffset.y);
    runOnJS(prefetch)(
      threadKey,
      leading,
      type,
      chatHistoryViewport(
        event.contentOffset.y,
        event.contentSize.height,
        event.layoutMeasurement.height,
        contentTop.get(),
        event.contentInset.bottom,
        performance.now(),
      ),
    );
  };
  const said = voiceEntries.messages.findLast((message) => message.spoken || message.lost);
  const metadata = transcriptScrollRows(
    rows,
    queuedKeys,
    !!built.live,
    said ? `msg:${said.rowId}` : null,
  );
  const spacing = sentSpacing(
    rows.findLast((row) => row.key === metadata.user),
    botChat !== null,
    stage !== null,
  );
  const pendingIds = new Set(
    [...(pendingRequests?.approvals ?? []), ...(pendingRequests?.userInputs ?? [])].map(
      (pending) => pending.requestId as string,
    ),
  );
  let request: ChatRow | undefined;
  for (const row of rows) {
    if (row.kind !== "card" || source) continue;
    const { item } = row.entry;
    if (item.type !== "approval_request" && item.type !== "user_input_request") continue;
    if (!pendingIds.has(item.requestId)) continue;
    // The list of what waits can still name a request whose own row has its answer.
    if (chatRowShape(row) === "activity") pendingIds.delete(item.requestId);
    else request = row;
  }
  const footer = source ? !!source.cards : pendingIds.size > 0;
  // Separate names: one object holding refs beside plain values reads as a ref to React Compiler.
  const {
    pageLeft,
    jump: jumpScroll,
    nativeAnchor,
    heldRow,
    heldReply,
    holdsEnd,
    visibility: scrollVisibility,
    registry: scrollRowRegistry,
    onLayout: onScrollLayout,
    onScroll: onListScroll,
    restingOffset,
    head: headRef,
    marker: markerRef,
    spacer: spacerRef,
    headroom: headroomRef,
    headroomStyle,
    roomStyle,
    dockStyle,
  } = useChatScroll({
    key: scrollKey,
    rows: metadata,
    ready: !holdsRows && !loading,
    synced,
    active: focused && active,
    working,
    selected: selecting !== null,
    card: request?.key ?? (footer ? "footer" : null),
    needsInput: footer || !!request,
    fields: request?.kind === "card" && request.entry.item.type === "user_input_request",
    padding: spacing.paddingTop,
    trailing: spacing.paddingBottom,
    end,
    composer: contentInsetEndAdjustment,
    contentTop,
    scrollRef,
    momentum,
    anchored: true,
    earlier: hasEarlier,
    rewraps: paned,
    folds,
    column: laidWidth,
    reflow: (key, share, from, to) => {
      const row = rows.find((shown) => shown.key === key);
      return row?.kind === "assistant" ? reflowShare(row.item.text, share, from, to, scale) : share;
    },
    // The bot stage's slide holds the very line itself.
    holdsLine: stage === null,
    onPill: props.onPill,
    onCramped: props.onCramped,
    onKeyboard: props.onKeyboard,
    onHistory: (event, begin) => {
      "worklet";
      if (!canPrefetch || end.relayoutTail.get() > 0) return;
      const type = begin
        ? "begin"
        : chatHistoryScroll(
            historyY.get(),
            event.contentOffset.y,
            end.dragging.get(),
            historyReach,
          );
      if (type) reportHistory(event, type);
    },
  });
  const value: ChatTranscriptValue = {
    reactions,
    environmentId: thread.environmentId,
    threadId: thread.threadId,
    margin,
    stageColumn,
    slide: paned && slideVisible ? { visible: slideVisible } : null,
    stage,
    markdownStyle,
    links,
    canReply: props.canReply,
    pdfBotId: props.canReply && !readOnlyReactions ? (reactionTarget?.botId ?? null) : null,
    canAnswer:
      props.canReply ||
      (props.discussionId != null && status === "live" && discussionError === null),
    discussionId: props.discussionId ?? null,
    agentName,
    workspaceRoot: props.workspaceRoot,
    onPreview: props.onPreview,
    onToggleGroup: (key, open) => {
      end.release.set(end.release.get() + 1);
      setFolds((current) => new Map(current).set(key, open));
    },
    onReveal: (row, onlyIfAbove = false) => {
      const content = listRef.current?.getInnerViewRef();
      if (content === undefined || content === null) return;
      row.measureLayout(content, (_x, y) => {
        if (onlyIfAbove && y >= end.scrollY.get() + above + topClearance) return;
        // At the end the list holds its last row still, which would push this one's start away.
        jumpScroll(Math.max(0, y - above - topClearance - JUMP_CLEARANCE));
      });
    },
    requestReveal: (groupKey) => {
      pendingReveal.current = groupKey;
    },
    takeReveal: (groupKey) => {
      if (pendingReveal.current !== groupKey) return false;
      pendingReveal.current = null;
      return true;
    },
    onSelectText: setSelecting,
    highlightedRequest,
    externalEntries: source?.entries ?? null,
  };
  const landJump = useEffectEvent((index: number, loading: boolean, hasMore: boolean) => {
    if (jumpTo === null) return;
    if (index >= 0) {
      const view = rowViews.get(rows[index]!.key);
      const content = listRef.current?.getInnerViewRef();
      if (view === undefined || content === undefined || content === null) return;
      finishThreadMessageJump(threadKey);
      view.measureLayout(content, (_x, y, _width, height) => {
        const visible = viewport.height - topClearance - COMPOSER_COLLAPSED_CHROME;
        // A target taller than the screen lands by its top, clear of the header.
        const lead = height < visible * 0.6 ? visible * 0.25 : JUMP_CLEARANCE;
        jumpScroll(Math.max(0, y - above - topClearance - lead));
      });
      return;
    }
    if (loading) return;
    if (!hasMore || history.error !== null) {
      finishThreadMessageJump(threadKey);
      return;
    }
    void loadEarlier({
      environmentId: thread.environmentId,
      input: { threadId: thread.threadId, throughEntryId: jumpTo },
    });
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- scrolls the native list to a reply's target once its row renders, or pages history in until it does
  useEffect(() => {
    if (jumpTo !== null && opened) landJump(jumpIndex, history.loading, history.hasMoreHistory);
  }, [jumpTo, jumpIndex, history.loading, history.hasMoreHistory, opened]);

  const landRequestFocus = useEffectEvent(
    (target: PendingThreadRequestFocus, rowIndex: number, inFooter: boolean) => {
      const focusKey = `${target.runId}:${target.requestId}`;
      if (handledRequestFocusRef.current === focusKey) return;
      if (rowIndex >= 0) {
        const view = rowViews.get(rows[rowIndex]!.key);
        const content = listRef.current?.getInnerViewRef();
        if (view === undefined || content === undefined || content === null) return;
        handledRequestFocusRef.current = focusKey;
        finishThreadRequestFocus(threadKey, target.requestId, target.runId);
        view.measureLayout(content, (_x, y, _width, height) => {
          const visible = viewport.height - topClearance - COMPOSER_COLLAPSED_CHROME;
          const lead = height < visible * 0.6 ? visible * 0.25 : JUMP_CLEARANCE;
          jumpScroll(Math.max(0, y - above - topClearance - lead));
        });
        return;
      }
      if (inFooter) {
        handledRequestFocusRef.current = focusKey;
        finishThreadRequestFocus(threadKey, target.requestId, target.runId);
        end.latest.set(end.latest.get() + 1);
      }
    },
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- scrolls to the exact pending approval/question opened from Voice Mode
  useEffect(() => {
    if (activeRequestFocus !== null && opened) {
      landRequestFocus(activeRequestFocus, focusRequestIndex, focusIsPendingFooter);
    }
  }, [activeRequestFocus, focusRequestIndex, focusIsPendingFooter, opened]);
  const keptStyle = useAnimatedStyle(() => ({ height: end.kept.get() }));

  // A page its rows don't fill takes older ones by itself, one load at a time as each is laid out,
  // until they do, also when it is the rows that shrink. Past `FILL_LOADS` in a row, or after a failure, the button asks for the rest.
  const [fills, setFills] = useState(0);
  const canFill =
    visible &&
    drawn &&
    source === null &&
    detailRef !== null &&
    jumpTo === null &&
    rows.length > 0 &&
    (status === "live" || firstIndex > 0) &&
    hasEarlier &&
    history.error === null &&
    !history.loading;
  const fill = useStableCallback((boundary: string | null) => {
    if (!canFill || boundary !== leading || fills >= FILL_LOADS) return;
    setFills(fills + 1);
    showEarlier();
  });
  const fillsPage = canFill && fills < FILL_LOADS;
  const mountedFrom = useSharedValue<string | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- waits until UIKit has mounted the rows, since only native layout knows whether they fill the page
  useLayoutEffect(() => {
    if (!fillsPage) return;
    afterCommitMount(() =>
      runOnUI(() => {
        "worklet";
        requestAnimationFrame(() => mountedFrom.set(leading));
      })(),
    );
  }, [fillsPage, leading, mountedFrom]);
  useAnimatedReaction(
    () => {
      if (!fillsPage || mountedFrom.get() !== leading || pageLeft.get() <= 0) return false;
      const start = measure(headRef);
      const over = measure(headroomRef);
      const last = measure(markerRef);
      if (!start || !over || !last) return false;
      const page = viewport.height - topClearance - contentInsetEndAdjustment.get();
      return last.pageY - start.pageY - over.height < page;
    },
    (short, before) => {
      if (short && before !== true) runOnJS(fill)(leading);
    },
  );

  // The window grows a step once UIKit has mounted the last one, so no step shares a frame with
  // another; a reader scrolling meanwhile keeps the frames, and it grows once they let go. So does
  // the drawer while any of it shows, and the Duo's sidebar as it folds.
  const floorIndex = Math.max(0, rows.length - WINDOW_ROWS);
  const grows = growing && visible && firstIndex > floorIndex;
  const [growStep, setGrowStep] = useState(0);
  const [grownStep, setGrownStep] = useState(0);
  if (growStep !== grownStep) {
    setGrownStep(growStep);
    if (grows) setFirstKey(rows[Math.max(floorIndex, firstIndex - GROW_ROWS)]!.key);
  }
  const drawerReveal = chrome?.drawer?.reveal ?? null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- paces the window's growth by UIKit's mounts, the reader's scrolling and the drawer, all outside React
  useLayoutEffect(() => {
    if (!grows) return;
    let live = true;
    const next = grownStep + 1;
    let stopWaiting: (() => void) | undefined;
    const step = () => {
      stopWaiting?.();
      stopWaiting = undefined;
      if (!live) return;
      if (drawerReveal?.get()) stopWaiting = drawerReveal.subscribe(step);
      else if (end.dragging.get() || momentum.get() || isRelaying(end))
        setTimeout(step, GROW_RETRY_MS);
      else setGrowStep(next);
    };
    afterCommitMount(() =>
      runOnUI(() => {
        "worklet";
        requestAnimationFrame(() => runOnJS(step)());
      })(),
    );
    return () => {
      live = false;
      stopWaiting?.();
    };
  }, [grows, grownStep, end, momentum, drawerReveal]);

  const handleLayout = (event: LayoutChangeEvent) => {
    // A page pushed over the shell lays out once at the window's width before its own insets come.
    const early = !laidOut.current && event.nativeEvent.layout.width > measuredWidth.current + 1;
    laidOut.current = true;
    const next = {
      width: early ? measuredWidth.current : Math.round(event.nativeEvent.layout.width),
      height: Math.round(event.nativeEvent.layout.height),
    };
    measuredWidth.current = next.width;
    setViewport((current) =>
      (pageWidth === null && Math.abs(current.width - next.width) > 1) ||
      Math.abs(current.height - next.height) > 1
        ? next
        : current,
    );
  };

  // A message on its way counts as work from the tap: the run it starts takes the agent a second or
  // more to report. Offline it waits, and says so itself.
  const last = rows.at(-1);
  const sendingMs =
    source !== null || !connected || last === undefined
      ? null
      : last.kind === "pending"
        ? last.message.createdAtMs
        : last.kind === "user" &&
            sentHere(last.item.messageId) &&
            last.item.runId !== shell?.latestRun?.runId
          ? DateTime.toEpochMillis(last.item.startedAt ?? last.item.updatedAt)
          : null;
  const sendingSince =
    sendingMs === null
      ? null
      : new Date(
          last?.kind === "pending" ? toServerClock(thread.environmentId, sendingMs) : sendingMs,
        ).toISOString();
  const liveFactsKey = source === null ? `${props.pane}:${threadKey}` : null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- hands the line over the composer, outside this tree, what only the rows know
  useLayoutEffect(() => {
    if (liveFactsKey !== null) setChatLiveFacts(liveFactsKey, { sendingSince, steps: liveWork });
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- forgets a closed chat's facts
  useLayoutEffect(
    () => () => {
      if (liveFactsKey !== null) setChatLiveFacts(liveFactsKey, null);
    },
    [liveFactsKey],
  );
  const { reduced } = useMatterMotion();
  // Older rows can bring the newest message too, above what is on the page: that one never rises.
  const [sent, setSent] = useState(metadata.user);
  if (metadata.user !== sent && metadata.user !== null && arrival.arrived.has(metadata.user))
    setSent(metadata.user);
  const rises = (row: ChatRow) => !reduced && (row.kind === "pending" || row.kind === "user");

  const historyHeader =
    hadEarlier || history.error !== null ? (
      <View style={styles.history}>
        {history.error !== null || (hasEarlier && !history.loading && fills >= FILL_LOADS) ? (
          <MButton
            title={gt`Load Earlier Messages`}
            variant="tinted"
            size="small"
            loading={history.loading}
            onPress={showEarlier}
          />
        ) : history.loading ? (
          <ActivityIndicator accessibilityLabel={gt`Loading`} />
        ) : null}
        {history.error !== null ? (
          <MText variant="footnote" color="secondaryLabel" align="center">
            {threadErrorText(history.error, m)}
          </MText>
        ) : null}
      </View>
    ) : null;

  const relayoutTailStyle = useAnimatedStyle(() => ({
    height: Math.max(end.relayoutTail.get(), end.shrinking.get()),
  }));
  return (
    <ChatThreadContext value={thread}>
      <ChatSendingContext value={sendingMs !== null}>
        <ChatTranscriptContext value={value}>
          <ChatColumnContext value={column}>
            <ChatEndContext value={end}>
              <ScrollRowsContext value={scrollRowRegistry}>
                <ChatScrollRefContext value={scrollRef}>
                  <NativeAnchorContext
                    value={{
                      place: nativeAnchor,
                      holdsEnd,
                      end: shown.length + AROUND_ROWS,
                      row: heldRow,
                      rowAt: (key) => shown.findIndex((item) => item.row.key === key) + 1,
                      reply: heldReply,
                      folds,
                      sent,
                    }}
                  >
                    <View {...HIDES_KEYBOARD} style={styles.flex} onLayout={handleLayout}>
                      <Animated.View
                        style={[
                          styles.flex,
                          styles.clip,
                          scrollVisibility,
                          readingWidth === null ? reach.frame : { minWidth: readingWidth },
                        ]}
                      >
                        <KeyboardChatScrollView
                          ref={listRef}
                          ScrollViewComponent={CHAT_SCROLL_VIEW}
                          removeClippedSubviews={false}
                          style={[styles.list, { height: listHeight }]}
                          applyWorkaroundForContentInsetHitTestBug
                          contentInsetAdjustmentBehavior="never"
                          scrollIndicatorInsets={{
                            top: above + topClearance,
                            bottom: 0,
                            right: paned && pageSlide ? pageSlide.shellWidth - pageSlide.width : 0,
                          }}
                          offset={props.keyboardOffset}
                          keyboardLiftBehavior="never"
                          restingOffset={restingOffset}
                          onLayout={onScrollLayout}
                          onContentSizeChange={onScrollLayout}
                          keyboardDismissMode="interactive"
                          keyboardShouldPersistTaps="always"
                          contentContainerStyle={[
                            styles.content,
                            readingWidth === null
                              ? reach.content
                              : { width: readingWidth, alignSelf: "flex-start" },
                            { paddingTop: above + topClearance },
                            lead > 0
                              ? {
                                  paddingLeft: reach.content.paddingLeft - barReach.left,
                                  paddingRight: reach.content.paddingRight - barReach.right,
                                }
                              : null,
                          ]}
                          onScroll={onListScroll}
                          scrollEventThrottle={8}
                        >
                          <View ref={headRef} collapsable={false}>
                            <Animated.View
                              ref={headroomRef}
                              collapsable={false}
                              style={headroomStyle}
                            />
                            <ChatRowPage paned={paned} inset={margin}>
                              <ChatSlideRow>{historyHeader}</ChatSlideRow>
                            </ChatRowPage>
                          </View>
                          {shown.map(({ row, leaving }) => (
                            <ChatShell
                              key={row.key}
                              id={row.key}
                              appear={arrival.arrived.has(row.key) && !rises(row)}
                              open={!leaving}
                              onClosed={
                                leaving
                                  ? () =>
                                      setShown((current) =>
                                        current.filter(
                                          (item) => !(item.leaving && item.row === row),
                                        ),
                                      )
                                  : undefined
                              }
                            >
                              <ChatRowPage
                                paned={paned}
                                inset={margin}
                                ref={(view) => {
                                  if (view === null) {
                                    rowViews.delete(row.key);
                                    return;
                                  }
                                  rowViews.set(row.key, view);
                                }}
                              >
                                <MeasuredRow id={row.key}>
                                  <SentRise
                                    rises={arrival.arrived.has(row.key) && rises(row)}
                                    fromEnd={end.fromEnd}
                                  >
                                    <ChatRowView row={row} />
                                  </SentRise>
                                </MeasuredRow>
                              </ChatRowPage>
                            </ChatShell>
                          ))}
                          <ChatShell>
                            <MeasuredRow id="footer">
                              <ChatRowPage paned={paned} inset={margin}>
                                {source === null ? (
                                  <MatterChatFooterCards
                                    environmentId={thread.environmentId}
                                    threadId={thread.threadId}
                                  />
                                ) : (
                                  source.cards
                                )}
                              </ChatRowPage>
                            </MeasuredRow>
                          </ChatShell>
                          <ChatRowPage paned={paned} inset={margin}>
                            <ChatSlideRow>
                              <View collapsable={false} style={{ paddingHorizontal: margin }}>
                                <ChatColumnBox>
                                  {reactionsFailed ? (
                                    <MText
                                      variant="footnote"
                                      color="secondaryInk"
                                      accessibilityRole="alert"
                                    >
                                      {gt`Couldn’t load reactions.`}
                                    </MText>
                                  ) : null}
                                  <ChatLiveWorkContext value={liveWork}>
                                    <BotGroupTailContext value={built.botTailMs}>
                                      {source === null ? null : source.status}
                                    </BotGroupTailContext>
                                  </ChatLiveWorkContext>
                                </ChatColumnBox>
                              </View>
                            </ChatSlideRow>
                          </ChatRowPage>
                          <MeasuredRow id="kept">
                            <Animated.View style={keptStyle} />
                          </MeasuredRow>
                          <EndAnchor />
                          <View
                            ref={markerRef}
                            collapsable={false}
                            style={styles.endMarker}
                            onLayout={onScrollLayout}
                          />
                          <Animated.View
                            ref={spacerRef}
                            onLayout={onScrollLayout}
                            collapsable={false}
                            style={roomStyle}
                          />
                          <Animated.View collapsable={false} style={dockStyle} />
                          <Animated.View collapsable={false} style={relayoutTailStyle} />
                        </KeyboardChatScrollView>
                      </Animated.View>
                      {rows.length === 0 || holdsRows ? (
                        // Over the list, not inside it: an end-aligned list would sink it under the composer.
                        <View
                          pointerEvents={failedCreation === null ? "none" : "box-none"}
                          style={[
                            styles.empty,
                            {
                              top: topClearance,
                              bottom: COMPOSER_COLLAPSED_CHROME + props.keyboardOffset,
                            },
                          ]}
                        >
                          {loading && away !== null ? (
                            // Nothing more comes until the machine is back; the notice says why.
                            <FadesInLate>
                              <MEmptyState
                                symbol="bubble.left.and.bubble.right"
                                title={gt`Chat Not Loaded`}
                                description={gt`This device hasn’t saved this chat. It shows here once ${{ machine: away.name }} is back.`}
                              />
                            </FadesInLate>
                          ) : loading || holdsRows ? (
                            <FadesInLate>
                              <ActivityIndicator />
                            </FadesInLate>
                          ) : failedCreation !== null ? (
                            <MEmptyState
                              symbol="exclamationmark.triangle"
                              title={gt`Couldn’t Start the Chat`}
                              description={failedCreation.reason}
                            >
                              <MButton
                                title={gt`Put Back in Message`}
                                variant="tinted"
                                size="small"
                                onPress={() => {
                                  putBackRefusedChat(failedCreation.message.messageId);
                                  openHomeComposer(zen);
                                }}
                              />
                            </MEmptyState>
                          ) : zen && status !== "deleted" ? null : (
                            <MEmptyState
                              symbol={
                                status === "deleted" ? "trash" : "bubble.left.and.bubble.right"
                              }
                              title={status === "deleted" ? gt`Chat Deleted` : gt`No Messages Yet`}
                              description={
                                status === "deleted"
                                  ? gt`This chat was deleted on its machine.`
                                  : props.discussionId
                                    ? gt`Send a message in the discussion to start.`
                                    : gt`Send a message to start.`
                              }
                            />
                          )}
                        </View>
                      ) : null}
                      {showsRailTitle ? (
                        <RailChatTitle onHeight={setRailHeight} thread={thread} />
                      ) : null}
                      <ChatSelectTextSheet
                        selection={selecting}
                        onClose={() => setSelecting(null)}
                      />
                    </View>
                  </NativeAnchorContext>
                </ChatScrollRefContext>
              </ScrollRowsContext>
            </ChatEndContext>
          </ChatColumnContext>
        </ChatTranscriptContext>
      </ChatSendingContext>
    </ChatThreadContext>
  );
}

/** Taller than any page: the list's height, whatever the window does. */
const LIST_HEIGHT = 1400;

/** A quick load shows nothing in place of its rows; a slower one fades this in. */
function FadesInLate(props: { readonly children: ReactNode }) {
  const opacity = useSharedValue(0);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the spinner's delayed fade runs on the UI thread
  useEffect(() => {
    opacity.set(
      withDelay(MATTER_SPINNER_DELAY_MS, withTiming(1, MATTER_REDUCED_TIMING), ReduceMotion.Never),
    );
  }, [opacity]);
  const style = useAnimatedStyle(() => ({ opacity: opacity.get() }));
  return <Animated.View style={style}>{props.children}</Animated.View>;
}

/**
 * Room for the composer at the end, as tall as the composer over the list. It changes at once
 * with the composer; a shrink holds the end still as a row's does.
 */
const styles = StyleSheet.create({
  flex: { flex: 1 },
  clip: { overflow: "hidden" },
  list: { position: "absolute", left: 0, right: 0, bottom: 0 },
  history: {
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    minHeight: 44,
    paddingTop: 12,
    paddingBottom: 4,
  },
  empty: { position: "absolute", left: 0, right: 0, justifyContent: "center" },
  content: { flexGrow: 1 },
  endMarker: { height: 0 },
});
