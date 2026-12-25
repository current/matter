import type { KeyboardChatScrollViewProps } from "react-native-keyboard-controller";
import { NativeScrollViewMarker } from "../../../../native/NativeScrollViewMarker";
import {
  chatAnswerLimit,
  chatAnswerRest,
  chatScroll,
  chatScrollTuning,
  initialChatScroll,
  type ChatScrollState,
  type ChatScrollEvent,
} from "@t3tools/client-runtime/matter/chat-scroll";
import {
  createContext,
  use,
  useCallback,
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
import { afterCommitMount, type ChatEndState } from "./ChatMotionHeight";
import { startStall } from "../ui/startStall";
import { useMatterMotion } from "./chatMotion";
import { SENT_RISE_MS } from "./SentRise";
import { openingArrival, type ScrollRows } from "./chatScrollRows";
import { useSendToTopSetting } from "./sendToTopStore";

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
  /** The index of a row among the list's children. */
  readonly rowAt: (key: string) => number;
  /**
   * The row the controller holds. The list reaches far above the page, so UIKit's own first row in
   * view is up there, and what changes between the two would move the page for a frame.
   */
  readonly row: SharedValue<string | null>;
  /** The reply being read, held while the steps above it fold as its turn ends. */
  readonly reply: SharedValue<string | null>;
  /** The open steps: the reader's own toggle lets the reply move in the commit that brings it. */
  readonly folds: ReadonlyMap<string, boolean>;
  /** The newest message: the lift carries it up from the composer. */
  readonly sent: string | null;
} | null>(null);

/** How many frames UIKit may take to mount rewrapped rows. */
const REWRAP_FRAMES = 15;
/** This far before an answer reaches the offset it stops at, the end lets go. */
const ANSWER_NEAR = 80;
/** With this much of a reply out from under the steps that made way for it, it is being read. */
const REPLY_SHOWS = 20;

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
  useAnimatedReaction(
    () => row?.get() ?? null,
    (next, before) => {
      if (next !== before) runOnJS(setRowKey)(next);
    },
    [row],
  );
  const folds = anchor?.folds;
  const latestFolds = useRef(folds);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- read as the UI thread reports the reply to hold
  useLayoutEffect(() => {
    latestFolds.current = folds;
  }, [folds]);
  const [reply, setReply] = useState<{ key: string | null; folds: typeof folds }>();
  const holdReply = (key: string | null) => setReply({ key, folds: latestFolds.current });
  const landed = anchor?.reply;
  useAnimatedReaction(
    () => landed?.get() ?? null,
    (next, before) => {
      if (next !== before) runOnJS(holdReply)(next);
    },
    [landed],
  );
  const holdsEnd = anchor?.holdsEnd;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tells the UI thread's controller what the list was handed
  useLayoutEffect(() => {
    if (atEnd) {
      holdsEnd?.set(true);
      return;
    }
    // UIKit holds the end until it has mounted this commit.
    let live = true;
    afterCommitMount(() => {
      if (live) holdsEnd?.set(false);
    });
    return () => {
      live = false;
    };
  }, [holdsEnd, atEnd]);
  const heldKey = (reply?.folds === folds ? reply?.key : null) ?? rowKey;
  const first = anchor && heldKey != null ? Math.max(1, anchor.rowAt(heldKey)) : 1;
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
/** How long a scroll waits for the room it needs. An opening chat is blank meanwhile, so never for good. */
const ROOM_FRAMES = 30;
/** An end that grows by this much in one frame has a whole message in it: other rows grow in. */
const WHOLE_MESSAGE = 48;
/** How long after its page an opening list may land and still read as part of it. */
const SEEN_EMPTY_MS = 150;
/** Words that miss that show at once, faint, and take this long to reach full ink. */
const LATE_INK = 0.4;
const LATE_INK_MS = 120;

/** This close to the last line the reader is at the end, as `chatScroll` has it. */
const AT_END = chatScrollTuning.bottom;

/** How long a new width keeps the place read at the old one, for the fold that brings it to move the chat. */
const RESIZE_HOLD_MS = 600;

/** Updates closer together than this belong to one frame. */
const SAME_FRAME_MS = 8;

type Anchor = { key: string; top: number };
/**
 * The line at the top of the page in terms a new width keeps: a row, and how far down it. `width` is
 * the list's as it was read, `relayout` the rewraps begun by then.
 */
