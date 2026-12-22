import { DEFAULT_BASE_FONT_SIZE } from "../../../../lib/appearancePreferences";
import { useAtomValue } from "@effect/atom-react";
import { useIsFocused } from "@react-navigation/native";
import { ACCESSIBILITY_FONT_SCALE, BOT_BUBBLE, BotGroupTailContext } from "./bot/BotChatContext";
import {
  pinnedReplyPastEnd,
  sendToTopFinished,
  sendToTopLiftTop,
} from "@t3tools/client-runtime/matter/send-to-top";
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
import { PROVIDER_DISPLAY_NAMES, type ScopedThreadRef } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import { useGT, useMessages } from "gt-react-native";
import {
  createContext,
  useCallback,
  use,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ComponentPropsWithRef,
  type ComponentRef,
  type ReactNode,
  type RefObject,
} from "react";
import {
  ActivityIndicator,
  Dimensions,
  PixelRatio,
  StyleSheet,
  View,
  useColorScheme,
  useWindowDimensions,
  type LayoutChangeEvent,
  type NativeScrollEvent,
} from "react-native";
import {
  KeyboardChatScrollView,
  KeyboardController,
  useKeyboardHandler,
  useReanimatedKeyboardAnimation,
  type KeyboardChatScrollViewProps,
  type KeyboardChatScrollViewRef,
} from "react-native-keyboard-controller";
import Animated, {
  measure,
  ReduceMotion,
  runOnJS,
  runOnUI,
  scrollTo,
  useAnimatedReaction,
  useAnimatedRef,
  useFrameCallback,
  useAnimatedScrollHandler,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withTiming,
  type AnimatedRef,
  type SharedValue,
} from "react-native-reanimated";

