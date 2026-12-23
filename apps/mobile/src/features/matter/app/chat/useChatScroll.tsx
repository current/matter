import type { KeyboardChatScrollViewProps } from "react-native-keyboard-controller";
import { NativeScrollViewMarker } from "../../../../native/NativeScrollViewMarker";
import {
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

// UIKit takes a tap on the chat's title for one on the status bar, and the top of the loaded history
// is nowhere a reader wants to go: it would only lose their place.
function ChatScrollView({ ref, ...props }: ComponentPropsWithRef<typeof Animated.ScrollView>) {
  const own = use(ChatScrollRefContext);
  const attach = (node: Animated.ScrollView | null) => {
    if (typeof ref === "function") ref(node);
    else if (ref) ref.current = node;
    own?.(node);
  };
  return (
    <NativeScrollViewMarker style={{ flex: 1 }} scrollEdgeEffects={CHAT_SCROLL_EDGES}>
      <Animated.ScrollView ref={attach} scrollsToTop={false} {...props} />
    </NativeScrollViewMarker>
  );
}

// The prop is typed as a forwardRef component; a React 19 function component takes its ref as a prop.
export const CHAT_SCROLL_VIEW = ChatScrollView as NonNullable<
  KeyboardChatScrollViewProps["ScrollViewComponent"]
>;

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
  /** The native list holds its first row in view, so an offset read under a finger has moved with it. */
  anchored: boolean;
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
  const unread = useSharedValue<string | null>(null);
  const tick = useSharedValue(0);
  const resume = useSharedValue(0);
  const ignoreMomentum = useSharedValue(false);
  const scheduled = useSharedValue(false);
  const mounted = useSharedValue(true);
  const previous = useRef<ScrollRows | null>(saved?.rows ?? null);
  const restoring = useRef(!!saved);
  const positioned = useSharedValue(false);
  const visibility = useAnimatedStyle(() => ({ opacity: positioned.get() ? 1 : 0 }));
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
    const waiting = next.room > room.height + 0.5;
    if (!waiting) positioned.set(true);
    const correcting =
      (offset === undefined || input === "scroll") && Math.abs(frame.anchorDelta) > 0.5;
    if (
      !waiting &&
      (event === "latest" ||
        (Math.abs(next.top - top) > 0.5 &&
          (correcting || (!input && !end.dragging.get() && !momentum.get()))))
    ) {
      scrollTo(scrollRef, 0, next.top, false);
    }
    if ((next.mode === "LIFTING" && !waiting) || (waiting && next.room !== before.room)) wake();
  }
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- snapshot the mounted transcript for a later navigation back to this pane
  useLayoutEffect(() => {
    mounted.set(true);
    return () => {
      mounted.set(false);
      if (previous.current) {
        history.delete(key);
        history.set(key, { rows: previous.current, state: state.get(), anchor: anchor.get() });
        if (history.size > 100) history.delete(history.keys().next().value!);
      }
    };
  }, [key, mounted, state, anchor]);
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