type Place = {
  key: string;
  share: number;
  lead: number;
  atEnd: boolean;
  width: number;
  relayout: number;
  /** The rows' own width, which a reply's lines wrap to. */
  column: number;
};
type Folds = ReadonlyMap<string, boolean>;
const NO_FOLDS: Folds = new Map();
type Memory = {
  state: ChatScrollState;
  rows: ScrollRows;
  anchor: Anchor | null;
  place: Place | null;
  folds: Folds;
  /** Moved here from the chat's other pane, so it opens on `place` whatever its width. */
  handed?: boolean;
};
const history = new Map<string, Memory>();
const showing = new Map<string, () => Memory | null>();
export const chatScrollKey = (pane: string, environmentId: string, threadId: string) =>
  `${pane}:${environmentId}:${threadId}`;

/**
 * Folding or unfolding the Duo mounts the chat again in its other pane (in Home's place, or pushed
 * over the shell). That copy opens where this one was read before the fold: at the end, or on the
 * same line, with the same steps open.
 */
export function handOverChatPlace(
  chat: { readonly environmentId: string; readonly threadId: string },
  from: "page" | "pushed",
  to: "page" | "pushed",
) {
  const source = chatScrollKey(from, chat.environmentId, chat.threadId);
  const target = chatScrollKey(to, chat.environmentId, chat.threadId);
  const memory = showing.get(source)?.() ?? history.get(source);
  // Where that pane was left some other time is not where the reader is now.
  history.delete(target);
  if (memory?.place) history.set(target, { ...memory, handed: true });
}

