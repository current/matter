import type { KeyboardChatScrollViewProps } from "react-native-keyboard-controller";
import { NativeScrollViewMarker } from "../../../../native/NativeScrollViewMarker";
import {
  chatAnswerRest,
  chatScroll,
  initialChatScroll,
  type ChatScrollState,
  type ChatScrollEvent,
} from "@t3tools/client-runtime/matter/chat-scroll";
import {
  createContext,
  use,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentPropsWithRef,
  type ReactNode,
} from "react";
import { View, type NativeScrollEvent } from "react-native";
import Animated, {
  measure,
  withDelay,
  withTiming,
  ReduceMotion,
  runOnJS,
  runOnUI,
  scrollTo,
  useAnimatedReaction,
  useAnimatedRef,
  useAnimatedScrollHandler,
  useAnimatedStyle,
  useSharedValue,
  type AnimatedRef,
  type SharedValue,
} from "react-native-reanimated";
import { endAnchorMove, NO_END_ANCHOR_MOVE } from "./chatEndAnchor";
import type { ChatEndState } from "./ChatMotionHeight";
import { useMatterMotion } from "./chatMotion";
import { scrollArrival, unreadRow, type ScrollRows } from "./chatScrollRows";
import { useSendToTopSetting } from "./sendToTopStore";

/** How long a sent message takes to rise from the composer to its place, as in Messages. */
export const SENT_RISE_MS = 290;

// The title carries its own material. A second UIKit edge would blur the lines below it.
const CHAT_SCROLL_EDGES = {
  top: "hidden",
  bottom: "soft",
  left: "hidden",
  right: "hidden",
} as const;

export const ChatScrollRefContext = createContext<AnimatedRef<Animated.ScrollView> | null>(null);

/** Which child UIKit holds still in the commit that moves it: the end, or the first row in view. */
export type NativeAnchorPlace = "end" | "first" | null;
export const NativeAnchorContext = createContext<{
  readonly place: SharedValue<NativeAnchorPlace>;
  /** Whether the list holds its end by now: `place` reaches it through React. */
  readonly holdsEnd: SharedValue<boolean>;
  /** The index of `EndAnchor` among the list's children. */
  readonly end: number;
  /**
   * The index of the row the controller holds, beside the flat Duo's sidebar: the list reaches far
   * above the page, and a rewrap changes the rows between its first one and the first in view.
   */
  readonly rowAt: ((key: string) => number) | null;
  /** That row's key. */
  readonly row: SharedValue<string | null>;
  /** The newest message, unless it steered the running turn: the lift carries it up from the composer. */
  readonly sent: string | null;
} | null>(null);

/** How many frames UIKit may take to mount rewrapped rows. */
const REWRAP_FRAMES = 15;
/** This far before an answer reaches the offset it stops at, the end lets go. */
const ANSWER_NEAR = 80;

/**
 * The child UIKit holds while the chat rests at its end. A message about to rise joins behind the
 * composer, so the commit that brings one replaces this view: React Native then moves nothing.
 * Dropping the prop for that commit would leave it the old view's place to correct from later.
 */
export function EndAnchor() {
  const sent = use(NativeAnchorContext)?.sent ?? null;
  const [risen, setRisen] = useState(sent);
  if (sent !== null && sent !== risen) setRisen(sent);
  return <View key={risen} collapsable={false} style={{ height: 0 }} />;
}

/**
 * The scroll controller hears of a commit a frame after it shows, so a chat resting at its end
 * would hop by whatever the rows above it lost in that frame.
 */
