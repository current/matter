import { createContext, use, useEffect, type ComponentPropsWithRef, type Ref } from "react";
import Animated, {
  ReduceMotion,
  cancelAnimation,
  runOnUI,
  scrollTo,
  useAnimatedReaction,
  useAnimatedRef,
  useEvent,
  useSharedValue,
  withSpring,
  type AnimatedRef,
  type ReanimatedEvent,
} from "react-native-reanimated";
import type { NativeScrollEvent } from "react-native";

/** How long the glide to a new end takes; a change in flight retargets it, keeping its speed. */
export const CHAT_FOLLOW_MS = 420;
const FOLLOW_SPRING = {
  duration: CHAT_FOLLOW_MS,
  dampingRatio: 1,
  reduceMotion: ReduceMotion.Never,
} as const;
const SCROLL_EVENTS = [
  "onScroll",
  "onScrollBeginDrag",
  "onScrollEndDrag",
  "onMomentumScrollBegin",
  "onMomentumScrollEnd",
] as const;

interface ChatFollow {
  readonly scrollRef: AnimatedRef<Animated.ScrollView>;
  readonly onContentHeight: (height: number) => void;
  /**
   * A worklet: the last row is about to shrink by `by`. At the end, the list glides back by that
   * much first and returns true; the row then shrinks unseen once `CHAT_FOLLOW_MS` has passed.
   * Shrinking at once would have UIKit clamp the scroll position in one jump.
   */
  readonly releaseEnd: (by: number) => boolean;
}

const ChatFollowContext = createContext<ChatFollow | null>(null);
export const ChatFollowProvider = ChatFollowContext;
export const useChatFollow = () => use(ChatFollowContext);

/**
 * Keeps the chat's end in view as it grows, on the UI thread. The list's own follow re-issues
 * an animated `setContentOffset` per change, which restarts UIKit's curve each time, so a run of
 * changes scrolled in stops and starts; here every change retargets one spring. It follows only
 * while the reader is within `thresholdPt` of the end and not touching the list.
 */
export function useChatFollowEnd(options: {
  readonly ready: boolean;
  readonly paused: boolean;
  readonly reduced: boolean;
  readonly thresholdPt: number;
}): ChatFollow {
  const scrollRef = useAnimatedRef<Animated.ScrollView>();
  const ready = useSharedValue(false);
  const paused = useSharedValue(false);
  const pinned = useSharedValue(true);
  const touching = useSharedValue(false);
  const gliding = useSharedValue(false);
  const content = useSharedValue(-1);
  const at = useSharedValue({ y: 0, end: Number.POSITIVE_INFINITY });
  const goal = useSharedValue(0);
  const position = useSharedValue(0);
  /** Room a row about to shrink still takes below the end; the reader is at the end above it. */
  const releasing = useSharedValue(0);
  const { reduced, thresholdPt } = options;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- mirrors the list's readiness and a pending jump onto the UI thread, where the follow runs
  useEffect(() => {
    ready.set(options.ready);
    paused.set(options.paused);
  }, [options.ready, options.paused, ready, paused]);

  const handler = useEvent<ReanimatedEvent<NativeScrollEvent>>(
    (event) => {
      "worklet";
      const name = event.eventName;
      if (name.endsWith("onScrollBeginDrag")) {
        touching.set(true);
        if (gliding.get()) {
          cancelAnimation(position);
          gliding.set(false);
        }
      } else if (name.endsWith("onMomentumScrollEnd")) {
        touching.set(false);
      } else if (name.endsWith("onScrollEndDrag") && (event.velocity?.y ?? 0) === 0) {
        touching.set(false);
      }
      const end =
        event.contentSize.height + event.contentInset.bottom - event.layoutMeasurement.height;
      at.set({ y: event.contentOffset.y, end });
      // Its own glide's events say nothing of where the reader wants to be.
      if (!gliding.get()) {
        pinned.set(end - releasing.get() - event.contentOffset.y <= thresholdPt);
      }
    },
    SCROLL_EVENTS as unknown as string[],
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers the UI-thread scroll listener on the native scroll view once it mounts
  useEffect(
    () =>
      scrollRef.observe((tag) => {
        if (!tag) return;
        const worklet = (handler as unknown as WorkletHandler).workletEventHandler;
        worklet.registerForEvents(tag);
        return () => worklet.unregisterFromEvents(tag);
      }),
    [scrollRef, handler],
  );

  useAnimatedReaction(
    () => (gliding.get() ? position.get() : null),
    (y) => {
      if (y !== null) scrollTo(scrollRef, 0, y, false);
    },
  );

  const following = () => {
    "worklet";
    return ready.get() && !paused.get() && !touching.get() && pinned.get();
  };

  const glide = (to: number) => {
    "worklet";
    goal.set(to);
    if (reduced) {
      scrollTo(scrollRef, 0, to, false);
      at.set({ y: to, end: at.get().end });
      return;
    }
    if (!gliding.get()) {
      position.set(at.get().y);
      gliding.set(true);
    }
    position.set(
      withSpring(to, FOLLOW_SPRING, (finished) => {
        if (finished) gliding.set(false);
      }),
    );
  };

  const grew = (height: number) => {
    "worklet";
    const change = content.get() < 0 ? 0 : height - content.get();
    content.set(height);
    if (change < 0) releasing.set(Math.max(0, releasing.get() + change));
    if (change === 0) return;
    at.set({ y: at.get().y, end: at.get().end + change });
    if (change < 0 || !following()) return;
    const from = gliding.get() ? goal.get() : at.get().y;
    // The last scroll event's end, moved by the growth since: never past the real end.
    glide(Math.min(from + change, at.get().end - releasing.get()));
  };

  const releaseEnd = (by: number) => {
    "worklet";
    if (by <= 0 || !following()) return false;
    releasing.set(releasing.get() + by);
    const from = gliding.get() ? goal.get() : at.get().y;
    glide(Math.max(0, from - by));
    return true;
  };

  return {
    scrollRef,
    onContentHeight: (height) => runOnUI(grew)(height),
    releaseEnd,
  };
}

interface WorkletHandler {
  readonly workletEventHandler: {
    registerForEvents(tag: number): void;
    unregisterFromEvents(tag: number): void;
  };
}

/** The list's scroll view, handed to the follow so it can scroll it from the UI thread. */
export function useFollowedScrollView(
  props: ComponentPropsWithRef<typeof Animated.ScrollView>,
): ComponentPropsWithRef<typeof Animated.ScrollView> {
  const follow = use(ChatFollowContext);
  const { ref } = props;
  // Animated props also admit shared values; the list hands a plain callback.
  const onContentSizeChange = props.onContentSizeChange as
    | ((width: number, height: number) => void)
    | undefined;
  if (follow === null) return props;
  return {
    ...props,
    ref: (node: Animated.ScrollView | null) => {
      follow.scrollRef(node);
      assignRef(ref, node);
    },
    onContentSizeChange: (width: number, height: number) => {
      onContentSizeChange?.(width, height);
      follow.onContentHeight(height);
    },
  };
}

function assignRef<T>(ref: Ref<T> | undefined, node: T | null) {
  if (typeof ref === "function") ref(node);
  else if (ref) (ref as { current: T | null }).current = node;
}
