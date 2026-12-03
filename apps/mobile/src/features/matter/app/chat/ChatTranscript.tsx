import { useAtomValue } from "@effect/atom-react";
import type { LegendListRef } from "@legendapp/list/react-native";
import { KeyboardAwareLegendList } from "@legendapp/list/keyboard";
import { threadRuntimeIsActive } from "@t3tools/client-runtime/state/models";
import { threadErrorText } from "@t3tools/client-runtime/state/threads";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import { useGT, useMessages } from "gt-react-native";
import {
  useEffect,
  useEffectEvent,
  useState,
  useSyncExternalStore,
  type ComponentPropsWithRef,
  type RefObject,
} from "react";
import {
  ActivityIndicator,
  StyleSheet,
  View,
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from "react-native";
import Animated, { type SharedValue } from "react-native-reanimated";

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
import { ChatRowView } from "./ChatMessageRows";
import { useMatterMotion } from "./chatMotion";
import { useChatLinkHandlers, useChatMarkdownStyle } from "./chatMarkdown";
import { ChatThreadContext } from "./ChatThreadContext";
import { ChatSelectTextSheet } from "./ChatSelectTextSheet";
import {
  ChatTranscriptContext,
  type ChatTextSelection,
  type ChatTranscriptValue,
} from "./ChatTranscriptContext";
import {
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
const FOLLOW_ON = { dataChange: true, itemLayout: true, layout: true } as const;
/** New rows glide the history up (spec §3); growing text and Reduce Motion keep the end still. */
const FOLLOW_END = { animated: true, on: FOLLOW_ON } as const;
const FOLLOW_END_STILL = { animated: false, on: FOLLOW_ON } as const;
const NO_OUTBOX: ReadonlyArray<never> = [];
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

// The list's keyboard types leave ScrollViewComponent out, though it passes it through.
const CHAT_SCROLL_VIEW = { ScrollViewComponent: ChatScrollView };

/**
 * The chat's messages. Rows rebuild only when the thread's structure changes: streamed text
 * reaches just the streaming reply, so a token never re-renders the list.
 */
export function ChatTranscript({
  listRef,
  contentInsetEndAdjustment,
  freeze,
  ...props
}: {
  readonly thread: ScopedThreadRef;
  readonly workspaceRoot: string | null;
  readonly canReply: boolean;
  readonly listRef: RefObject<LegendListRef | null>;
  /** The composer's height over the list's end, kept by the composer on the UI thread. */
  readonly contentInsetEndAdjustment: SharedValue<number>;
  readonly keyboardOffset: number;
  readonly freeze: SharedValue<boolean>;
  /** A send is landing: the keyboard lift stays with the list while it does. */
  readonly sending: boolean;
  readonly onPreview: (source: FilePreviewSource) => void;
  /** Whether the reader is more than a screen from the newest message. */
  readonly onFarFromEndChange: (far: boolean) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { reduced } = useMatterMotion();
  const { thread } = props;
  const threadKey = scopedThreadKey(thread.environmentId, thread.threadId);
  const margin = useLayoutMargin();
  const barInset = useBarInset();
  const [viewport, setViewport] = useState({ width: 0, height: 0 });
  const [folds, setFolds] = useState<ReadonlyMap<string, boolean>>(new Map());
  const [far, setFar] = useState(false);
  const [following, setFollowing] = useState(false);
  const [selecting, setSelecting] = useState<ChatTextSelection | null>(null);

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
  // A new message or step glides the history up. A reply's text grows in place (spec §3), as does
  // any last row once it has measured: the list holds a follow asked for while an animated one
  // glides until that one settles, which stalled a growing reply by half a second.
  const [measuredTail, setMeasuredTail] = useState<string | null>(null);
  const tail = rows.at(-1);
  const tailKey = tail?.key ?? null;
  const growsInPlace = tail?.kind === "assistant" || (tailKey !== null && tailKey === measuredTail);
  const handleItemSizeChanged = ({ itemKey }: { readonly itemKey: string }) => {
    if (itemKey === tailKey) setMeasuredTail(itemKey);
  };

  const markdownStyle = useChatMarkdownStyle();
  const links = useChatLinkHandlers({
    thread,
    workspaceRoot: props.workspaceRoot,
    onPreview: props.onPreview,
  });
  const width = viewport.width;
  // The list learns the composer's height only from later inset changes; until then its end
  // stops short of the composer, so it gets the current height as it attaches (as ThreadFeed).
  const attachList = (list: LegendListRef | null) => {
    listRef.current = list;
    if (list === null) return;
    const bottom = contentInsetEndAdjustment.get();
    if (bottom > 0) list.reportContentInset({ bottom });
    const state = list.getState();
    setFollowing(state.isFollowingEnd);
    return state.listen("isFollowingEnd", setFollowing);
  };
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
  const landJump = useEffectEvent((index: number, loading: boolean, hasMore: boolean) => {
    if (jumpTo === null) return;
    if (index >= 0) {
      // A target taller than the screen lands by its top, clear of the header, not cut off above it.
      void listRef.current?.scrollToIndex({
        index,
        viewPosition: 0.25,
        viewPositionFallback: "start",
        viewOffset: JUMP_CLEARANCE,
        animated: true,
      });
      finishThreadMessageJump(threadKey);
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
    if (jumpTo !== null && width > 0) landJump(jumpIndex, history.loading, history.hasMoreHistory);
  }, [jumpTo, jumpIndex, history.loading, history.hasMoreHistory, width]);

  const handleScroll = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const { contentOffset, contentSize, layoutMeasurement, contentInset } = event.nativeEvent;
    const fromEnd =
      contentSize.height + contentInset.bottom - (contentOffset.y + layoutMeasurement.height);
    const nextFar = fromEnd > layoutMeasurement.height;
    if (nextFar !== far) {
      setFar(nextFar);
      props.onFarFromEndChange(nextFar);
    }
  };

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
  const historyHeader =
    history.hasMoreHistory || history.error !== null ? (
      <View style={styles.history}>
        {history.hasMoreHistory ? (
          <MButton
            title={history.loading ? gt`Loading Earlier Messages…` : gt`Load Earlier Messages`}
            variant="tinted"
            size="small"
            disabled={history.loading}
            onPress={() =>
              void loadEarlier({
                environmentId: thread.environmentId,
                input: { threadId: thread.threadId },
              })
            }
          />
        ) : null}
        {history.error !== null ? (
          <MText variant="footnote" color="secondaryLabel" align="center">
            {threadErrorText(history.error, m)}
          </MText>
        ) : null}
      </View>
    ) : null;

  return (
    <ChatThreadContext value={thread}>
      <ChatTranscriptContext value={value}>
        <View style={styles.flex} onLayout={handleLayout}>
          {width > 0 ? (
            // oxlint-disable-next-line t3code/require-registered-list-scroll -- ChatScrollView registers the native scroll view
            <KeyboardAwareLegendList
              ref={attachList}
              dataKey={threadKey}
              style={styles.flex}
              data={rows}
              keyExtractor={keyOf}
              getItemType={typeOf}
              renderItem={renderRow}
              // RN 0.81+ drops inset-area touches (facebook/react-native#54123).
              applyWorkaroundForContentInsetHitTestBug
              {...CHAT_SCROLL_VIEW}
              contentInsetAdjustmentBehavior="never"
              contentInset={{ top: barInset }}
              scrollIndicatorInsets={{ top: barInset, bottom: 0 }}
              automaticallyAdjustsScrollIndicatorInsets
              contentInsetEndAdjustment={contentInsetEndAdjustment}
              keyboardOffset={props.keyboardOffset}
              freeze={freeze}
              keyboardLiftBehavior={props.sending ? "persistent" : "whenAtEnd"}
              keyboardDismissMode="interactive"
              keyboardShouldPersistTaps="always"
              maintainScrollAtEnd={
                jumpTo !== null ? false : reduced || growsInPlace ? FOLLOW_END_STILL : FOLLOW_END
              }
              maintainScrollAtEndThreshold={
                viewport.height > 0 ? FOLLOW_END_PT / viewport.height : 0
              }
              // Anchoring re-reads estimated rows above when rows append, and nudges a list held at
              // its end down a few points; at the end, following alone keeps the newest row in view.
              maintainVisibleContentPosition={!following}
              alignItemsAtEnd
              initialScrollAtEnd
              estimatedListSize={viewport}
              estimatedItemSize={120}
              // Rows hold their own fold and entrance state, so a reused row must remount.
              recycleItems={false}
              drawDistance={600}
              onItemSizeChanged={handleItemSizeChanged}
              onScroll={handleScroll}
              // A throttled scroll can drop its last event; an animated scroll ends here.
              onMomentumScrollEnd={handleScroll}
              scrollEventThrottle={32}
              ListHeaderComponent={historyHeader}
              ListFooterComponent={
                <View style={styles.footer}>
                  <MatterChatFooterCards
                    environmentId={thread.environmentId}
                    threadId={thread.threadId}
                  />
                </View>
              }
            />
          ) : null}
          {rows.length === 0 && width > 0 ? (
            // Over the list, not inside it: an end-aligned list would sink it under the composer.
            <View
              pointerEvents="none"
              style={[
                styles.empty,
                { top: barInset, bottom: COMPOSER_COLLAPSED_CHROME + props.keyboardOffset },
              ]}
            >
              {loading ? (
                <ActivityIndicator />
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
      </ChatTranscriptContext>
    </ChatThreadContext>
  );
}

function keyOf(row: ChatRow): string {
  return row.key;
}

/** A waiting message and the sent one it becomes share a container, so it never remounts. */
function typeOf(row: ChatRow): string {
  if (row.kind === "pending") return "user";
  if (row.kind === "card" || row.kind === "work") return `${row.kind}:${row.entry.item.type}`;
  return row.kind;
}

function renderRow({ item }: { readonly item: ChatRow }) {
  return <ChatRowView row={item} />;
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  history: { alignItems: "center", gap: 6, paddingTop: 12, paddingBottom: 4 },
  footer: { paddingBottom: 12 },
  empty: { position: "absolute", left: 0, right: 0, justifyContent: "center" },
});