function useNativeAnchor() {
  const anchor = use(NativeAnchorContext);
  const place = anchor?.place;
  const sent = anchor?.sent ?? null;
  const [held, setHeld] = useState<{ place: NativeAnchorPlace; sent: string | null }>({
    place: "first",
    sent,
  });
  const placed = useSharedValue(sent);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the UI thread's controller places the anchor again once it has seen the new message
  useLayoutEffect(() => {
    if (!place || sent === null) return;
    runOnUI(() => {
      "worklet";
      if (placed.get() === sent) return;
      placed.set(sent);
      place.set(null);
    })();
  }, [place, placed, sent]);
  useAnimatedReaction(
    () => place?.get() ?? null,
    (next, before) => {
      if (next !== null && next !== before) runOnJS(setHeld)({ place: next, sent: placed.get() });
    },
  );
  const atEnd = held.place === "end" && (sent === null || held.sent === sent);
  const [rowKey, setRowKey] = useState<string | null>(null);
  const row = anchor?.row;
  const rowAt = anchor?.rowAt ?? null;
  const followsRow = rowAt !== null;
  useAnimatedReaction(
    () => (followsRow ? (row?.get() ?? null) : null),
    (next, before) => {
      if (next !== before) runOnJS(setRowKey)(next);
    },
    [followsRow, row],
  );
  const holdsEnd = anchor?.holdsEnd;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tells the UI thread's controller what the list was handed
  useLayoutEffect(() => {
    holdsEnd?.set(atEnd);
  }, [holdsEnd, atEnd]);
  const first = rowAt !== null && rowKey !== null ? Math.max(1, rowAt(rowKey)) : 1;
  return anchor ? { minIndexForVisible: atEnd ? anchor.end : first } : undefined;
}

// UIKit takes a tap on the chat's title for one on the status bar, and the top of the loaded history
// is nowhere a reader wants to go: it would only lose their place.
function ChatScrollView({ ref, ...props }: ComponentPropsWithRef<typeof Animated.ScrollView>) {
  const own = use(ChatScrollRefContext);
  const anchor = useNativeAnchor();
  const attach = (node: Animated.ScrollView | null) => {
    if (typeof ref === "function") ref(node);
    else if (ref) ref.current = node;
    own?.(node);
  };
  return (
    <NativeScrollViewMarker style={{ flex: 1 }} scrollEdgeEffects={CHAT_SCROLL_EDGES}>
      <Animated.ScrollView
        ref={attach}
        scrollsToTop={false}
        maintainVisibleContentPosition={anchor}
        {...props}
      />
    </NativeScrollViewMarker>
  );
}

// The prop is typed as a forwardRef component; a React 19 function component takes its ref as a prop.
export const CHAT_SCROLL_VIEW = ChatScrollView as NonNullable<
  KeyboardChatScrollViewProps["ScrollViewComponent"]
>;

/** How long an opening list waits for its first offset before it shows anyway. */
const LANDING_FRAMES = 10;
/** How long after its page an opening list may land and still read as part of it. */
const SEEN_EMPTY_MS = 150;
/** Words that miss that show at once, faint, and take this long to reach full ink. */
const LATE_INK = 0.4;
const LATE_INK_MS = 120;

type Anchor = { key: string; top: number };
type Memory = { state: ChatScrollState; rows: ScrollRows; anchor: Anchor | null };
const history = new Map<string, Memory>();
export function savedAnchor(key: string) {
  return history.get(key)?.anchor?.key;
}
type Registry = SharedValue<Record<string, AnimatedRef<View>>>;
export const ScrollRowsContext = createContext<Registry | null>(null);

export function MeasuredRow({ id, children }: { id: string; children: ReactNode }) {
  const registry = use(ScrollRowsContext);
  const ref = useAnimatedRef<View>();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- register native views for synchronous UI-thread measurement
  useLayoutEffect(() => {
    if (!registry) return;
    runOnUI(() => {
      "worklet";
      registry.value[id] = ref;
    })();
    return () =>
      runOnUI(() => {
        "worklet";
        delete registry.value[id];
      })();
  }, [registry, id, ref]);
  return (
    <View collapsable={false} ref={ref}>
      {children}
    </View>
  );
}

