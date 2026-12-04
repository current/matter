import { useAtomValue } from "@effect/atom-react";
import { threadRuntimeIsActive } from "@t3tools/client-runtime/state/models";
import { threadErrorText } from "@t3tools/client-runtime/state/threads";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import { useGT, useMessages } from "gt-react-native";
import {
  use,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useState,
  useSyncExternalStore,
  type ComponentPropsWithRef,
  type ComponentRef,
  type RefObject,
} from "react";
import {
  ActivityIndicator,
  Dimensions,
  StyleSheet,
  View,
  type LayoutChangeEvent,
} from "react-native";
import {
  KeyboardChatScrollView,
  type KeyboardChatScrollViewProps,
  type KeyboardChatScrollViewRef,
} from "react-native-keyboard-controller";
import Animated, {
  runOnJS,
  runOnUI,
  useAnimatedReaction,
  useAnimatedScrollHandler,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";

import type { FilePreviewSource } from "../../../../components/ui/FilePreviewModal.types";
import { useBarInset } from "../../../../components/ui/useBarInset";
import { scopedThreadKey } from "../../../../lib/scopedEntities";
import { NativeScrollViewMarker } from "../../../../native/NativeScrollViewMarker";
import { useQuietThreadShell } from "../../../../state/entities";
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
import { MATTER_CHAT_CARDS, MatterChatFooterCards } from "./cards";
import { AiStatusRow } from "./cards/AiStatusRow";
import { ChatRowView } from "./ChatMessageRows";
import {
  afterCommitMount,
  ChatEndContext,
  ChatRoom,
  ChatShell,
  ChatShellTail,
  ChatTailsContext,
  makeShellMotion,
  releaseRoom,
  snapShell,
  type ChatEndState,
  type ChatShellMotion,
} from "./ChatMotionHeight";
import { useChatLinkHandlers, useChatMarkdownStyle } from "./chatMarkdown";
import { MATTER_REDUCED_FADE_MS, MATTER_SPINNER_DELAY_MS } from "./chatMotion";
import { ChatThreadContext } from "./ChatThreadContext";
import { ChatSelectTextSheet } from "./ChatSelectTextSheet";
import {
  ChatTranscriptContext,
  type ChatTextSelection,
  type ChatTranscriptValue,
} from "./ChatTranscriptContext";
import {
  arrivedRowKeys,
  buildChatRows,
  reuseChatRows,
  type ChatPendingMessage,
  type ChatRow,
} from "./chatTranscriptRows";
import { MButton } from "../ui/MButton";
import { MEmptyState } from "../ui/MEmptyState";
import { MText } from "../ui/MText";
import { useLayoutMargin } from "../ui/tokens";

/** The widest a message column reads well; iPad centres it. */
const READABLE_WIDTH = 680;
/** Following the newest text holds while the reader is within this of the end (spec §3). */
const FOLLOW_END_PT = 24;
/** Rows a chat opens with; Load Earlier Messages shows this many more before asking the server. */
const WINDOW_ROWS = 40;
/** Long enough for an opening chat's rows to measure, so none of them springs into place. */
const OPENING_MS = 600;
const NO_OUTBOX: ReadonlyArray<never> = [];
const NO_KEYS: ReadonlySet<string> = new Set();
/** How far below the header a jump lands a reply's target. */
const JUMP_CLEARANCE = 12;

const NO_SEQUENCE_ATOM = Atom.make(0);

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
 * `next` as rows to draw, keeping each row that left since `previous` where it stood, marked
 * leaving, until its shell has shut. A row that comes back while leaving opens again.
 */
function withLeavingRows(
  previous: ReadonlyArray<ShownRow>,
  next: ReadonlyArray<ChatRow>,
): ReadonlyArray<ShownRow> {
  const keys = new Set(next.map((row) => row.key));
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
  const result: ShownRow[] = [...(after.get(null) ?? [])];
  for (const row of next) {
    result.push({ row, leaving: false });
    result.push(...(after.get(row.key) ?? []));
  }
  return result;
}

function sameShown(a: ReadonlyArray<ShownRow>, b: ReadonlyArray<ShownRow>): boolean {
  return (
    a.length === b.length &&
    a.every((shown, index) => shown.row === b[index]!.row && shown.leaving === b[index]!.leaving)
  );
}

// The composer floats over the list, which keeps UIKit from finding it for the bar's scroll edge.
// The transcript runs under the composer; the soft bottom edge blurs what passes beneath it. The
// top is soft too: the automatic edge draws a hard band with a hairline under the bar's glass.
const CHAT_SCROLL_EDGES = {
  top: "soft",
  bottom: "soft",
  left: "hidden",
  right: "hidden",
} as const;

function ChatScrollView(props: ComponentPropsWithRef<typeof Animated.ScrollView>) {
  return (
    <NativeScrollViewMarker style={styles.flex} scrollEdgeEffects={CHAT_SCROLL_EDGES}>
      <Animated.ScrollView {...props} />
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
  freeze,
  end,
  ...props
}: {
  readonly thread: ScopedThreadRef;
  readonly workspaceRoot: string | null;
  readonly canReply: boolean;
  readonly listRef: RefObject<KeyboardChatScrollViewRef | null>;
  /** The composer's height over the list's end, kept by the composer on the UI thread. */
  readonly contentInsetEndAdjustment: SharedValue<number>;
  /** The composer's height as the chat opens, before it has measured itself. */
  readonly openingComposerHeight: number;
  readonly keyboardOffset: number;
  readonly freeze: SharedValue<boolean>;
  readonly end: ChatEndState;
  /** A send is landing: the keyboard lift stays with the list while it does. */
  readonly sending: boolean;
  readonly onPreview: (source: FilePreviewSource) => void;
  /** Whether the reader is more than a screen from the newest message. */
  readonly onFarFromEndChange: (far: boolean) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { thread } = props;
  const threadKey = scopedThreadKey(thread.environmentId, thread.threadId);
  const margin = useLayoutMargin();
  const barInset = useBarInset();
  // The window's size until the transcript lays out: a phone's chat is as wide as its window.
  const [viewport, setViewport] = useState(() => {
    const window = Dimensions.get("window");
    return { width: Math.round(window.width), height: Math.round(window.height) };
  });
  const [folds, setFolds] = useState<ReadonlyMap<string, boolean>>(new Map());
  const [selecting, setSelecting] = useState<ChatTextSelection | null>(null);
  const [pinned, setPinned] = useState(true);
  const [opened, setOpened] = useState(false);
  const [onScreen, setOnScreen] = useState(false);
  const [tails, setTails] = useState<ReadonlyArray<{ id: number; motion: ChatShellMotion }>>([]);
  const [registerTail] = useState(() => (motion: ChatShellMotion) => {
    const id = nextTailId();
    setTails((current) => [...current, { id, motion }]);
    return () => setTails((current) => current.filter((tail) => tail.id !== id));
  });

  const entries = useAtomValue(environmentThreadDetails.timelineVisibleTurnItemsAtom(thread));
  const status = useAtomValue(environmentThreadDetails.statusAtom(thread));
  const history = useAtomValue(environmentThreadDetails.historyAtom(thread));
  const shell = useQuietThreadShell(thread);
  const working = threadRuntimeIsActive(shell?.runtime ?? null);
  const outbox = useThreadOutboxMessages()[threadKey] ?? NO_OUTBOX;
  // A sent message leaves the outbox before the server's copy arrives; it stays on screen
  // meanwhile (as the classic feed keeps it), so its row never unmounts and re-enters.
  const allAcknowledged = useAtomValue(acknowledgedThreadMessagesAtom);
  const awaitsServer = allAcknowledged.some(
    (message) => scopedThreadKey(message.environmentId, message.threadId) === threadKey,
  );
  // The sequence moves with every event of a running turn; it matters only while one waits.
  const sequence = useAtomValue(
    awaitsServer ? environmentThreadDetails.sequenceAtom(thread) : NO_SEQUENCE_ATOM,
  );
  const acknowledged = selectPendingAcknowledgedMessages(allAcknowledged, {
    threadKey,
    queuedMessages: outbox,
    sequence,
    projectedMessages: undefined,
  });
  const pending: ReadonlyArray<ChatPendingMessage> = [
    ...acknowledged.map((message) => pendingMessage(message, true, working)),
    ...outbox.map((message) => pendingMessage(message, false, working)),
  ];
  const built = buildChatRows(entries, pending, { hasCard, folds, working });
  const [shownRows, setShownRows] = useState(built);
  const rows = reuseChatRows(shownRows, built);
  if (rows !== shownRows) setShownRows(rows);
  const [arrival, setArrival] = useState({ rows, arrived: NO_KEYS });
  if (arrival.rows !== rows) {
    setArrival({ rows, arrived: arrivedRowKeys(arrival.rows, rows, arrival.arrived) });
  }

  // The chat opens on its newest rows; earlier ones join as the reader asks for them.
  const [firstKey, setFirstKey] = useState<string | null | undefined>(undefined);
  if (firstKey === undefined && rows.length > 0) {
    setFirstKey(rows.length > WINDOW_ROWS ? rows[rows.length - WINDOW_ROWS]!.key : null);
  }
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
  // A reply's target above the window joins it first.
  if (jumpIndex >= 0 && jumpIndex < firstIndex) {
    setFirstKey(rows[Math.max(0, jumpIndex - 2)]!.key);
  }
  const windowed = firstIndex > 0 ? rows.slice(firstIndex) : rows;
  const [shown, setShown] = useState<ReadonlyArray<ShownRow>>([]);
  const nextShown = withLeavingRows(shown, windowed);
  if (!sameShown(shown, nextShown)) setShown(nextShown);

  const markdownStyle = useChatMarkdownStyle();
  const links = useChatLinkHandlers({
    thread,
    workspaceRoot: props.workspaceRoot,
    onPreview: props.onPreview,
  });
  const width = viewport.width;
  const columnWidth = Math.max(0, Math.min(width - margin * 2, READABLE_WIDTH));
  const value: ChatTranscriptValue = {
    environmentId: thread.environmentId,
    threadId: thread.threadId,
    margin,
    columnWidth,
    markdownStyle,
    links,
    canReply: props.canReply,
    workspaceRoot: props.workspaceRoot,
    onPreview: props.onPreview,
    onToggleGroup: (key, open) => setFolds((current) => new Map(current).set(key, open)),
    onSelectText: setSelecting,
  };

  const loadEarlier = useAtomCommand(threadEnvironment.loadEarlierHistory, {
    label: "load earlier thread history",
    reportFailure: false,
  });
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
        const visible = viewport.height - barInset - COMPOSER_COLLAPSED_CHROME;
        // A target taller than the screen lands by its top, clear of the header.
        const lead = height < visible * 0.6 ? visible * 0.25 : JUMP_CLEARANCE;
        runOnUI(() => {
          "worklet";
          end.pinned.set(false);
        })();
        listRef.current?.scrollTo({ y: Math.max(0, y - barInset - lead), animated: true });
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
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a timer: once an opened chat has measured, its heights spring instead of snapping
  useEffect(() => {
    const timer = setTimeout(() => {
      end.settled.set(true);
      setOpened(true);
    }, OPENING_MS);
    return () => clearTimeout(timer);
  }, [end]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the turn's end shuts the room its cards left, in the frame its status row shuts
  useLayoutEffect(() => {
    if (!working) afterCommitMount(() => runOnUI(releaseRoom)(end));
  }, [working, end]);

  useAnimatedReaction(
    () => end.pinned.get(),
    (next, previous) => {
      if (next !== previous) runOnJS(setPinned)(next);
    },
  );
  const far = useSharedValue(false);
  const momentum = useSharedValue(false);
  const { onFarFromEndChange } = props;
  const onScroll = useAnimatedScrollHandler({
    onBeginDrag: () => {
      end.dragging.set(true);
      // Holds sit below the end; a drag could pull them into view, so they all go now.
      end.epoch.set(end.epoch.get() + 1);
      end.holding.set(0);
    },
    onScroll: (event) => {
      end.scrollY.set(event.contentOffset.y);
      end.insetBottom.set(event.contentInset.bottom);
      const fromEnd =
        event.contentSize.height +
        event.contentInset.bottom -
        (event.contentOffset.y + event.layoutMeasurement.height);
      if (end.dragging.get() || momentum.get()) end.pinned.set(fromEnd <= FOLLOW_END_PT);
      const isFar = fromEnd > event.layoutMeasurement.height;
      if (isFar !== far.get()) {
        far.set(isFar);
        runOnJS(onFarFromEndChange)(isFar);
      }
    },
    onEndDrag: () => {
      end.dragging.set(false);
    },
    onMomentumBegin: () => {
      momentum.set(true);
    },
    onMomentumEnd: () => {
      momentum.set(false);
    },
  });

  const handleLayout = (event: LayoutChangeEvent) => {
    const next = {
      width: Math.round(event.nativeEvent.layout.width),
      height: Math.round(event.nativeEvent.layout.height),
    };
    setViewport((current) =>
      Math.abs(current.width - next.width) > 1 || Math.abs(current.height - next.height) > 1
        ? next
        : current,
    );
  };

  const loading = rows.length === 0 && (status === "empty" || status === "synchronizing");
  // Rows that load after the chat opens fade in, rather than cut in where the spinner was.
  const rowsOpacity = useSharedValue(loading ? 0 : 1);
  const hasRows = rows.length > 0;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- fades the loaded rows in once their views have mounted, on the UI thread
  useLayoutEffect(() => {
    if (hasRows && rowsOpacity.get() < 1) {
      afterCommitMount(() => rowsOpacity.set(withTiming(1, { duration: MATTER_REDUCED_FADE_MS })));
    }
  }, [hasRows, rowsOpacity]);
  const rowsStyle = useAnimatedStyle(() => ({ opacity: rowsOpacity.get() }));
  const hasEarlier = firstIndex > 0 || history.hasMoreHistory;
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

  // The header, the rows, the footer cards, the status row, the room cards left and the composer's
  // room come first.
  const endIndex = shown.length + 5;
  const column = { width: columnWidth, alignSelf: "center" as const };
  return (
    <ChatThreadContext value={thread}>
      <ChatTranscriptContext value={value}>
        <ChatEndContext value={end}>
          <ChatTailsContext value={registerTail}>
            <View style={styles.flex} onLayout={handleLayout}>
              <Animated.View style={[styles.flex, rowsStyle]}>
                <KeyboardChatScrollView
                  ref={listRef}
                  ScrollViewComponent={CHAT_SCROLL_VIEW}
                  style={styles.flex}
                  applyWorkaroundForContentInsetHitTestBug
                  contentInsetAdjustmentBehavior="never"
                  scrollIndicatorInsets={{ top: barInset, bottom: 0 }}
                  offset={props.keyboardOffset}
                  freeze={freeze}
                  keyboardLiftBehavior={props.sending ? "persistent" : "whenAtEnd"}
                  keyboardDismissMode="interactive"
                  keyboardShouldPersistTaps="always"
                  // Pinned, the end marker holds still; scrolled up, the first row in view does
                  // (never the header, so earlier messages join above what the reader sees).
                  maintainVisibleContentPosition={{ minIndexForVisible: pinned ? endIndex : 1 }}
                  contentContainerStyle={[
                    styles.content,
                    { paddingTop: barInset },
                    onScreen ? null : styles.opening,
                  ]}
                  onScroll={onScroll}
                  scrollEventThrottle={16}
                >
                  <View collapsable={false}>{historyHeader}</View>
                  {shown.map(({ row, leaving }) => (
                    <ChatShell
                      key={row.key}
                      appear={arrival.arrived.has(row.key)}
                      leavesRoom={working && row.kind === "card"}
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
                      <View
                        ref={(view) => {
                          if (view === null) rowViews.delete(row.key);
                          else rowViews.set(row.key, view);
                        }}
                      >
                        <ChatRowView row={row} />
                      </View>
                    </ChatShell>
                  ))}
                  <ChatShell leavesRoom={working}>
                    <MatterChatFooterCards
                      environmentId={thread.environmentId}
                      threadId={thread.threadId}
                    />
                  </ChatShell>
                  <View collapsable={false} style={{ paddingHorizontal: margin }}>
                    <View style={column}>
                      <AiStatusRow thread={thread} />
                    </View>
                  </View>
                  <ChatRoom end={end} />
                  <ComposerRoom
                    height={contentInsetEndAdjustment}
                    initialHeight={props.openingComposerHeight}
                  />
                  <View collapsable={false} style={styles.endMarker} />
                  {tails.map((tail) => (
                    <ChatShellTail key={tail.id} motion={tail.motion} />
                  ))}
                </KeyboardChatScrollView>
              </Animated.View>
              {rows.length === 0 ? (
                // Over the list, not inside it: an end-aligned list would sink it under the composer.
                <View
                  pointerEvents="none"
                  style={[
                    styles.empty,
                    { top: barInset, bottom: COMPOSER_COLLAPSED_CHROME + props.keyboardOffset },
                  ]}
                >
                  {loading ? (
                    <OpeningSpinner />
                  ) : (
                    <MEmptyState
                      symbol={status === "deleted" ? "trash" : "bubble.left.and.bubble.right"}
                      title={status === "deleted" ? gt`Chat Deleted` : gt`No Messages Yet`}
                      description={
                        status === "deleted"
                          ? gt`This chat was deleted on its machine.`
                          : gt`Send a message to start.`
                      }
                    />
                  )}
                </View>
              ) : null}
              <ChatSelectTextSheet selection={selecting} onClose={() => setSelecting(null)} />
            </View>
          </ChatTailsContext>
        </ChatEndContext>
      </ChatTranscriptContext>
    </ChatThreadContext>
  );
}

/** A quick load shows no spinner; a slower one fades it in. */
function OpeningSpinner() {
  const opacity = useSharedValue(0);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the spinner's delayed fade runs on the UI thread
  useEffect(() => {
    opacity.set(
      withDelay(MATTER_SPINNER_DELAY_MS, withTiming(1, { duration: MATTER_REDUCED_FADE_MS })),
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
  readonly initialHeight: number;
}) {
  const [motion] = useState(() => makeShellMotion(props.initialHeight));
  const end = use(ChatEndContext);
  const register = use(ChatTailsContext);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- lists this room's hold with the transcript, which draws it after the end marker
  useEffect(() => register?.(motion), [register, motion]);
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
  history: { alignItems: "center", gap: 6, paddingTop: 12, paddingBottom: 4 },
  empty: { position: "absolute", left: 0, right: 0, justifyContent: "center" },
  content: { flexGrow: 1, justifyContent: "flex-end" },
  // A scrolling box measures its children uncapped; any other caps each row at the page's height,
  // which cuts off a long message until the page grows.
  opening: { maxHeight: "100%", overflow: "scroll" },
  endMarker: { height: 0 },
});