export function handedFolds(key: string): Folds | undefined {
  const memory = history.get(key);
  return memory?.handed ? memory.folds : undefined;
}
export function savedAnchor(key: string) {
  const memory = history.get(key);
  if (memory?.handed) return memory.place?.atEnd ? undefined : memory.place?.key;
  return memory?.anchor?.key;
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
  /** The chat's first sync has landed: until then every row was there before the chat opened. */
  synced?: boolean;
  active: boolean;
  working: boolean;
  selected: boolean;
  card: string | null;
  needsInput: boolean;
  /** That card has a field of its own, which the keyboard is up for. */
  fields?: boolean;
  padding: number;
  trailing: number;
  end: ChatEndState;
  composer: SharedValue<number>;
  contentTop: SharedValue<number>;
  scrollRef: AnimatedRef<Animated.ScrollView>;
  momentum: SharedValue<boolean>;
  /** The native list holds a row or its end, so an offset read under a finger has moved with it. */
  anchored: boolean;
  /** The page holds still as part of what stands over its end leaves, until its rows need the room. */
  holdsDock?: boolean;
  /** What follows the last message is rows of bots at work, as in a room. */
  typingRows?: boolean;
  /** Older rows are still to join above, so rows that don't fill the page stand at its foot. */
  earlier?: boolean;
  /** The flat Duo's sidebar rewraps the rows while they show. */
  rewraps?: boolean;
  /**
   * What a chat takes with it to its other pane: the open steps, the rows' width, and a line's share
   * of its row once it wraps to another. A room has one pane.
   */
  folds?: Folds;
  column?: number;
  reflow?: (key: string, share: number, from: number, to: number) => number;
  /** Whether a new width while the chat shows keeps the line at the top of the page. */
  holdsLine?: boolean;
  onPill: (pill: ChatScrollState["pill"]) => void;
  /**
   * On the UI thread, as a layout moves the chat: `by` a distance no row above explains, whether
   * the scroll is sent here or UIKit clamped the offset first, and `moved` in all. A scroll UIKit
   * takes in parts calls it for each.
   */
  onFollow?: (by: number, moved: number) => void;
  /** Whether a waiting card is taller than its page, so the notices over the composer give way. */
  onCramped?: (cramped: boolean) => void;
  onDrag?: () => void;
  /** On the UI thread, as the keyboard starts for `inset` and before the chat's new place is worked out. */
  onKeyboard?: (inset: number) => void;
  onHistory?: (event: NativeScrollEvent, begin: boolean) => void;
}) {
  const {
    key,
    rows,
    ready,
    synced = true,
    active,
    working,
    selected,
    card,
    needsInput,
    fields = false,
    padding,
    trailing,
    end,
    composer,
    contentTop,
    scrollRef,
    momentum,
    anchored,
    holdsDock = false,
    typingRows = false,
    earlier = false,
    rewraps = false,
    folds = NO_FOLDS,
    column = 0,
    reflow,
    holdsLine = false,
    onPill,
    onFollow,
    onCramped,
    onHistory,
    onDrag,
    onKeyboard,
  } = options;
  const { reduced } = useMatterMotion();
  const { value: enabled, loaded } = useSendToTopSetting();
  const [saved] = useState(() => {
    const memory = history.get(key);
    // At the end it opens as any chat does.
    return memory?.handed && memory.place?.atEnd ? undefined : memory;
  });
  const state = useSharedValue(saved?.state ?? initialChatScroll());
  const anchor = useSharedValue<Anchor | null>(saved?.anchor ?? null);
  const place = useSharedValue<Place | null>(
    saved?.handed && saved.place ? { ...saved.place, relayout: -1 } : null,
  );
  /** The line held while the rows take a new width, or a chat handed over opens: until they settle. */
  const openingLine = useSharedValue<Place | null>(saved?.handed ? saved.place : null);
  const openingFrames = useSharedValue(0);
  const resizedAt = useSharedValue(0);
  // Until the reader moves, a chat handed over keeps the place it came with, so folding back and
  // forth never adds one rounding to the next.
  const readerMoved = useSharedValue(!saved?.handed);
  const registry = useSharedValue<Record<string, AnimatedRef<View>>>({});
  const head = useAnimatedRef<View>();
  const marker = useAnimatedRef<View>();
  const spacer = useAnimatedRef<View>();
  const headroom = useAnimatedRef<View>();
  /** What the rows of a chat with older ones to come leave of its page, kept above them. */
  const above = useSharedValue(0);
  const keptCut = useSharedValue(false);
  const abovePage = useSharedValue({ width: 0, height: 0 });
  const aboveWait = useSharedValue(0);
  const aboveMoves = useSharedValue(false);
  const aboveTail = useSharedValue(0);
  /** How much of the page the rows leave empty, room kept above them included. */
  const pageLeft = useSharedValue(0);
  const readerActed = useSharedValue(false);
  const pending = useSharedValue<ChatScrollEvent>("layout");
  const anchorMove = useSharedValue(NO_END_ANCHOR_MOVE);
  /** How far a lift's clock runs behind, for the mount of its own commit that held its first frames. */
  const liftClock = useSharedValue({ at: 0, frames: 0, behind: 0 });
  const nativeAnchor = useSharedValue<NativeAnchorPlace>("first");
  const holdsEnd = useSharedValue(false);
  const doubted = useSharedValue(false);
  const heldRow = useSharedValue<string | null>(null);
  const heldReply = useSharedValue<string | null>(null);
  /** When a finished turn's steps have folded for good, and its reply is a row like any other. */
  const heldUntil = useSharedValue(0);
  const rewrapWait = useSharedValue(0);
  const roomWait = useSharedValue(0);
  const messageWait = useSharedValue(0);
  /** The page's height when a waiting card outgrew it; 0 while none does. */
  const cramped = useSharedValue(0);
  const unread = useSharedValue<string | null>(null);
  const tick = useSharedValue(0);
  const resume = useSharedValue(0);
  const ignoreMomentum = useSharedValue(false);
  const scheduled = useSharedValue(false);
  const mounted = useSharedValue(true);
  const opened = saved?.rows ?? null;
  const holds = saved !== undefined && saved.state.mode !== "FOLLOW";
  const previous = useRef<ScrollRows | null>(opened);
  // The chat opens until its first sync has landed or the reader acts: whatever rows that brings, it
  // comes to where it would have opened on all of them.
  const opening = useRef(true);
  const endOpening = useCallback(() => {
    opening.current = false;
  }, []);
  const reopens = useSharedValue(false);
  const wrapped = useRef(saved?.handed ? null : column);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the line to hold through a new width, on the UI thread, wrapped to its column before the rows are measured
  useLayoutEffect(() => {
    if (!reflow || wrapped.current === column) return;
    const opens = wrapped.current === null;
    wrapped.current = column;
    // Read before the width changed: nothing notes a new one until the rows have settled in it.
    const from = opens ? saved?.place : place.get();
    if (!from || (!opens && (from.atEnd || !holdsLine))) return;
    const share = reflow(from.key, from.share, from.column, column);
    runOnUI(() => {
      "worklet";
      if (opens && !openingLine.get()) return;
      openingFrames.set(0);
      openingLine.set({ ...from, share });
    })();
  }, [saved, column, reflow, holdsLine, place, openingLine, openingFrames]);
  const latestFolds = useRef(folds);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the open steps go with the chat's place when it moves to its other pane
  useLayoutEffect(() => {
    latestFolds.current = folds;
  }, [folds]);
  const positioned = useSharedValue(false);
  const landing = useSharedValue(0);
  const committedAt = useSharedValue(0);
  const shown = useSharedValue(0);
  const dockRoom = useSharedValue<number | null>(null);
  const visibility = useAnimatedStyle(() => ({ opacity: shown.get() }));
  const roomStyle = useAnimatedStyle(() => ({ height: state.get().room }));
  const headroomStyle = useAnimatedStyle(() => ({ height: above.get() }));
  // As tall as the dock the room was worked out for, so UIKit never finds the content short between
  // the two and pulls the page down.
  const dockStyle = useAnimatedStyle(
    () => ({ height: (ready ? dockRoom.get() : null) ?? composer.get() }),
    [ready],
  );
  const { user, answer, kind, queued, steered, said } = rows;
  // Read by the UI thread as they commit. A busy JS thread can leave its reactions on an older
  // render's values for hundreds of milliseconds, in which the chat would follow past an answer.
  const facts = useSharedValue({ user, answer, kind, queued, steered, said });
  /**
   * What the rows give back for a scroll UIKit hasn't taken yet, or only in part: it stops at the
   * end of the rows it has mounted. Given before the offset moves, the page would drop by it for a
   * frame. `from` is the offset given back so far.
   */
  const follow = useSharedValue<{ by: number; moved: number; from: number; top: number } | null>(
    null,
  );
  const giveBack = (y: number) => {
    "worklet";
    const owed = follow.get();
    if (!onFollow || !owed) return;
    const landed = Math.abs(y - owed.top) < 1;
    const moved = landed ? owed.moved : y - owed.from;
    if (!landed && Math.abs(moved) < 1) return;
    const by = landed
      ? owed.by
      : Math.max(Math.min(moved, Math.max(0, owed.by)), Math.min(0, owed.by));
    follow.set(landed ? null : { ...owed, by: owed.by - by, moved: owed.moved - moved, from: y });
    onFollow(by, moved);
  };
  const wake = () => {
    "worklet";
    if (scheduled.get() || !mounted.get()) return;
    scheduled.set(true);
    requestAnimationFrame(() => {
      scheduled.set(false);
      if (mounted.get()) tick.set(tick.get() + 1);
    });
  };
  /** With `carried`, UIKit takes the chat to its new place, so no scroll is sent. */
  function update(input?: "input" | "scroll", offset?: number, carried = false) {
    "worklet";
    if (
      (!ready && !input) ||
      !loaded ||
      (!active && state.get().viewport > 0 && pending.get() !== "finish")
    )
      return;
    const { user, answer, kind, queued, steered, said } = facts.get();
    const list = measure(scrollRef);
    const start = measure(head);
    const last = measure(marker);
    const room = measure(spacer);
    if (!list || !start || !last || !room) return;
    const viewport = list.height - contentTop.get() - composer.get() - end.insetBottom.get();
    if (viewport <= 0) return;
    const top = offset ?? list.pageY + contentTop.get() - start.pageY;
    let before = state.get();
    if (reopens.get()) {
      reopens.set(false);
      if (before.mode !== "FREE" && !input) {
        before = initialChatScroll();
        anchor.set(null);
      }
    }
    // Rows that leave some of the page empty with older ones to come stand at its foot, so those
    // join over them without moving them. The room above is set as the chat opens, takes another
    // page, gets other rows or, before the reader acts, loses some; it goes once it is out of
    // sight over rows that fill the page.
    const stands = earlier || above.get() > 0 || aboveMoves.get();
    const over = stands ? (measure(headroom)?.height ?? 0) : 0;
    const page = viewport + end.insetBottom.get();
    const lacks = Math.max(0, page - (last.pageY - start.pageY - over));
    const height = list.height - contentTop.get();
    pageLeft.set(lacks);
    const sized = abovePage.get();
    const heldBefore = anchor.get();
    // The composer still growing in as the chat opens scrolls it, as it does any chat at its end.
    const opens =
      Math.abs(sized.width - list.width) > 1 ||
      Math.abs(sized.height - height) > 1 ||
      (heldBefore !== null && !registry.value[heldBefore.key]) ||
      (!readerActed.get() && lacks > above.get() + 0.5);
    if (stands && !input && end.relayoutTail.get() === 0 && before.mode !== "LIFTING") {
      const placed =
        opens && (above.get() > 0 || (earlier && before.mode === "FOLLOW"))
          ? lacks
          : lacks === 0 && before.top >= over && !end.dragging.get() && !momentum.get()
            ? 0
            : above.get();
      if (Math.abs(placed - above.get()) > 0.5) {
        // Taken away over a page at its end, UIKit would clamp the offset on top of the anchor's move.
        const goes = Math.max(0, over - placed);
        end.shrinking.set(end.shrinking.get() + goes - aboveTail.get());
        aboveTail.set(goes);
        above.set(placed);
      } else if (aboveTail.get() > 0 && Math.abs(above.get() - over) < 0.5) {
        end.shrinking.set(Math.max(0, end.shrinking.get() - aboveTail.get()));
        aboveTail.set(0);
      }
      if (above.get() > 0.5 && over < 0.5 && aboveWait.get() < ROOM_FRAMES) {
        aboveWait.set(aboveWait.get() + 1);
        wake();
        return;
      }
      aboveWait.set(0);
      if (opens) abovePage.set({ width: list.width, height });
      // A chat at its end takes it afresh as that room changes, whatever it held the page still for.
      const changes = Math.abs(above.get() - over) > 0.5;
      if (before.mode === "FOLLOW" && (changes || aboveMoves.get())) {
        before = { ...before, answeredEnd: null, dock: undefined };
        anchor.set(null);
      }
      aboveMoves.set(changes);
      if (changes) wake();
    }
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
    // A waiting message can be measured in the chat before a busy JS thread has said it joined. The
    // end it adds is left alone until then, or the chat would jump to it instead of rising.
    if (
      event === "layout" &&
      before.viewport > 0 &&
      queued.length > 0 &&
      (before.mode === "FOLLOW" || before.mode === "HOLD") &&
      end.relayoutTail.get() === 0 &&
      // Older rows joining above move the end as well, and the row held with it.
      !aboveMoves.get() &&
      !(held && !old) &&
      last.pageY - start.pageY - before.end - moved >= WHOLE_MESSAGE &&
      messageWait.get() < ROOM_FRAMES
    ) {
      messageWait.set(messageWait.get() + 1);
      wake();
      return;
    }
    messageWait.set(0);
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
    const slideTarget = end.slide.readingTarget.get();
    if (slideTarget !== null) end.slide.readingTarget.set(null);
    if (input) openingLine.set(null);
    if (event !== "layout" && event !== "restore") readerMoved.set(true);
    const line = openingLine.get();
    const lineRow = line && box(line.key);
    const readingTarget =
      line && lineRow ? lineRow.top + line.share * lineRow.height + line.lead : slideTarget;
    // UIKit moves the offset with the row it holds some frames after a scroll sent here, so the line
    // stays held until it must have.
    if (line && end.settled.get()) {
      openingFrames.set(openingFrames.get() + 1);
      if (openingFrames.get() > 2 * REWRAP_FRAMES) openingLine.set(null);
      else wake();
    }
    const clock = Date.now();
    const { at, frames, behind } = liftClock.get();
    if (before.mode !== "LIFTING" || !before.lift || before.lift.start === null)
      liftClock.set({ at: clock, frames: 0, behind: 0 });
    else if (clock - at >= SAME_FRAME_MS)
      liftClock.set({
        at: clock,
        frames: frames + 1,
        behind: behind + startStall(frames + 1, clock - at),
      });
    // Steps that fold leave their room under the rows, which never takes the rows off a page the
    // keyboard or the dock made shorter. The room given up counts as gone until its commit.
    const keptBox = box("kept");
    const most = Math.max(0, viewport - chatScrollTuning.replyRoom);
    end.keepsMost.set(most);
    if (end.kept.get() > most) {
      end.kept.set(most);
      keptCut.set(true);
    }
    const cut = keptBox && keptCut.get() ? Math.max(0, keptBox.height - end.kept.get()) : 0;
    if (cut < 0.5) keptCut.set(false);
    const rowsEnd = last.pageY - start.pageY - cut;
    const lastMessage = typingRows ? box(answer ?? user) : undefined;
    const frame = {
      now: clock - liftClock.get().behind,
      mountedRoom: roomWait.get() > ROOM_FRAMES ? undefined : room.height,
      queuedIds: queued,
      top,
      viewport,
      end: rowsEnd,
      message,
      answerTop: box(answer)?.top,
      kind,
      steered,
      said,
      working,
      selected,
      enabled,
      reducedMotion: reduced || !active,
      liftMs: SENT_RISE_MS,
      needsInput,
      card: box(card),
      typing: fields && end.insetBottom.get() > 0,
      kept: end.kept.get(),
      // Another message waiting keeps the line where it is.
      leaving: end.leaving.get().box + (queued.length > 0 ? 0 : end.leaving.get().line),
      // The box a send empties leaves its room to the message, which joins once the machine has it.
      dock: holdsDock || queued.length > 0 ? composer.get() : undefined,
      typingTop: lastMessage && lastMessage.top + lastMessage.height,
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
    dockRoom.set(composer.get());
    // The reader's own toggle moves the reply, so it lets go until those rows have settled.
    const toggled = !!input && !end.dragging.get() && !momentum.get();
    if (toggled) heldReply.set(null);
    const ended = before.working && !next.working;
    if (ended) heldUntil.set(frame.now + chatScrollTuning.quietMs);
    const quiets =
      (next.mode === "FOLLOW" || toggled) &&
      next.quietUntil > frame.now &&
      next.quietUntil !== before.quietUntil;
    if (ended || quiets) {
      const until = ended ? heldUntil.get() : next.quietUntil;
      resume.set(
        withDelay(
          until - frame.now + 1,
          withTiming(until, { duration: 0, reduceMotion: ReduceMotion.Never }),
          ReduceMotion.Never,
        ),
      );
    }
    end.fromEnd.set(next.reach - next.top - viewport);
    end.pinned.set(next.mode === "FOLLOW");
    end.lifting.set(next.mode === "LIFTING");
    // Only while the end itself decides the offset: a chat shorter than its page rests at its top.
    // The change goes through React, so it lets go before rows that shut could leave the chat that
    // short, a card waiting for its answer included, and before a growing answer reaches the offset
    // it stops at, which it would ride past.
    const bottom = frame.end - viewport;
    let move = endAnchorMove(anchorMove.get(), {
      // The commit that brings a rising message replaces the anchor, so UIKit moves nothing for it.
      held: holdsEnd.get() && next.mode !== "LIFTING",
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
        // With older rows to come it stands at the page's foot however short it is. The load that
        // brings them can also make its first row anew, which would leave UIKit nothing to hold.
        (bottom > end.shrinking.get() || above.get() > 0)
        ? "end"
        : "first",
    );
    // What the list still holds counts until UIKit has let go, however late that is.
    const footer = box("footer");
    end.replyLimit.set(
      footer && keptBox && (holdsEnd.get() || nativeAnchor.get() === "end")
        ? chatAnswerLimit(next, frame, keptBox.top - footer.top)
        : null,
    );
    end.keeps.set(
      keptBox !== undefined &&
        working &&
        !reduced &&
        next.mode === "FOLLOW" &&
        bottom > 0 &&
        // Kept from the commit that answers a card, whose first step up is as large as any.
        !frame.card,
    );
    // The room a notice gives up must not bring it back, so only a taller page or the answer does.
    const wasCramped = cramped.get();
    const outgrown = !!frame.card && frame.card.height > viewport;
    const roomier = viewport - wasCramped > chatScrollTuning.replyRoom;
    if (wasCramped > 0 ? !frame.card || (roomier && !outgrown) : outgrown) {
      cramped.set(wasCramped > 0 ? 0 : viewport);
      if (onCramped) runOnJS(onCramped)(wasCramped === 0);
    }
    if (next.pill !== before.pill || event === "restore" || event === "unread")
      runOnJS(onPill)(next.pill);
    // The steps above a reply fold as its turn ends. It is what is being read by then, not the
    // message over them, so it is held from when it has landed until they have.
    const asked = box(user);
    const stepsEnd = (box(answer) ?? footer)?.top ?? 0;
    // Folded, the steps bring what is over them down in their place, which takes as much scrolled off
    // the top: a chat's first turn has nothing there.
    const takesFold = next.top >= stepsEnd - (asked ? asked.top + asked.height : 0);
    end.takesFold.set(takesFold);
    end.stepsAbove.set(
      stepsEnd <= next.top && next.mode !== "LIFTING" && !end.dragging.get() && !momentum.get(),
    );
    const reply = !anchored || kind === "work" || toggled ? undefined : box(answer);
    const replyShows =
      reply !== undefined &&
      takesFold &&
      next.mode !== "LIFTING" &&
      (next.working || frame.now < heldUntil.get() || end.shrinking.get() > 0) &&
      reply.top >= next.top &&
      reply.top < next.top + viewport &&
      (heldReply.get() === answer ||
        (frame.end - reply.top > REPLY_SHOWS &&
          end.shrinking.get() === 0 &&
          frame.now >= next.quietUntil));
    heldReply.set(replyShows ? answer : null);
    if (replyShows && answer) anchor.set({ key: answer, top: reply.top });
    else if (!held || !old || old.top + old.height <= next.top || old.top > next.top) {
      let first: Anchor | null = null;
      for (const key of Object.keys(registry.value)) {
        const item = box(key);
        if (item && item.top + item.height > next.top && (!first || item.top < first.top))
          first = { key, top: item.top };
      }
      anchor.set(first);
    } else if (old.top !== held.top) anchor.set({ key: held.key, top: old.top });
    heldRow.set(replyShows ? null : (anchor.get()?.key ?? null));
    // A fold gives the list its new width before anything else hears of it, and the rows rewrap a
    // moment later. The place read last at the old one stays until they have.
    const known = place.get();
    const relayout = end.relayout.get();
    const resized = known !== null && known.width !== list.width;
    if (!resized) resizedAt.set(0);
    else if (resizedAt.get() === 0) resizedAt.set(frame.now);
    if (
      end.relayoutTail.get() === 0 &&
      openingLine.get() === null &&
      readerMoved.get() &&
      (!resized ||
        !!input ||
        known.relayout !== relayout ||
        frame.now - resizedAt.get() > RESIZE_HOLD_MS)
    ) {
      const top = anchor.get();
      const row = top && box(top.key);
      if (top && row)
        place.set({
          key: top.key,
          share: row.height > 0 ? Math.max(0, next.top - row.top) / row.height : 0,
          lead: Math.min(0, next.top - row.top),
          atEnd:
            next.room < 0.5 &&
            (next.mode === "FOLLOW" || frame.end - next.top - viewport <= AT_END),
          width: list.width,
          relayout,
          column,
        });
    }
    // Rows that rewrap have room below the end already, and a move back up needs none.
    const lacking = next.room > room.height + 0.5 && end.relayoutTail.get() === 0;
    roomWait.set(lacking ? roomWait.get() + 1 : 0);
    const waiting = lacking && next.top > top && roomWait.get() <= ROOM_FRAMES;
    if (
      onFollow &&
      !carried &&
      !waiting &&
      event === "layout" &&
      next.mode !== "LIFTING" &&
      // The last step of a rise is its own motion, unless rows that came meanwhile take it further.
      (before.mode !== "LIFTING" || next.mode === "FOLLOW") &&
      positioned.get() &&
      !end.dragging.get() &&
      !momentum.get()
    ) {
      const moved = next.top - before.top;
      const owed = follow.get();
      if (owed || moved !== 0 || frame.anchorDelta !== 0)
        follow.set({
          by: (owed?.by ?? 0) + moved - frame.anchorDelta,
          moved: (owed?.moved ?? 0) + moved,
          from: owed?.from ?? before.top,
          top: next.top,
        });
    } else if (follow.get()) follow.set(null);
    const correcting =
      (offset === undefined || input === "scroll") && Math.abs(frame.anchorDelta) > 0.5;
    if (
      carried ||
      (!waiting &&
        (event === "latest" ||
          (Math.abs(next.top - top) > 0.5 &&
            (correcting || (!input && !end.dragging.get() && !momentum.get())))))
    ) {
      move = { ...move, from: end.scrollY.get(), offset: next.top - move.owed };
      if (!carried) scrollTo(scrollRef, 0, move.offset, false);
    }
    giveBack(end.scrollY.get());
    anchorMove.set(move);
    if (move.owed !== 0 || follow.get()) wake();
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
    // Looked for every frame here: the layout event comes through JS, which a chat mounting keeps busy.
    if (next.mode === "LIFTING" || waiting) wake();
  }
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- snapshot the mounted transcript for a later navigation back to this pane
  useLayoutEffect(() => {
    mounted.set(true);
    committedAt.set(Date.now());
    const read = () =>
      previous.current && {
        rows: previous.current,
        state: state.get(),
        anchor: anchor.get(),
        place: place.get(),
        folds: latestFolds.current,
      };
    showing.set(key, read);
    return () => {
      mounted.set(false);
      if (showing.get(key) === read) showing.delete(key);
      const memory = read();
      if (memory) {
        history.delete(key);
        history.set(key, memory);
        if (history.size > 100) history.delete(history.keys().next().value!);
      }
    };
  }, [key, mounted, state, anchor, place, committedAt]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- send committed row identities and native layout events to the UI thread
  useLayoutEffect(() => {
    const { user, answer, kind, queued, steered, said } = rows;
    runOnUI(() => {
      "worklet";
      facts.set({ user, answer, kind, queued, steered, said });
      end.reply.set(kind === "work" ? null : answer);
    })();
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
    const { event, target, again, ...arrival } = openingArrival(
      { opening: opening.current, opened, last: previous.current, holds },
      rows,
      key,
    );
    previous.current = rows;
    opening.current = arrival.opening && !synced;
    runOnUI(() => {
      "worklet";
      if (event !== "layout") pending.set(event);
      if (again) reopens.set(true);
      if (target) unread.set(target);
      if (!active && state.get().mode === "LIFTING") pending.set("finish");
      update();
    })();
  }, [
    rows,
    opened,
    holds,
    synced,
    reopens,
    active,
    ready,
    loaded,
    pending,
    unread,
    state,
    update,
    key,
    facts,
    end,
  ]);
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
      holdsEnd.get() ? 1 : 0,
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
      readerActed.set(true);
      runOnJS(endOpening)();
      if (onDrag) runOnJS(onDrag)();
      momentum.set(false);
      update("input", event.contentOffset.y);
      onHistory?.(event, true);
    },
    onScroll(event) {
      const y = event.contentOffset.y;
      const moved = y !== end.scrollY.get();
      end.scrollY.set(y);
      giveBack(y);
      if (moved && (end.dragging.get() || momentum.get())) {
        update("scroll", y);
        onHistory?.(event, false);
      } else if (moved && (y < -state.get().viewport || y > state.get().end)) {
        // UIKit followed a row through a layout that never showed, and left no row on the page.
        wake();
      }
    },
    onEndDrag() {
      end.dragging.set(false);
      wake();
    },
    onMomentumBegin() {
      if (!ignoreMomentum.get()) momentum.set(true);
    },
    onMomentumEnd() {
      momentum.set(false);
      wake();
    },
  });
  /**
   * Where the chat rests once the keyboard covers `inset`, asked as the keyboard starts to move, so
   * UIKit carries it there on the keyboard's own curve. The reader's own scroll is left alone.
   */
  const restingOffset = (inset: number) => {
    "worklet";
    onKeyboard?.(inset);
    end.insetBottom.set(inset);
    if (end.dragging.get() || momentum.get()) return null;
    const before = state.get();
    update(undefined, undefined, true);
    const next = state.get();
    return next === before ? null : next.top - anchorMove.get().owed;
  };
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
    pageLeft,
    jump,
    nativeAnchor,
    heldRow,
    heldReply,
    holdsEnd,
    visibility,
    registry,
    head,
    marker,
    spacer,
    headroom,
    headroomStyle,
    roomStyle,
    dockStyle,
    onScroll,
    restingOffset,
    onLayout: () => runOnUI(wake)(),
  };
}