import type { FilePreviewSource } from "../../../../components/ui/FilePreviewModal.types";
import { useBarInset } from "../../../../components/ui/useBarInset";
import { isAppActive, useAppActive } from "../../../../lib/appState";
import { scopedThreadKey } from "../../../../lib/scopedEntities";
import { useStableCallback } from "../../../../lib/useStableCallback";
import { NativeScrollViewMarker } from "../../../../native/NativeScrollViewMarker";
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
} from "../../../threads/threadMessageJump";
import {
  finishThreadRequestFocus,
  matchesThreadRequestFocus,
  pendingThreadRequestFocus,
  resolveRuntimeRequestRunId,
  subscribeThreadRequestFocus,
  type PendingThreadRequestFocus,
} from "../../../threads/threadRequestFocus";
import { MATTER_CHAT_CARDS, MatterChatFooterCards } from "./cards";
import { AiStatusRow } from "./cards/AiStatusRow";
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
  ChatRoom,
  ChatShell,
  ChatShellTail,
  ChatSlideRow,
  ChatTailsContext,
  beginChatRelayout,
  isRelaying,
  keepRelaying,
  listChatSlide,
  listChatEnd,
  makeShellMotion,
  takeChatRelayout,
  releaseRoom,
  snapShell,
  type ChatEndState,
  type ChatShellMotion,
} from "./ChatMotionHeight";
import { resolveChatTranscriptOpening, useChatCreationDetail } from "./chatCreation";
import {
  advanceChatHistory,
  chatHistoryScroll,
  chatHistoryViewport,
  type ChatHistoryEvent,
} from "./chatHistoryPrefetch";
import { useChatLinkHandlers, useChatMarkdownStyle } from "./chatMarkdown";
import { MATTER_REDUCED_FADE_MS, MATTER_SPINNER_DELAY_MS, useMatterMotion } from "./chatMotion";
import { chatTopClearance, TITLE_HEIGHT } from "./chatHeaderEdgeMetrics";
import { useInterfaceFontFamilies } from "../ui/interfaceFontStore";
import { MATTER_REDUCED_TIMING } from "../ui/motion";
import { BotTitleHeightContext, RailChatTitle, useSideStatusBar } from "./ChatHeaderEdge";
import { chatOpeningKey, chatPageComplete, chatPageDrawn, chatPageGone } from "./chatOpening";
import { ChatThreadContext } from "./ChatThreadContext";
import { ChatSelectTextSheet } from "./ChatSelectTextSheet";
import {
  PIN_NONE,
  PIN_RESTING,
  PIN_RISING,
  SEND_HEADER_GAP,
  capPinRoom,
  pinnedEffectiveInset,
  pinnedSpacer,
  pinnedTurnRoom,
  sentMessageRest,
  sentRowToPin,
  shouldReassertPinnedScroll,
  trimmedReserve,
  type SendPinState,
} from "./chatSendToTop";
import {
  ChatColumnContext,
  ChatLiveWorkContext,
  ChatTranscriptContext,
  type ChatColumn,
  type ChatTextSelection,
  type ChatTranscriptValue,
} from "./ChatTranscriptContext";
import {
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
import { useShellLayout } from "../navigation/useShellLayout";
import { useMatterNavigation } from "../navigation/matterRoutes";
import { useHideWorkSetting } from "./hideWorkStore";
import {
  PageContentWidthContext,
  ShellChromeContext,
  ShellSideInsetsContext,
} from "../navigation/shellChrome";
import { MButton } from "../ui/MButton";
import { MEmptyState } from "../ui/MEmptyState";
import { MText } from "../ui/MText";
import { useChatColumn, useBarReach, useLayoutMargin, useUnderBarReach } from "../ui/tokens";

/** Following the newest text holds while the reader is within this of the end (spec §3). */
const FOLLOW_END_PT = 24;
/** Rows a chat opens with; Load Earlier Messages shows this many more before asking the server. */
const WINDOW_ROWS = 40;
/** Long enough for an opening chat's rows to measure, so none of them springs into place. */
const OPENING_MS = 600;
/** How long after its first page draws a chat's window starts to grow: past the drawer's slide. */
const GROW_AFTER_MS = 550;
/** Rows that join the window per step: few, so no step holds UIKit for long. */
const GROW_ROWS = 4;
const GROW_RETRY_MS = 150;
const NO_OUTBOX: ReadonlyArray<never> = [];
const NO_KEYS: ReadonlySet<string> = new Set();
const NO_ROWS: ReadonlyArray<never> = [];
/** How far below the header a jump lands a reply's target. */
const JUMP_CLEARANCE = 12;
/** The most of the transcript's height a turn's leftover room may keep once it ends. */
const KEPT_ROOM_SHARE = 0.3;
/** How long a sent message's pin keeps fitting its room after the turn ends or the page moves. */
const PIN_SETTLE_MS = 1200;
/** The longest a rise waits for the room below its message to lay out. */
const PIN_WAIT_MS = 400;
const PIXEL_RATIO = PixelRatio.get();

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
  working: boolean,
): ChatPendingMessage {
  return {
    messageId: message.messageId,
    text: message.text,
    context: message.context,
    attachmentCount: message.attachments.length,
    createdAtMs: Date.parse(message.createdAt),
    acknowledged,
    queued: !acknowledged && working,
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
 * makes way for lands where it will rest. A row that comes back while leaving opens again.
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
    if (stayed) result.push(...leaving);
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

// The title carries its own material. A second UIKit edge would blur the lines below it.
const CHAT_SCROLL_EDGES = {
  top: "hidden",
  bottom: "soft",
  left: "hidden",
  right: "hidden",
} as const;

const ChatScrollRefContext = createContext<AnimatedRef<Animated.ScrollView> | null>(null);

function ChatScrollView({ ref, ...props }: ComponentPropsWithRef<typeof Animated.ScrollView>) {
  const own = use(ChatScrollRefContext);
  const attach = (node: Animated.ScrollView | null) => {
    if (typeof ref === "function") ref(node);
    else if (ref) ref.current = node;
    own?.(node);
  };
  // On the Duo (both upright and landscape), floating bar controls sit in UIKit's top status-tap
  // band, so tapping the sidebar toggle would otherwise scroll the transcript to its top first.
  const suppressScrollToTop = useShellLayout().suppressScrollToTop;
  return (
    <NativeScrollViewMarker style={styles.flex} scrollEdgeEffects={CHAT_SCROLL_EDGES}>
      <Animated.ScrollView ref={attach} scrollsToTop={!suppressScrollToTop} {...props} />
    </NativeScrollViewMarker>
  );
}

// The prop is typed as a forwardRef component; a React 19 function component takes its ref as a prop.
const CHAT_SCROLL_VIEW = ChatScrollView as NonNullable<
  KeyboardChatScrollViewProps["ScrollViewComponent"]
>;

let tailCount = 0;
function nextTailId(): number {
  tailCount += 1;
  return tailCount;
}

/**
 * The chat's messages in one native scroll view. At the end it keeps a marker after the last row
 * still (`maintainVisibleContentPosition`), so a row that grows, arrives or folds moves the rows
 * above it, never the end; scrolled up, the first visible row holds. Heights spring in `ChatShell`.
 */
export function ChatTranscript({
  listRef,
  contentInsetEndAdjustment,
  end,
  sendPin,
  sendToTop,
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
  /** The composer's height as the chat opens, before it has measured itself. */
  readonly openingComposerHeight: number;
  readonly keyboardOffset: number;
  readonly end: ChatEndState;
  /** "New messages scroll to top": on, a sent message rests under the bar while its reply grows. */
  readonly sendToTop: boolean;
  readonly sendPin: SendPinState;
  readonly onPreview: (source: FilePreviewSource) => void;
  /** Whether the reader is more than a screen from the newest message. */
  readonly onFarFromEndChange: (far: boolean) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { thread } = props;
  const threadKey = scopedThreadKey(thread.environmentId, thread.threadId);
  const stage = useDuoStage();
  const pinsSends = sendToTop && stage === null;
  const layoutMargin = useLayoutMargin();
  const margin = stage ? DUO_STAGE.leading : layoutMargin;
  const trailing = stage ? DUO_STAGE.trailing : layoutMargin;
  const reach = useUnderBarReach();
  // Beside the bar the column starts or ends on it, a margin wider.
  const barReach = useBarReach();
  const pendingReveal = useRef<string | null>(null);
  // The page's size until the transcript lays out: the window less the sides the shell keeps clear
  // (the Duo's vertical bar), so the first page lays its rows out at the width they keep.
  const sides = use(ShellSideInsetsContext);
  const [viewport, setViewport] = useState(() => {
    const window = Dimensions.get("window");
    return {
      width: Math.round(window.width - sides.left - sides.right),
      height: Math.round(window.height),
    };
  });
  // On the flat Duo the list keeps the whole page's width, so nothing clips a row while the
  // sidebar slides. In landscape its rows take the pane's width as the slide starts; upright they
  // keep the page's, and the page slides off.
  const pageSlide = use(PageContentWidthContext);
  const readingWidth = pageSlide?.openPaneWidth == null ? null : pageSlide.shellWidth;
  const paned = pageSlide?.contentEdge != null;
  const lead = readingWidth === null ? barReach.left + barReach.right : 0;
  const pageWidth = (paned ? null : readingWidth) ?? pageSlide?.width ?? null;
  const picking = pageSlide?.pickEdge != null;
  // The list stands on the page's bottom at a height no page reaches, its top clipped: a page that
  // grows or shrinks (the device folding or turning) moves only the clip, so the end stays put in
  // the frame that changes it, and rows above it take the change.
  const listHeight = Math.max(LIST_HEIGHT, viewport.height);
  const above = listHeight - viewport.height;
  const hidden = useSharedValue(above);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the scroll handler reads the clipped part on the UI thread
  useLayoutEffect(() => hidden.set(above), [hidden, above]);
  const width = pageWidth ?? viewport.width;
  const measuredWidth = useRef(viewport.width);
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
  const [folds, setFolds] = useState<ReadonlyMap<string, boolean>>(new Map());
  const [selecting, setSelecting] = useState<ChatTextSelection | null>(null);
  const [pinned, setPinned] = useState(true);
  const [opened, setOpened] = useState(false);
  const [onScreen, setOnScreen] = useState(false);
  const [composerRoom] = useState(() => makeShellMotion(props.openingComposerHeight));
  const [tails, setTails] = useState<ReadonlyArray<{ id: number; motion: ChatShellMotion }>>([]);
  const [registerTail] = useState(() => (motion: ChatShellMotion) => {
    const id = nextTailId();
    setTails((current) => [...current, { id, motion }]);
    return () => setTails((current) => current.filter((tail) => tail.id !== id));
  });

  // A chat from outside the thread store (or a newly queued creation not yet delivered to the
  // server) reads none of the thread's detail atoms: an early subscribe would hit 404, flash
  // "deleted", and sleep in retry backoff while the host creates the thread.
  const { failedCreation, detailRef } = useChatCreationDetail(source === null ? thread : null);
  const entries = useAtomValue(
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
  const history = useAtomValue(
    source === null && detailRef !== null
      ? environmentThreadDetails.historyAtom(detailRef)
      : NO_HISTORY_ATOM,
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
  const pending: ReadonlyArray<ChatPendingMessage> = source?.pending ?? [
    ...acknowledged.map((message) => pendingMessage(message, true, working)),
    ...outbox.map((message) => pendingMessage(message, false, working)),
  ];
  const { zen } = useMatterNavigationMode();
  const botChat = useBotChat();
  const hideWorkSetting = useHideWorkSetting().value || zen;
  // Every bot conversation hides its work; a reply's menu shows its tool calls.
  const hideWork = botChat !== null || hideWorkSetting;
  const built = buildChatTranscriptRows(entries, pending, {
    hasCard,
    folds,
    working,
    hideWork,
    artifactThreadId: props.chatArtifacts && !source ? thread.threadId : null,
    bot: botChat === null ? null : botChat.direct ? DIRECT_ROWS : BOT_ROWS,
  });
  const [shownRows, setShownRows] = useState(built.rows);
  const rows = reuseChatRows(shownRows, built.rows);
  if (rows !== shownRows) setShownRows(rows);
  const [arrival, setArrival] = useState({ rows, hidden: built.hidden, arrived: NO_KEYS });
  // The message this device sent rests under the bar while its reply grows below it. A chat that
  // opens on one (Home's send) pins it too.
  const [pin, setPin] = useState<{ readonly key: string | null; readonly phase: number }>(() => {
    const key = pinsSends ? sentRowToPin(NO_ROWS, rows, Date.now()) : null;
    return { key, phase: key === null ? PIN_NONE : PIN_RISING };
  });
  if (arrival.rows !== rows) {
    // oxlint-disable-next-line react/purity -- Reads the clock only in the render-phase adjustment that runs when the rows change, to tell a sync from live rows.
    const now = Date.now();
    setArrival({
      rows,
      hidden: built.hidden,
      arrived: arrivedRowKeys(arrival.rows, rows, arrival.arrived, now, arrival.hidden),
    });
    const sent = pinsSends ? sentRowToPin(arrival.rows, rows, now) : null;
    if (sent !== null && sent !== pin.key) setPin({ key: sent, phase: PIN_RISING });
  }
  // Turned off, or its message gone (a send that failed): the chat follows its end again.
  if (pin.key !== null && (!pinsSends || !rows.some((row) => row.key === pin.key))) {
    setPin({ key: null, phase: PIN_NONE });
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
  const openingIndex =
    chosenFirstKey === undefined && rows.length > 0
      ? openingFirstIndex(rows, viewport.height, columnWidth, WINDOW_ROWS)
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
  const topClearance = chatTopClearance(
    useBarInset(),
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
      : chatMarkdownStyle;
  const providers = useRemoteEnvironmentRuntime(thread.environmentId)?.serverConfig?.providers;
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
    onToggleGroup: (key, open) => setFolds((current) => new Map(current).set(key, open)),
    onReveal: (row, onlyIfAbove = false) => {
      const content = listRef.current?.getInnerViewRef();
      if (content === undefined || content === null) return;
      row.measureLayout(content, (_x, y) => {
        if (onlyIfAbove && y >= end.scrollY.get() + above + topClearance) return;
        // At the end the list holds its last row still, which would push this one's start away.
        runOnUI(() => {
          "worklet";
          end.pinned.set(false);
        })();
        listRef.current?.scrollTo({
          y: Math.max(0, y - above - topClearance - JUMP_CLEARANCE),
          animated: true,
        });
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
  const showEarlier = () => {
    if (firstIndex > 0) {
      setFirstKey(rows[Math.max(0, firstIndex - WINDOW_ROWS)]!.key);
      return;
    }
    setFirstKey(null);
    void loadEarlier({ environmentId: thread.environmentId, input: { threadId: thread.threadId } });
  };

  const [rowViews] = useState(() => new Map<string, ComponentRef<typeof View>>());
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
        runOnUI(() => {
          "worklet";
          end.pinned.set(false);
        })();
        listRef.current?.scrollTo({
          y: Math.max(0, y - above - topClearance - lead),
          animated: true,
        });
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
          runOnUI(() => {
            "worklet";
            end.pinned.set(false);
          })();
          listRef.current?.scrollTo({
            y: Math.max(0, y - above - topClearance - lead),
            animated: true,
          });
        });
        return;
      }
      if (inFooter) {
        handledRequestFocusRef.current = focusKey;
        finishThreadRequestFocus(threadKey, target.requestId, target.runId);
        listRef.current?.scrollToEnd({ animated: true });
      }
    },
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- scrolls to the exact pending approval/question opened from Voice Mode
  useEffect(() => {
    if (activeRequestFocus !== null && opened) {
      landRequestFocus(activeRequestFocus, focusRequestIndex, focusIsPendingFooter);
    }
  }, [activeRequestFocus, focusRequestIndex, focusIsPendingFooter, opened]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears the temporary highlight ring after focusing an approval/question card
  useEffect(() => {
    if (focusRequestKey === null || dismissedHighlightKey === focusRequestKey) return;
    const timer = setTimeout(() => setDismissedHighlightKey(focusRequestKey), 3_500);
    return () => clearTimeout(timer);
  }, [focusRequestKey, dismissedHighlightKey]);

  // A new scroll view shows its top, so the chat opens on a page one screen tall whose rows stand
  // at its end (the earlier ones overflow above, out of view). Once that page is on screen it grows
  // to all its rows, and the anchor that keeps the end marker still scrolls to match: the rows
  // draw at their size in the chat's first frame, at its end.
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
  const completed = useRef<string | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tells the upright Duo sidebar its slide can start: this commit holds the rows, not the spinner
  useLayoutEffect(() => {
    if (!drawable || loading || holdsRows || completed.current === drawnKey) return;
    completed.current = drawnKey;
    chatPageComplete(drawnKey);
  }, [drawable, loading, holdsRows, drawnKey]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- timers from the first page, or from held rows joining: once the opened chat has measured its heights spring, and once the drawer's slide is past the window grows
  useEffect(() => {
    if (!drawn || holdsRows || picking) return;
    const settle = setTimeout(() => {
      end.settled.set(true);
      setOpened(true);
    }, OPENING_MS);
    const grow = setTimeout(() => setGrowing(true), GROW_AFTER_MS);
    return () => {
      clearTimeout(settle);
      clearTimeout(grow);
    };
  }, [drawn, holdsRows, picking, end]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- an opening drawer waits only on a chat that shows
  useEffect(() => () => chatPageGone(drawnKey), [drawnKey]);
  // Room past this much shuts as the turn ends; a short reply keeps the rest under it.
  const keptRoom = Math.round(viewport.height * KEPT_ROOM_SHARE);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the turn's end shuts what room its rows left past the kept share, in the frame its status row shuts
  useLayoutEffect(() => {
    if (!working) afterCommitMount(() => runOnUI(releaseRoom)(end, keptRoom));
  }, [working, end, keptRoom]);

  useAnimatedReaction(
    () => end.pinned.get(),
    (next, previous) => {
      if (next !== previous) runOnJS(setPinned)(next);
    },
  );
  // When a short transcript rewraps, UIKit can keep the offset of the temporary relayout
  // space even after the content fits. Restore the end on both width and height changes,
  // once the space is gone, only for a reader still following the end.
  const listSize = useRef<{ width: number; height: number } | null>(null);
  // While rows rewrap, the room held past the end would show at the end: it is kept once that goes.
  const keepsEnd = useRef(false);
  const keepEnd = () => {
    if (end.relayoutTail.get() > 0) {
      keepsEnd.current = true;
      return;
    }
    listRef.current?.scrollToEnd({ animated: false });
  };
  const keepEndAfterRelayout = () => {
    if (!keepsEnd.current) return;
    keepsEnd.current = false;
    if (end.pinned.get() && !end.dragging.get() && sendPin.phase.get() === PIN_NONE) {
      listRef.current?.scrollToEnd({ animated: false });
    }
  };
  useAnimatedReaction(
    () => end.relayoutTail.get() === 0,
    (free, before) => {
      if (free && before === false) runOnJS(keepEndAfterRelayout)();
    },
  );
  const inBotChat = botChat !== null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a cold chat draws as an agent's until the bot list loads, and the list's anchor misses what the bot's look then adds and drops
  useLayoutEffect(() => {
    if (!inBotChat) return;
    afterCommitMount(() =>
      runOnUI(() => {
        "worklet";
        requestAnimationFrame(() =>
          requestAnimationFrame(() => {
            if (sendPin.phase.get() !== PIN_NONE) return;
            if (end.pinned.get() && !end.dragging.get()) runOnJS(keepEnd)();
          }),
        );
      })(),
    );
  }, [inBotChat, end, sendPin, keepEnd]);
  const handleListLayout = (event: LayoutChangeEvent) => {
    const { width, height } = event.nativeEvent.layout;
    const previous = listSize.current;
    listSize.current = { width, height };
    const resized =
      previous !== null &&
      (Math.abs(previous.height - height) > 1 || Math.abs(previous.width - width) > 1);
    if (!resized && !KeyboardController.isVisible()) return;
    runOnUI(() => {
      "worklet";
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          // A pinned turn keeps its message still instead; the chat never follows its reply.
          if (sendPin.phase.get() !== PIN_NONE) return;
          if (end.pinned.get() && !end.dragging.get() && (resized || end.holding.get() === 0)) {
            runOnJS(keepEnd)();
          }
        }),
      );
    })();
  };
  // While rows rewrap at a new width, the list's anchor misses heights set on the UI thread, so the
  // end is put back on the list's bottom in the frame it moves, not once the rows settle.
  const scrollRef = useAnimatedRef<Animated.ScrollView>();
  const containerRef = useAnimatedRef<View>();
  const headRef = useAnimatedRef<View>();
  const markerRef = useAnimatedRef<View>();
  const reserveRef = useAnimatedRef<View>();
  const contentTop = useSharedValue(above + topClearance);

  const momentum = useSharedValue(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- hands the list to the blocks' worklets on the UI thread
  useEffect(() => {
    runOnUI(() => {
      "worklet";
      end.scroll.set({ list: scrollRef, over: above });
    })();
  }, [end, scrollRef, above]);
  const pinEnd = useFrameCallback(() => {
    if (!end.pinned.get() || end.dragging.get() || sendPin.phase.get() !== PIN_NONE) return;
    const list = measure(scrollRef);
    const head = measure(headRef);
    const marker = measure(markerRef);
    if (list === null || head === null || marker === null) return;
    const offset = list.pageY + contentTop.get() - head.pageY;
    const gap = marker.pageY - (list.pageY + list.height - end.insetBottom.get());
    if (offset >= 0 && Math.abs(gap) > 0.5) scrollTo(scrollRef, 0, offset + gap, false);
  }, false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the pin reads where the rows start on the UI thread
  useLayoutEffect(() => contentTop.set(above + topClearance), [contentTop, above, topClearance]);
  const [pinning, setPinning] = useState(false);
  useAnimatedReaction(
    () => end.relayoutTail.get() > 0,
    (on, before) => {
      if (on !== before) runOnJS(setPinning)(on);
    },
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- runs the pin's frame callback only while rows rewrap, once Reanimated has registered it
  useEffect(() => pinEnd.setActive(pinning), [pinEnd, pinning]);
  const far = useSharedValue(false);
  const { onFarFromEndChange } = props;
  const reportFar = (isFar: boolean) => {
    "worklet";
    if (isFar === far.get()) return;
    far.set(isFar);
    runOnJS(onFarFromEndChange)(isFar);
  };
  const navigation = useMatterNavigation();
  const focused = useIsFocused();
  const active = useAppActive();
  const visible = focused && active && onScreen && !holdsRows;
  const canPrefetch =
    visible &&
    opened &&
    !pinning &&
    source === null &&
    detailRef !== null &&
    (status === "live" || (status === "cached" && firstIndex > 0)) &&
    jumpTo === null &&
    pin.phase !== PIN_RISING &&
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
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- settle each prepend at UIKit's anchored offset before considering another page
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
  const onScroll = useAnimatedScrollHandler({
    onBeginDrag: (event) => {
      end.dragging.set(true);
      capPinRoom(sendPin);
      if (canPrefetch) reportHistory(event, "begin");
      // Holds sit below the end; a drag could pull them into view, so they all go now.
      end.epoch.set(end.epoch.get() + 1);
      end.holding.set(0);
    },
    onScroll: (event) => {
      end.scrollY.set(event.contentOffset.y);
      end.insetBottom.set(event.contentInset.bottom);
      const fromEnd =
        event.contentSize.height -
        end.relayoutTail.get() +
        event.contentInset.bottom -
        (event.contentOffset.y + event.layoutMeasurement.height);
      // A chat that follows its end only ever closes the distance: growth never opens it.
      const away = end.fromEnd.get();
      if (end.dragging.get() || momentum.get() || !end.pinned.get()) end.fromEnd.set(fromEnd);
      else if (Math.abs(fromEnd) < Math.abs(away)) end.fromEnd.set(fromEnd);
      const phase = sendPin.phase.get();
      const inset = Math.max(0, event.contentInset.bottom);
      if (end.dragging.get() || momentum.get()) {
        if (canPrefetch && phase !== PIN_RISING && end.relayoutTail.get() === 0) {
          const type = chatHistoryScroll(
            historyY.get(),
            event.contentOffset.y,
            end.dragging.get(),
            historyReach,
          );
          if (type !== null) reportHistory(event, type);
        }
        const atEnd = fromEnd <= FOLLOW_END_PT;
        end.pinned.set(atEnd);
        // The reader scrolls a pinned turn: its room past the bottom edge goes as it scrolls out.
        if (phase !== PIN_NONE && sendPin.cap.get() >= 0) {
          const list = measure(scrollRef);
          const marker = measure(markerRef);
          const room = measure(reserveRef);
          if (list !== null && marker !== null && room !== null) {
            const kept = trimmedReserve(
              room.height + inset,
              sendPin.cap.get(),
              marker.pageY - (list.pageY + list.height - inset),
            );
            sendPin.cap.set(kept);
            if (kept !== sendPin.reserve.get()) sendPin.reserve.set(kept);
          }
        }
        // Scrolled to the end of a reply that ran past it, the chat follows its end again; with
        // room still below the reply, the end is where the message rests.
        if (phase === PIN_RESTING && atEnd && pinnedSpacer(sendPin.reserve.get(), inset) <= 0.5) {
          sendPin.reserve.set(0);
          sendPin.phase.set(PIN_NONE);
        }
      }
      reportFar(
        phase === PIN_NONE
          ? !end.pinned.get() &&
              fromEnd >
                (stage ? DUO_STAGE.jumpAfter : event.layoutMeasurement.height - hidden.get())
          : phase === PIN_RESTING &&
              pinnedReplyPastEnd(fromEnd - pinnedSpacer(sendPin.reserve.get(), inset)),
      );
    },
    onEndDrag: () => {
      end.dragging.set(false);
    },
    onMomentumBegin: () => {
      momentum.set(true);
    },
    onMomentumEnd: () => {
      momentum.set(false);
      historyY.set(null);
    },
  });

  // A sent message's pin. The list's anchor holds the message still while anything below it
  // changes, and the room after the rows grows and shrinks with what lies below it, so the chat's
  // end stays on the bottom edge until the reply runs past it.
  const { reduced } = useMatterMotion();
  const pinKey = pin.key;
  const pinIndex =
    pinKey === null ? -1 : shown.findIndex((item) => item.row.key === pinKey && !item.leaving);
  const sentLead = sentSpacing(shown[pinIndex]?.row, botChat !== null, stage !== null).paddingTop;
  const pinRowRef = useAnimatedRef<View>();
  // The exchange before the sent message starts at its user message; the message may stay below it.
  let turnKey: string | null = null;
  for (let index = pinIndex - 1; index >= 0; index -= 1) {
    const { row, leaving } = shown[index]!;
    if (leaving || (row.kind !== "user" && row.kind !== "pending")) continue;
    turnKey = row.key;
    break;
  }
  const turnRowRef = useAnimatedRef<View>();
  const hasTurnRow = useSharedValue(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the pin measures the previous exchange on the UI thread only while its row is the one referenced
  useLayoutEffect(() => hasTurnRow.set(turnKey !== null), [hasTurnRow, turnKey]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- hands the list's content view to the UI thread, which reads the rows' content offsets from it
  useLayoutEffect(() => {
    const inner = listRef.current?.getInnerViewRef();
    if (inner) containerRef(inner as never);
  }, [listRef, containerRef]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- arms or drops the pin on the UI thread, whose frame callback lifts the message
  useLayoutEffect(() => {
    runOnUI((key: string | null) => {
      "worklet";
      sendPin.startedAt.set(-1);
      sendPin.armedAt.set(-1);
      sendPin.fade.set(1);
      sendPin.cap.set(-1);
      if (key === null) {
        sendPin.phase.set(PIN_NONE);
        sendPin.reserve.set(0);
        return;
      }
      sendPin.phase.set(PIN_RISING);
      // The message's rest is the end: rows below it hold their room as they shrink there.
      end.pinned.set(true);
    })(pinKey);
  }, [pinKey, sendPin, end]);
  const setPinPhase = (phase: number) =>
    setPin((current) => (current.phase === phase ? current : { ...current, phase }));
  useAnimatedReaction(
    () => sendPin.phase.get(),
    (next, previous) => {
      if (previous !== null && next !== previous) runOnJS(setPinPhase)(next);
    },
  );
  const keyboard = useReanimatedKeyboardAnimation();
  const keyboardTargetHeight = useSharedValue(Number.POSITIVE_INFINITY);
  useKeyboardHandler({
    onStart: (event) => {
      "worklet";
      keyboardTargetHeight.set(event.height);
    },
    onEnd: (event) => {
      "worklet";
      keyboardTargetHeight.set(event.height);
    },
  });
  const keyboardOffset = props.keyboardOffset;
  const placeMessage = (rowContentTop: number, top: number) => {
    "worklet";
    scrollTo(scrollRef, 0, rowContentTop - hidden.get() - top, false);
  };
  const pinFrame = useFrameCallback((frame) => {
    const phase = sendPin.phase.get();
    if (phase === PIN_NONE) return;
    const list = measure(scrollRef);
    const row = measure(pinRowRef);
    const marker = measure(markerRef);
    const reserve = measure(reserveRef);
    const container = measure(containerRef);
    if (list === null || row === null || marker === null || reserve === null) return;
    if (container === null) return;
    const bar = contentTop.get() - hidden.get();
    const inset = pinnedEffectiveInset(
      end.insetBottom.get(),
      -keyboard.height.get(),
      keyboardOffset,
      keyboardTargetHeight.get(),
    );
    // From the transcript's top edge (under the bar) to its bottom edge (over the keyboard).
    const visibleHeight = list.height - hidden.get() - end.insetBottom.get();
    if (phase === PIN_RISING && sendPin.startedAt.get() < 0) {
      // Where the message rests is settled before it moves and then held, so nothing measuring
      // later (the message, the composer, the keyboard) moves it again.
      const head = measure(headRef);
      const turn = hasTurnRow.get() ? measure(turnRowRef) : null;
      const allAbove = head === null ? 0 : row.pageY - head.pageY;
      sendPin.rest.set(
        sentMessageRest({
          clearTop: bar + SEND_HEADER_GAP,
          lead: sentLead,
          usableBottom: visibleHeight - contentInsetEndAdjustment.get(),
          messageHeight: row.height,
          turnAbove: turn === null ? allAbove : row.pageY - turn.pageY,
          allAbove,
        }),
      );
    }
    const cap = sendPin.cap.get();
    // A late capsule measurement or a turn of the device can raise the minimum after launch.
    // Once the reader has dragged the pinned turn, leave its position to them.
    const minimum = bar + SEND_HEADER_GAP - sentLead;
    const lifted = cap < 0 && sendPin.rest.get() < minimum;
    if (lifted) sendPin.rest.set(minimum);
    const rest = sendPin.rest.get();
    const room =
      Math.round(
        pinnedTurnRoom({
          pageHeight: list.height - hidden.get(),
          restTop: rest,
          belowTop: marker.pageY - row.pageY - reserve.height,
          cap,
        }) * PIXEL_RATIO,
      ) / PIXEL_RATIO;
    if (cap >= 0) sendPin.cap.set(room);
    // Whether the room set last frame has laid out; the row it sits under may still be growing in.
    const laid = Math.abs(reserve.height - pinnedSpacer(sendPin.reserve.get(), inset)) <= 1;
    if (room !== sendPin.reserve.get()) sendPin.reserve.set(room);
    // Offsets within the content don't depend on the scroll state the measures read, which can
    // trail the list's own; the scroll position comes from its events.
    const rowContentTop = row.pageY - container.pageY;
    const scrollY = end.scrollY.get();
    if (phase === PIN_RESTING) {
      const currentTop = row.pageY - (list.pageY + hidden.get());
      if (
        shouldReassertPinnedScroll({
          phase,
          cap,
          dragging: end.dragging.get(),
          momentum: momentum.get(),
          lifted,
          currentTop,
          targetTop: rest,
        })
      ) {
        placeMessage(rowContentTop, rest);
      }
      // The room is blank: only the reply running past the bottom edge leaves anything to jump to.
      const endBelow =
        marker.pageY -
        reserve.height -
        container.pageY -
        (scrollY + list.height - end.insetBottom.get());
      reportFar(pinnedReplyPastEnd(endBelow));
      return;
    }
    reportFar(false);
    if (sendPin.startedAt.get() < 0) {
      // The rise starts once the room it rises into, set this first frame, has laid out.
      if (sendPin.armedAt.get() < 0) {
        sendPin.armedAt.set(frame.timestamp);
        return;
      }
      if (!laid && frame.timestamp - sendPin.armedAt.get() < PIN_WAIT_MS) return;
      sendPin.from.set(rowContentTop - scrollY - hidden.get());
      // The first step is this frame's: the message has already shown where it landed.
      sendPin.startedAt.set(frame.timestamp - (frame.timeSincePreviousFrame ?? 0));
      if (reduced) {
        sendPin.fade.set(
          withTiming(0, {
            duration: MATTER_REDUCED_FADE_MS / 2,
            reduceMotion: ReduceMotion.Never,
          }),
        );
      }
    }
    const elapsed = frame.timestamp - sendPin.startedAt.get();
    sendPin.tick.set(elapsed);
    // Reduce Motion dissolves the transcript to the message's rest instead of sliding it there.
    if (reduced) {
      if (elapsed < MATTER_REDUCED_FADE_MS / 2) return;
      placeMessage(rowContentTop, rest);
      sendPin.fade.set(
        withTiming(1, { duration: MATTER_REDUCED_FADE_MS / 2, reduceMotion: ReduceMotion.Never }),
      );
      sendPin.phase.set(PIN_RESTING);
      return;
    }
    placeMessage(
      rowContentTop,
      sendToTopLiftTop({
        from: sendPin.from.get(),
        rest,
        visibleBottom: visibleHeight,
        elapsedMs: elapsed,
      }),
    );
    if (sendToTopFinished(elapsed)) sendPin.phase.set(PIN_RESTING);
  }, false);
  // A turn can wait minutes between changes. Wake for shell springs (including folds
  // driven entirely on the UI thread) and let the display link sleep between them.
  const [settling, setSettling] = useState(false);
  const settleTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const settle = useCallback(() => {
    if (settleTimer.current !== null) clearTimeout(settleTimer.current);
    else setSettling(true);
    settleTimer.current = setTimeout(() => {
      settleTimer.current = null;
      setSettling(false);
    }, PIN_SETTLE_MS);
  }, []);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- synchronize the measurement window with native viewport and turn transitions
  useLayoutEffect(() => {
    if (pin.phase === PIN_RESTING && onScreen && drawn) settle();
    return () => {
      if (settleTimer.current !== null) clearTimeout(settleTimer.current);
      settleTimer.current = null;
    };
  }, [pin.phase, onScreen, drawn, settle]);
  useAnimatedReaction(
    () =>
      sendPin.phase.get() === PIN_RESTING && onScreen && drawn
        ? [
            end.layoutVersion.get(),
            laidWidth,
            viewport.height,
            working,
            end.relayout.get(),
            end.insetBottom.get(),
            keyboard.height.get(),
            keyboard.progress.get(),
            keyboardTargetHeight.get(),
            contentInsetEndAdjustment.get(),
            hidden.get(),
            contentTop.get(),
          ]
        : null,
    (next, previous) => {
      if (next !== null && previous !== null && next.some((value, i) => value !== previous[i]))
        runOnJS(settle)();
    },
  );
  const pinTracking =
    sendToTop &&
    pin.phase !== PIN_NONE &&
    pinIndex >= 0 &&
    onScreen &&
    drawn &&
    (pin.phase === PIN_RISING || settling);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- runs the pin's frame callback only while something below the message can move
  useEffect(() => pinFrame.setActive(pinTracking), [pinFrame, pinTracking]);
  const reserveStyle = useAnimatedStyle(() => ({
    height: pinnedSpacer(
      sendPin.reserve.get(),
      pinnedEffectiveInset(
        end.insetBottom.get(),
        -keyboard.height.get(),
        keyboardOffset,
        keyboardTargetHeight.get(),
      ),
    ),
  }));
  const tickStyle = useAnimatedStyle(() => ({ transform: [{ translateY: -sendPin.tick.get() }] }));
  const fadeStyle = useAnimatedStyle(() => ({ opacity: sendPin.fade.get() }));

  // The window grows a step once UIKit has mounted the last one, so no step shares a frame with
  // another; a reader scrolling meanwhile keeps the frames, and it grows once they let go.
  const floorIndex = Math.max(0, rows.length - WINDOW_ROWS);
  const grows = growing && visible && firstIndex > floorIndex;
  const [growStep, setGrowStep] = useState(0);
  const [grownStep, setGrownStep] = useState(0);
  if (growStep !== grownStep) {
    setGrownStep(growStep);
    if (grows) setFirstKey(rows[Math.max(floorIndex, firstIndex - GROW_ROWS)]!.key);
  }
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- paces the window's growth by UIKit's mounts and the reader's scrolling, both on the UI thread
  useLayoutEffect(() => {
    if (!grows) return;
    let live = true;
    const next = grownStep + 1;
    const step = () => {
      if (!live) return;
      if (end.dragging.get() || momentum.get()) setTimeout(step, GROW_RETRY_MS);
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
    };
  }, [grows, grownStep, end, momentum]);

  const handleLayout = (event: LayoutChangeEvent) => {
    if (pin.phase === PIN_RESTING) settle();
    const next = {
      width: Math.round(event.nativeEvent.layout.width),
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

  const historyHeader =
    hasEarlier || history.error !== null ? (
      <View style={styles.history}>
        {hasEarlier ? (
          <MButton
            title={history.loading ? gt`Loading Earlier Messages…` : gt`Load Earlier Messages`}
            variant="tinted"
            size="small"
            disabled={history.loading}
            onPress={showEarlier}
          />
        ) : null}
        {history.error !== null ? (
          <MText variant="footnote" color="secondaryLabel" align="center">
            {threadErrorText(history.error, m)}
          </MText>
        ) : null}
      </View>
    ) : null;

  // The header, the rows, the footer cards, the status row, the room cards left, the room a sent
  // message rests over (while new messages scroll to top) and the composer's room come first.
  const endIndex = shown.length + (sendToTop ? 6 : 5);
  // A pinned turn holds its message still, wherever the reader is.
  const anchorIndex =
    pin.phase !== PIN_NONE && pinIndex >= 0 ? pinIndex + 1 : pinned ? endIndex : 1;
  const relayoutTailStyle = useAnimatedStyle(() => ({ height: end.relayoutTail.get() }));
  return (
    <ChatThreadContext value={thread}>
      <ChatTranscriptContext value={value}>
        <ChatColumnContext value={column}>
          <ChatEndContext value={end}>
            <ChatTailsContext value={{ register: registerTail }}>
              <ChatScrollRefContext value={scrollRef}>
                <View style={styles.flex} onLayout={handleLayout}>
                  <Animated.View
                    style={[
                      styles.flex,
                      styles.clip,
                      readingWidth === null ? reach.frame : { minWidth: readingWidth },
                      sendToTop ? fadeStyle : null,
                    ]}
                  >
                    <KeyboardChatScrollView
                      ref={listRef}
                      ScrollViewComponent={CHAT_SCROLL_VIEW}
                      style={[styles.list, { height: listHeight }]}
                      applyWorkaroundForContentInsetHitTestBug
                      contentInsetAdjustmentBehavior="never"
                      scrollIndicatorInsets={{
                        top: above + topClearance,
                        bottom: 0,
                        right: paned && pageSlide ? pageSlide.shellWidth - pageSlide.width : 0,
                      }}
                      offset={props.keyboardOffset}
                      // A pinned turn's message stays put as the keyboard comes and goes; its room
                      // takes up the change.
                      keyboardLiftBehavior={pin.phase !== PIN_NONE ? "never" : "whenAtEnd"}
                      // Lifting nothing, the keyboard moves no row and sends no scroll event, so
                      // the inset a resting pin reads its end from comes from here too.
                      onContentInsetChange={(inset) => end.insetBottom.set(inset.bottom)}
                      onLayout={handleListLayout}
                      keyboardDismissMode="interactive"
                      keyboardShouldPersistTaps="always"
                      // Pinned, the end marker holds still; scrolled up, the first row in view does
                      // (never the header, so earlier messages join above what the reader sees).
                      maintainVisibleContentPosition={{ minIndexForVisible: anchorIndex }}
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
                        onScreen ? null : styles.opening,
                      ]}
                      onScroll={onScroll}
                      scrollEventThrottle={8}
                    >
                      <View ref={headRef} collapsable={false}>
                        <ChatRowPage paned={paned} inset={margin}>
                          <ChatSlideRow>{historyHeader}</ChatSlideRow>
                        </ChatRowPage>
                      </View>
                      {shown.map(({ row, leaving }) => (
                        <ChatShell
                          key={row.key}
                          appear={arrival.arrived.has(row.key)}
                          // Cards, and steps of a group the reader hasn't folded, leave their room
                          // for the turn's next rows as they shut or shrink; steps folding for a
                          // reply leave it even when the reply ends the turn.
                          leavesRoom={
                            (working || leaving) &&
                            (row.kind === "card" ||
                              (row.kind === "work" && !folds.has(row.groupKey)))
                          }
                          open={!leaving}
                          onClosed={
                            leaving
                              ? () =>
                                  setShown((current) =>
                                    current.filter((item) => !(item.leaving && item.row === row)),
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
                              // Never detached here: React detaches every ref before attaching again
                              // each commit, and the pin's frames would read nothing between.
                              if (row.key === pinKey) pinRowRef(view);
                              if (row.key === turnKey) turnRowRef(view);
                            }}
                          >
                            <ChatRowView row={row} />
                          </ChatRowPage>
                        </ChatShell>
                      ))}
                      <ChatShell leavesRoom={working}>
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
                                  {source === null ? (
                                    <AiStatusRow thread={thread} />
                                  ) : (
                                    source.status
                                  )}
                                </BotGroupTailContext>
                              </ChatLiveWorkContext>
                            </ChatColumnBox>
                          </View>
                        </ChatSlideRow>
                      </ChatRowPage>
                      <ChatRoom end={end} />
                      {sendToTop ? (
                        <Animated.View ref={reserveRef} collapsable={false} style={reserveStyle} />
                      ) : null}
                      <ComposerRoom height={contentInsetEndAdjustment} motion={composerRoom} />
                      <View ref={markerRef} collapsable={false} style={styles.endMarker} />
                      {/* Drawn from the first frame: the dock's first measure can shrink the room. */}
                      <ChatShellTail motion={composerRoom} />
                      {tails.map((tail) => (
                        <ChatShellTail key={tail.id} motion={tail.motion} />
                      ))}
                      <Animated.View collapsable={false} style={relayoutTailStyle} />
                    </KeyboardChatScrollView>
                  </Animated.View>
                  {sendToTop ? (
                    <Animated.View pointerEvents="none" style={[styles.commit, tickStyle]} />
                  ) : null}
                  {rows.length === 0 || holdsRows ? (
                    // Over the list, not inside it: an end-aligned list would sink it under the composer.
                    <View
                      pointerEvents="none"
                      style={[
                        styles.empty,
                        {
                          top: topClearance,
                          bottom: COMPOSER_COLLAPSED_CHROME + props.keyboardOffset,
                        },
                      ]}
                    >
                      {loading || holdsRows ? (
                        <OpeningSpinner />
                      ) : failedCreation !== null ? (
                        <MEmptyState
                          symbol="exclamationmark.triangle"
                          title={gt`Could not start task`}
                          description={failedCreation.reason}
                        />
                      ) : zen && status !== "deleted" ? null : (
                        <MEmptyState
                          symbol={status === "deleted" ? "trash" : "bubble.left.and.bubble.right"}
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
                    <RailChatTitle
                      sendPin={sendPin}
                      onHeight={setRailHeight}
                      thread={thread}
                      dragging={end.dragging}
                      momentum={momentum}
                    />
                  ) : null}
                  <ChatSelectTextSheet selection={selecting} onClose={() => setSelecting(null)} />
                </View>
              </ChatScrollRefContext>
            </ChatTailsContext>
          </ChatEndContext>
        </ChatColumnContext>
      </ChatTranscriptContext>
    </ChatThreadContext>
  );
}

/** Taller than any page: the list's height, whatever the window does. */
const LIST_HEIGHT = 1400;

/** A quick load shows no spinner; a slower one fades it in. */
function OpeningSpinner() {
  const opacity = useSharedValue(0);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the spinner's delayed fade runs on the UI thread
  useEffect(() => {
    opacity.set(
      withDelay(MATTER_SPINNER_DELAY_MS, withTiming(1, MATTER_REDUCED_TIMING), ReduceMotion.Never),
    );
  }, [opacity]);
  const style = useAnimatedStyle(() => ({ opacity: opacity.get() }));
  return (
    <Animated.View style={style}>
      <ActivityIndicator />
    </Animated.View>
  );
}

/**
 * Room for the composer at the end, as tall as the composer over the list. It changes at once
 * with the composer; a shrink holds the end still as a row's does.
 */
function ComposerRoom(props: {
  readonly height: SharedValue<number>;
  readonly motion: ChatShellMotion;
}) {
  const { motion } = props;
  const end = use(ChatEndContext);
  useAnimatedReaction(
    () => props.height.get(),
    (next) => {
      if (end === null) motion.height.set(next);
      else snapShell(motion, end, next);
    },
  );
  const style = useAnimatedStyle(() => ({ height: Math.max(0, motion.height.get()) }));
  return <Animated.View collapsable={false} style={style} />;
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  clip: { overflow: "hidden" },
  list: { position: "absolute", left: 0, right: 0, bottom: 0 },
  history: { alignItems: "center", gap: 6, paddingTop: 12, paddingBottom: 4 },
  empty: { position: "absolute", left: 0, right: 0, justifyContent: "center" },
  content: { flexGrow: 1, justifyContent: "flex-end" },
  // A scrolling box measures its children uncapped; any other caps each row at the page's height,
  // which cuts off a long message until the page grows.
  opening: { maxHeight: "100%", overflow: "scroll" },
  endMarker: { height: 0 },
  // Moves with each frame of a sent message's rise, so Fabric commits and flushes its scroll then.
  commit: { position: "absolute", width: 0, height: 0 },
});