export function useChatScroll(options: {
  key: string;
  rows: ScrollRows;
  ready: boolean;
  active: boolean;
  working: boolean;
  selected: boolean;
  card: string | null;
  needsInput: boolean;
  padding: number;
  trailing: number;
  end: ChatEndState;
  composer: SharedValue<number>;
  contentTop: SharedValue<number>;
  scrollRef: AnimatedRef<Animated.ScrollView>;
  momentum: SharedValue<boolean>;
  /** The native list holds a row or its end, so an offset read under a finger has moved with it. */
  anchored: boolean;
  /** The flat Duo's sidebar rewraps the rows while they show. */
  rewraps?: boolean;
  onPill: (pill: ChatScrollState["pill"]) => void;
  onDrag?: () => void;
  onHistory?: (event: NativeScrollEvent, begin: boolean) => void;
}) {
  const {
    key,
    rows,
    ready,
    active,
    working,
    selected,
    card,
    needsInput,
    padding,
    trailing,
    end,
    composer,
    contentTop,
    scrollRef,
    momentum,
    anchored,
    rewraps = false,
    onPill,
    onHistory,
    onDrag,
  } = options;
  const { reduced } = useMatterMotion();
  const { value: enabled, loaded } = useSendToTopSetting();
  const [saved] = useState(() => history.get(key));
  const state = useSharedValue(saved?.state ?? initialChatScroll());
  const anchor = useSharedValue<Anchor | null>(saved?.anchor ?? null);
  const registry = useSharedValue<Record<string, AnimatedRef<View>>>({});
  const head = useAnimatedRef<View>();
  const marker = useAnimatedRef<View>();
  const spacer = useAnimatedRef<View>();
  const pending = useSharedValue<ChatScrollEvent>("layout");
  const anchorMove = useSharedValue(NO_END_ANCHOR_MOVE);
  const nativeAnchor = useSharedValue<NativeAnchorPlace>("first");
  const holdsEnd = useSharedValue(false);
  const doubted = useSharedValue(false);
  const heldRow = useSharedValue<string | null>(null);
  const rewrapWait = useSharedValue(0);
  const unread = useSharedValue<string | null>(null);
  const tick = useSharedValue(0);
  const resume = useSharedValue(0);
  const ignoreMomentum = useSharedValue(false);
  const scheduled = useSharedValue(false);
  const mounted = useSharedValue(true);
  const previous = useRef<ScrollRows | null>(saved?.rows ?? null);
  const restoring = useRef(!!saved);
  const positioned = useSharedValue(false);
  const landing = useSharedValue(0);
  const committedAt = useSharedValue(0);
  const shown = useSharedValue(0);
  const visibility = useAnimatedStyle(() => ({ opacity: shown.get() }));
  const roomStyle = useAnimatedStyle(() => ({ height: state.get().room }));
  const { user, answer, kind, queued, steered } = rows;
  const wake = () => {
    "worklet";
    if (scheduled.get() || !mounted.get()) return;
    scheduled.set(true);
    requestAnimationFrame(() => {
      scheduled.set(false);
      if (mounted.get()) tick.set(tick.get() + 1);
    });
  };
  function update(input?: "input" | "scroll", offset?: number) {
    "worklet";
    if (
      (!ready && !input) ||
      !loaded ||
      (!active && state.get().viewport > 0 && pending.get() !== "finish")
    )
      return;
    const list = measure(scrollRef);
    const start = measure(head);
    const last = measure(marker);
    const room = measure(spacer);
    if (!list || !start || !last || !room) return;
    const viewport = list.height - contentTop.get() - composer.get() - end.insetBottom.get();
    if (viewport <= 0) return;
    const top = offset ?? list.pageY + contentTop.get() - start.pageY;
    const before = state.get();
    const event = input ?? pending.get();
    if (event === "latest") {
      end.dragging.set(false);
      momentum.set(false);
      ignoreMomentum.set(true);
    }
    const box = (id: string | null) => {
      const ref = id && registry.value[id];
      const node = ref ? measure(ref) : null;
      return node ? { top: node.pageY - start.pageY, height: node.height } : undefined;
    };
    const id =
      event === "unread"
        ? unread.get()
        : event === "layout" && before.mode === "LIFTING"
          ? before.messageId
          : user;
    const row = box(id);
    if (id && !row && ["send", "open", "retry", "dequeue"].includes(event)) return;
    const message =
      row && id
        ? {
            id,
            top: row.top + (id === user ? padding : 0),
            // An unread answer opens at its first line, however tall it is.
            height: id === user ? Math.max(0, row.height - padding - trailing) : 0,
          }
        : undefined;
    const held = anchor.get();
    const old = held && box(held.key);
    const moved = old && held && !input ? old.top - held.top : 0;
    // A commit can measure rows at heights UIKit never shows, right again a frame later. A jump no
    // spring explains, and UIKit's own anchor hasn't answered, is measured twice before it counts.
    const doubtful =
      anchored &&
      before.mode !== "FOLLOW" &&
      Math.abs(moved) >= 1 &&
      end.shrinking.get() === 0 &&
      Math.abs(end.scrollY.get() - before.top - moved) >= 1;
    if (doubtful && !doubted.get()) {
      doubted.set(true);
      wake();
      return;
    }
    doubted.set(false);
    // Rows that rewrap beside the Duo's sidebar move the offset as UIKit mounts them, some frames
    // after they can be measured. A scroll sent before that would be moved with it.
    const rewrapping = rewraps && end.relayoutTail.get() > 0;
    const grew = holdsEnd.get() ? last.pageY - start.pageY - before.end : moved;
    if (
      rewrapping &&
      !input &&
      Math.abs(grew) >= 1 &&
      Math.abs(end.scrollY.get() - before.top) < 1 &&
      rewrapWait.get() < REWRAP_FRAMES
    ) {
      rewrapWait.set(rewrapWait.get() + 1);
      wake();
      return;
    }
    rewrapWait.set(0);
    const readingTarget = end.slide.readingTarget.get();
    if (readingTarget !== null) end.slide.readingTarget.set(null);
    const frame = {
      now: Date.now(),
      mountedRoom: room.height,
      queuedIds: queued,
      top,
      viewport,
      end: last.pageY - start.pageY,
      message,
      answerTop: box(answer)?.top,
      kind,
      steered,
      working,
      selected,
      enabled,
      reducedMotion: reduced || !active,
      liftMs: SENT_RISE_MS,
      needsInput,
      card: box(card),
      anchorDelta:
        readingTarget !== null
          ? readingTarget - before.top
          : old && held && !(input && anchored)
            ? old.top - held.top
            : 0,
    };
    if (!input || (pending.get() !== "dequeue" && pending.get() !== "remote"))
      pending.set("layout");
    const next = chatScroll(before, frame, event);
    state.set(next);
    if (
      next.mode === "FOLLOW" &&
      next.quietUntil > frame.now &&
      next.quietUntil !== before.quietUntil
    )
      resume.set(
        withDelay(
          next.quietUntil - frame.now + 1,
          withTiming(next.quietUntil, { duration: 0, reduceMotion: ReduceMotion.Never }),
          ReduceMotion.Never,
        ),
      );
    end.fromEnd.set(frame.end - next.top - viewport);
    end.pinned.set(next.mode === "FOLLOW");
    end.lifting.set(next.mode === "LIFTING");
    // Only while the end itself decides the offset: a chat shorter than its page rests at its top.
    // The change goes through React, so it lets go before rows that shut could leave the chat that
    // short, a card waiting for its answer included, and before a growing answer reaches the offset
    // it stops at, which it would ride past.
    const bottom = frame.end - viewport;
    let move = endAnchorMove(anchorMove.get(), {
      held: holdsEnd.get(),
      offset: end.scrollY.get(),
      grew: frame.end - before.end,
    });
    const answerNears = !next.explicitFollow && chatAnswerRest(frame) - bottom < ANSWER_NEAR;
    nativeAnchor.set(
      anchored &&
        next.mode === "FOLLOW" &&
        next.top === bottom &&
        !answerNears &&
        !frame.card &&
        !before.cardVisible &&
        bottom > end.shrinking.get()
        ? "end"
        : "first",
    );
    if (next.pill !== before.pill || event === "restore" || event === "unread")
      runOnJS(onPill)(next.pill);
    if (!held || !old || old.top + old.height <= next.top || old.top > next.top) {
      let first: Anchor | null = null;
      for (const key of Object.keys(registry.value)) {
        const item = box(key);
        if (item && item.top + item.height > next.top && (!first || item.top < first.top))
          first = { key, top: item.top };
      }
      anchor.set(first);
    } else if (old.top !== held.top) anchor.set({ key: held.key, top: old.top });
    heldRow.set(anchor.get()?.key ?? null);
    // Rows that rewrap have room below the end already, and a move back up needs none.
    const waiting = next.room > room.height + 0.5 && end.relayoutTail.get() === 0 && next.top > top;
    const correcting =
      (offset === undefined || input === "scroll") && Math.abs(frame.anchorDelta) > 0.5;
    if (
      !waiting &&
      (event === "latest" ||
        (Math.abs(next.top - top) > 0.5 &&
          (correcting || (!input && !end.dragging.get() && !momentum.get()))))
    ) {
      move = { ...move, from: end.scrollY.get(), offset: next.top - move.owed };
      scrollTo(scrollRef, 0, move.offset, false);
    }
    anchorMove.set(move);
    if (move.owed !== 0) wake();
    // The list shows once its first offset has landed: UIKit clamps one sent before the rows mount.
    // A short chat rests at its top, whatever room it waits for.
    if (!positioned.get() && (!waiting || next.top < 1)) {
      landing.set(landing.get() + 1);
      if (Math.abs(end.scrollY.get() - next.top) >= 1 && landing.get() <= LANDING_FRAMES) wake();
      else {
        positioned.set(true);
        const seenEmpty = Date.now() - committedAt.get() > SEEN_EMPTY_MS;
        shown.set(seenEmpty ? LATE_INK : 1);
        if (seenEmpty)
          shown.set(withTiming(1, { duration: LATE_INK_MS, reduceMotion: ReduceMotion.Never }));
      }
    }
    if ((next.mode === "LIFTING" && !waiting) || (waiting && next.room !== before.room)) wake();
  }
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- snapshot the mounted transcript for a later navigation back to this pane
  useLayoutEffect(() => {
    mounted.set(true);
    committedAt.set(Date.now());
    return () => {
      mounted.set(false);
      if (previous.current) {
        history.delete(key);
        history.set(key, { rows: previous.current, state: state.get(), anchor: anchor.get() });
        if (history.size > 100) history.delete(history.keys().next().value!);
      }
    };
  }, [key, mounted, state, anchor, committedAt]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- send committed row identities and native layout events to the UI thread
  useLayoutEffect(() => {
    if (!ready || !loaded) return;
    if (!active && previous.current) {
      runOnUI(() => {
        "worklet";
        if (state.get().mode === "LIFTING") {
          pending.set("finish");
          update();
        }
      })();
      return;
    }
    const event =
      restoring.current && state.get().mode !== "FOLLOW"
        ? "restore"
        : scrollArrival(previous.current, rows, restoring.current, key);
    const target =
      event === "unread" && previous.current ? unreadRow(previous.current, rows) : null;
    previous.current = rows;
    restoring.current = false;
    runOnUI(() => {
      "worklet";
      if (event !== "layout") pending.set(event);
      if (target) unread.set(target);
      if (!active && state.get().mode === "LIFTING") pending.set("finish");
      update();
    })();
  }, [rows, active, ready, loaded, pending, unread, state, update, key]);
  useAnimatedReaction(
    () => tick.get() + resume.get(),
    () => update(),
  );
  useAnimatedReaction(
    () => [
      end.layoutVersion.get(),
      composer.get(),
      end.insetBottom.get(),
      contentTop.get(),
      end.latest.get(),
      end.release.get(),
    ],
    (next, prev) => {
      if (prev && next[4] !== prev[4]) {
        pending.set("latest");
        update();
        return;
      }
      if (prev && next[0] !== prev[0]) update();
      if (prev && next[5] !== prev[5]) update("input");
      wake();
    },
  );
  const onScroll = useAnimatedScrollHandler({
    onBeginDrag(event) {
      ignoreMomentum.set(false);
      end.dragging.set(true);
      if (onDrag) runOnJS(onDrag)();
      momentum.set(false);
      update("input", event.contentOffset.y);
      onHistory?.(event, true);
    },
    onScroll(event) {
      const y = event.contentOffset.y;
      const moved = y !== end.scrollY.get();
      end.scrollY.set(y);
      if (moved && (end.dragging.get() || momentum.get())) {
        update("scroll", y);
        onHistory?.(event, false);
      }
    },
    onEndDrag() {
      end.dragging.set(false);
    },
    onMomentumBegin() {
      if (!ignoreMomentum.get()) momentum.set(true);
    },
    onMomentumEnd() {
      momentum.set(false);
      wake();
    },
  });
  const jump = (target: number) =>
    runOnUI(() => {
      "worklet";
      const current = state.get();
      const y = Math.min(Math.max(0, target), Math.max(0, current.end - current.viewport));
      ignoreMomentum.set(true);
      momentum.set(false);
      update("input", y);
      scrollTo(scrollRef, 0, y, false);
    })();
  return {
    jump,
    nativeAnchor,
    heldRow,
    holdsEnd,
    visibility,
    registry,
    head,
    marker,
    spacer,
    roomStyle,
    onScroll,
    onLayout: () => runOnUI(wake)(),
  };
}
