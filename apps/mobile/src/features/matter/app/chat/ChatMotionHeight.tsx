import {
  createContext,
  use,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  Dimensions,
  PixelRatio,
  StyleSheet,
  View,
  type EmitterSubscription,
  type LayoutChangeEvent,
} from "react-native";
import Animated, {
  Easing,
  FadeIn,
  FadeOut,
  makeMutable,
  measure,
  ReduceMotion,
  runOnJS,
  scrollTo,
  type AnimatedRef,
  runOnUI,
  defineAnimation,
  useAnimatedReaction,
  useAnimatedRef,
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
  withDelay,
  withSpring,
  withTiming,
  type AnimationObject,
  type EntryExitAnimationFunction,
  type SharedValue,
} from "react-native-reanimated";

import { currentNativeLayoutMetrics } from "../../../../native/native-layout-metrics";
import { holdPostureCover, settledUnderPostureCover } from "../../../../native/posture-cover";
import type { PageContentWidth } from "../navigation/shellChrome";
import { withSteadyClock, type SteadyFollower } from "../ui/steadyClock";
import { useChatGround } from "./chatColors";
import { swapFadeFrame, type SwapFadeState } from "./chatSwapFade";
import { MATTER_REDUCED_FADE_MS, MATTER_SPRING, useMatterMotion } from "./chatMotion";

const NOT_MEASURED = -1;
const PIXEL_RATIO = PixelRatio.get();

/**
 * A content height up to the next device pixel. Rows that open free already lay out on the pixel
 * grid, so holding that height once the chat settles moves nothing; whole points would.
 */
function pixelCeil(height: number): number {
  "worklet";
  return Math.ceil(height * PIXEL_RATIO - 0.01) / PIXEL_RATIO;
}
/** How long a leaving shell's content takes to fade while its height springs shut. */
const FADE_OUT_MS = 160;
/** How long after a row starts leaving the content arriving in its place starts to fade in. */
const HANDOFF_MS = 100;
/** How far a moving shell's edge fades its content into the page, so no line is cut sharp. */
const SOFT_EDGE = 24;
const FADE_IN_MS = 240;
/**
 * The least a moving shell steps by. The list's anchor ignores moves of half a point or less, so
 * a spring's last small steps would pile up below the end and land at once as its hold lets go.
 */
const SHELL_STEP = 1;
/**
 * Every height change, however far it goes: iOS opens a disclosure row in the same time whatever
 * its height. A streamed reply retargets it chunk by chunk, carrying its velocity.
 */
const SHELL_SPRING = { ...MATTER_SPRING, reduceMotion: ReduceMotion.Never } as const;

const commitStarts: Array<() => void> = [];

/**
 * Runs `start` in the task after the current one, once React Native has handed this commit's
 * views to UIKit, so a spring it starts doesn't share its first frames with their mount. One
 * commit's starts run together, so their springs still begin in the same frame.
 */
export function afterCommitMount(start: () => void) {
  if (commitStarts.push(start) > 1) return;
  setTimeout(() => {
    for (const run of commitStarts.splice(0)) run();
  }, 0);
}

/**
 * The room below the rows, taking `share` of every step of a spring heading to `to`: it moves by
 * the spring's own steps in the same frame, so however their springs overlap, the rows above stay
 * exactly still.
 */
function roomFollower(end: ChatEndState, share: number, to: number): SteadyFollower {
  "worklet";
  return {
    step: (delta) => {
      end.room.value -= share * delta;
    },
    // Cut short, the rest of its change never reaches the room.
    cut: (current) => {
      end.roomGoal.value -= share * (current - to);
    },
  };
}

/**
 * Where the reader is, kept on the UI thread by the transcript's scroll handler. A shell reads it
 * the moment it starts to shrink, in the same worklet that starts the spring.
 */
export interface ChatEndState {
  /** The reader follows the end: rows above it move, the end holds still. */
  readonly pinned: SharedValue<boolean>;
  readonly dragging: SharedValue<boolean>;
  readonly scrollY: SharedValue<number>;
  readonly insetBottom: SharedValue<number>;
  readonly layoutVersion: SharedValue<number>;
  /** Bumped to drop every hold at once (a drag begins, a jump to the end). */
  readonly epoch: SharedValue<number>;
  /** Room below the end the running holds have claimed, so two never claim the same room. */
  readonly holding: SharedValue<number>;
  /** False while a chat opens: its rows lay out free, following their content as it settles. */
  readonly settled: SharedValue<boolean>;
  /** Room below the rows that rows shut while the turn ran (`ChatRoom`); moved by linked springs. */
  readonly room: SharedValue<number>;
  /** What `room` comes to once the springs moving it land. */
  readonly roomGoal: SharedValue<number>;
  /** The room's release, springing from the room it shuts to nothing; its hold keeps the end still. */
  readonly release: ChatShellMotion;
  /** Until when (`Date.now()`) the newest leaving row's content still shows. */
  readonly leavingUntil: SharedValue<number>;
  /** Bumped before a new width: every open shell lays out free until the chat settles again. */
  readonly relayout: SharedValue<number>;
  /**
   * Room below the end while the rows rewrap: content that shrinks would have UIKit clamp the
   * offset on top of the anchor's move, so the end would land below the screen.
   */
  readonly relayoutTail: SharedValue<number>;
  /** How many shells are springing open toward more content: a reply still revealing. */
  readonly revealing: SharedValue<number>;
}

export function makeChatEndState(): ChatEndState {
  return {
    pinned: makeMutable(true),
    dragging: makeMutable(false),
    scrollY: makeMutable(0),
    insetBottom: makeMutable(0),
    layoutVersion: makeMutable(0),
    epoch: makeMutable(0),
    holding: makeMutable(0),
    settled: makeMutable(false),
    room: makeMutable(0),
    roomGoal: makeMutable(0),
    release: makeShellMotion(0),
    leavingUntil: makeMutable(0),
    relayout: makeMutable(0),
    relayoutTail: makeMutable(0),
    revealing: makeMutable(0),
  };
}

export const ChatEndContext = createContext<ChatEndState | null>(null);

/** The chat's `revealing` count, for what shows outside the transcript (the composer's Stop). */
export const ChatRevealContext = createContext<SharedValue<number> | null>(null);

/** How long a turn's end waits at least for its last chunk's growth to start. */
const REVEAL_WAIT_MS = 120;
/** The longest a turn's end waits for its reply to finish revealing. */
const REVEAL_HOLD_MS = 1500;

/**
 * `active`, held on after it ends until the chat's reply has finished revealing: a turn whose end
 * lands with its last chunk shows as running until that chunk has grown in, so its status line
 * and Stop don't leave while the reply is still moving.
 */
export function useHoldWhileRevealing(active: boolean): boolean {
  const revealing = use(ChatRevealContext);
  const [held, setHeld] = useState(active);
  if (active && !held) setHeld(true);
  if (revealing === null && !active && held) setHeld(false);
  const watching = useSharedValue(false);
  const release = useRef<(() => void) | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- waits on the UI thread's reveal count, with a cap so a lost count can't hold the turn
  useLayoutEffect(() => {
    if (active || !held) return;
    let live = true;
    let waited = false;
    let armed = false;
    release.current = () => setHeld(false);
    watching.set(false);
    // A last chunk's growth starts from the layout event its commit sends, through the JS thread.
    // The watch starts only after a round trip queued behind that event and a frame after the spring
    // it queues, so a stalled JS thread can't run a timer ahead of it and fold the row early.
    const watch = () => {
      if (!live || !waited || !armed) return;
      runOnUI(() => {
        "worklet";
        requestAnimationFrame(() => watching.set(true));
      })();
    };
    const wait = setTimeout(() => {
      waited = true;
      watch();
    }, REVEAL_WAIT_MS);
    const arm = () => {
      armed = true;
      watch();
    };
    afterCommitMount(() =>
      runOnUI(() => {
        "worklet";
        requestAnimationFrame(() => runOnJS(arm)());
      })(),
    );
    const cap = setTimeout(() => setHeld(false), REVEAL_HOLD_MS);
    return () => {
      live = false;
      release.current = null;
      clearTimeout(wait);
      clearTimeout(cap);
      watching.set(false);
    };
  }, [active, held, watching]);
  const settled = () => release.current?.();
  useAnimatedReaction(
    () => watching.get() && revealing !== null && revealing.get() <= 0,
    (done, before) => {
      if (done && before !== true) runOnJS(settled)();
    },
  );
  return active || held;
}

/** More than any rewrap shrinks the rows by. */
const RELAYOUT_TAIL = 4000;

/**
 * Lets every open shell lay out free and holds room below the end, before rows take a new width:
 * they then rewrap in one layout pass, whose move the list's anchor takes in the same commit.
 */
function startRelayout(end: ChatEndState) {
  "worklet";
  end.settled.value = false;
  end.epoch.value += 1;
  end.holding.value = 0;
  end.relayout.value += 1;
  end.relayoutTail.value = RELAYOUT_TAIL;
}

interface RowShift {
  readonly y: number;
  readonly hidden: number;
}

export type ReflowRow = () => {
  readonly top: number;
  readonly from: number;
  readonly delta: number;
  readonly shift: SharedValue<RowShift>;
} | null;

// UIKit anchors the new layout once. Translate each row back by the part of its move still
// ahead of the edge. Running Yoga and the scroll anchor every frame missed display links.
function reflowRows(
  rows: readonly ReflowRow[],
  anchorIndex: number | null,
  top: number,
  height: number,
) {
  "worklet";
  const boxes = rows
    .map((row) => row())
    .filter((box) => box !== null)
    .sort((a, b) => a.top - b.top);
  // The marker follows every row, a pinned message only those before it. Otherwise keep
  // the first row below the bar. The order of registration need not be the order on screen.
  let scroll = 0;
  for (const [index, box] of boxes.entries()) {
    if (anchorIndex === null ? box.top + box.from > top : index >= anchorIndex) break;
    scroll += box.delta;
  }
  let anchor = scroll;
  for (const box of boxes) {
    const bottom = box.top + box.from;
    const visible =
      Math.max(bottom, bottom - anchor + box.delta) > -100 &&
      Math.min(box.top, box.top - anchor) < height + 100;
    box.shift.set(visible ? { y: anchor, hidden: Math.max(0, box.delta) } : { y: 0, hidden: 0 });
    anchor -= box.delta;
  }
  return scroll;
}

export function useChatReflow(
  end: ChatEndState,
  page: PageContentWidth | null,
  tails: readonly { readonly row: ReflowRow | undefined }[],
  scrollRef: AnimatedRef<Animated.ScrollView>,
  top: number,
  height: number,
  anchorIndex: number | null,
  bottom: { head: AnimatedRef<View>; marker: AnimatedRef<View> } | null,
) {
  const reflow = page?.reflow;
  const opening = page?.sliding ? (reflow?.open ?? null) : null;
  const rows = tails.flatMap((tail) => (tail.row ? [tail.row] : []));
  const moving = useSharedValue<boolean | null>(null);
  const measuredOpen = useSharedValue<boolean | null>(null);
  useAnimatedReaction(
    () => opening,
    (next, before) => {
      if (next === before) return;
      moving.set(next);
      if (next !== null) {
        // A short transcript rests against the bottom via flex-end. Extra scroll space
        // would push it to the top even though there is no offset for UIKit to clamp.
        if (!bottom) end.relayoutTail.set(RELAYOUT_TAIL);
        const delta = reflowRows(rows, anchorIndex, top, height);
        measuredOpen.set(next);
        // UIKit can clamp a shrinking list and then apply the marker's move a second time.
        // Read the new extent once, independent of the scroll offset and flex-end spacing.
        if (bottom) {
          const placeEnd = () => {
            "worklet";
            if (moving.get() !== next || end.dragging.get()) return;
            const head = measure(bottom.head);
            const marker = measure(bottom.marker);
            if (!head || !marker) return;
            const offset = top + marker.pageY - head.pageY - height;
            scrollTo(scrollRef, 0, Math.max(0, offset) + end.insetBottom.get(), false);
          };
          // The native anchor runs during the commit. Both display links precede the
          // staged spring, and the second also catches a late anchor adjustment.
          requestAnimationFrame(() => {
            placeEnd();
            requestAnimationFrame(placeEnd);
          });
        }
        // The first row of the oversized list can be well above the screen. Keep the first
        // row the reader actually sees, once UIKit has applied its own anchor adjustment.
        if (anchorIndex === null) {
          const y = Math.max(0, end.scrollY.get() + delta);
          requestAnimationFrame(() => {
            if (moving.get() === next && !end.dragging.get()) scrollTo(scrollRef, 0, y, false);
          });
        }
      } else {
        requestAnimationFrame(() => {
          if (moving.get() === null && end.settled.get()) end.relayoutTail.set(0);
        });
      }
    },
  );
  // A drag moves the edge before React commits the opposite width. Keep using the
  // last measurements until the new offsets and their direction are ready together.
  return useDerivedValue(() => {
    const open = measuredOpen.get();
    if (reflow == null || (open !== reflow.open && opening === null) || open === null) return 0;
    const p = Math.min(1, Math.max(0, reflow.edge.get() / reflow.width));
    return open ? 1 - p : p;
  });
}

function endRelayout(end: ChatEndState) {
  "worklet";
  end.settled.value = true;
  end.relayoutTail.value = 0;
}

/** How long a new width keeps still before the rows hold their heights again. */
const RELAYOUT_MS = 500;
/** How long a fold's render may take to bring the width its chats were freed for. */
const RELAYOUT_WAIT_MS = 1200;
const COVERED_RELAYOUT_MS = 150;
/** Longer than any sidebar slide, which ends by re-arming the relayout's usual wait. */
const SLIDE_RELAYOUT_MS = 2000;
// Kept per end, not per transcript: a chat that mounts again mid-relayout still settles.
const relaying = new Map<ChatEndState, ReturnType<typeof setTimeout>>();
// Rows rewrapping at a new width hold the posture cover until they hold their heights again.
let relayHold: (() => void) | null = null;

/** Whether `end`'s shells are free for a new width. */
export function isRelaying(end: ChatEndState): boolean {
  return relaying.has(end);
}

/** A settled posture can shorten the wait for a rewrap, but never for a sidebar slide. */
export function keepRelaying(end: ChatEndState, wait: number | "slide" = RELAYOUT_MS) {
  clearTimeout(relaying.get(end));
  const ms =
    wait === "slide"
      ? SLIDE_RELAYOUT_MS
      : settledUnderPostureCover(currentNativeLayoutMetrics())
        ? Math.min(wait, COVERED_RELAYOUT_MS)
        : wait;
  relayHold ??= holdPostureCover();
  relaying.set(
    end,
    setTimeout(() => {
      relaying.delete(end);
      readyEnds.delete(end);
      runOnUI(endRelayout)(end);
      if (relaying.size > 0) return;
      relayHold?.();
      relayHold = null;
    }, ms),
  );
}

/** Frees `end`'s shells for a new width; see `startRelayout`. */
export function beginChatRelayout(end: ChatEndState, ms = RELAYOUT_MS) {
  runOnUI(startRelayout)(end);
  keepRelaying(end, ms);
}

const shownEnds = new Set<ChatEndState>();
const readyEnds = new Set<ChatEndState>();

let windowWidth = 0;
let windowChange: EmitterSubscription | null = null;

/**
 * Lists a showing transcript's end for `prepareChatRelayout`; returns the unlisting. While any
 * shows, a new window width (the device folding or turning) frees their shells before the render
 * that carries it, as the sidebar's fold does.
 */
export function listChatEnd(end: ChatEndState): () => void {
  shownEnds.add(end);
  if (!windowChange) {
    windowWidth = Dimensions.get("window").width;
    windowChange = Dimensions.addEventListener("change", () => {
      const width = Dimensions.get("window").width;
      if (width === windowWidth) return;
      windowWidth = width;
      prepareChatRelayout();
    });
  }
  return () => {
    shownEnds.delete(end);
    readyEnds.delete(end);
    if (shownEnds.size > 0) return;
    windowChange?.remove();
    windowChange = null;
  };
}

/**
 * Called before a render that gives the chats a new width (the pinned sidebar folding): their
 * shells let go on the UI thread before that render commits, so it rewraps in one step.
 */
export function prepareChatRelayout() {
  for (const end of shownEnds) {
    readyEnds.add(end);
    beginChatRelayout(end, RELAYOUT_WAIT_MS);
  }
}

/** Whether `prepareChatRelayout` freed this end's shells for the next width; asking clears it. */
export function takeChatRelayout(end: ChatEndState): boolean {
  return readyEnds.delete(end);
}

/**
 * Lists a shell's hold with the transcript, which draws every hold after its end marker; returns
 * the unlisting.
 */
export const ChatTailsContext = createContext<{
  register: (motion: ChatShellMotion, row?: ReflowRow) => () => void;
  remaining: Readonly<SharedValue<number>>;
} | null>(null);

/**
 * One shell's height and the hold that keeps the end still while it shrinks. A shell's own view
 * and its tail (after the end, `ChatShellTail`) read only these, which one worklet writes
 * together, so both land in the same commit.
 */
export interface ChatShellMotion {
  readonly height: SharedValue<number>;
  /** Height plus tail while a shrink at the pinned end holds the content's size; 0 when free. */
  readonly held: SharedValue<number>;
  /** How much of the hold may sit below the end before the content no longer scrolls. */
  readonly budget: SharedValue<number>;
  /** The part of the transcript's room below the end (`holding`) this hold took. */
  readonly claim: SharedValue<number>;
  readonly epoch: SharedValue<number>;
}

/** A shell's motion starting at `height`; unmeasured by default, following its content. */
export function makeShellMotion(height = NOT_MEASURED): ChatShellMotion {
  return {
    height: makeMutable(height),
    held: makeMutable(0),
    budget: makeMutable(0),
    claim: makeMutable(0),
    epoch: makeMutable(0),
  };
}

/**
 * Starts a hold as `motion` shrinks from `from` while the reader is pinned to the end. UIKit
 * clamps the offset as the content shrinks and the list's anchor moves it again, so a shrink at
 * the end would scroll twice its size; the tail keeps the content's size while the anchor moves
 * the rows, and leaves once the shrink is done, below the end where nobody sees it go.
 */
function holdForShrink(motion: ChatShellMotion, end: ChatEndState, from: number, to: number) {
  "worklet";
  if (to >= from || !end.pinned.value || end.dragging.value) return;
  if (motion.held.value > 0 && motion.epoch.value === end.epoch.value) return;
  const budget = end.scrollY.value - end.insetBottom.value - end.holding.value;
  if (budget <= 0) return;
  motion.budget.value = budget;
  motion.claim.value = Math.min(budget, from - to);
  motion.epoch.value = end.epoch.value;
  motion.held.value = from;
  end.holding.value += motion.claim.value;
}

/**
 * Drops a hold a frame after its last step has drawn, once the anchor has moved the rows for that
 * step. A step set outside a frame (a shell snapping, or Reduce Motion's one step) draws in the
 * next one, whose frame callbacks run before it: released there, its tail would never draw.
 */
function releaseHold(motion: ChatShellMotion, end: ChatEndState) {
  "worklet";
  if (motion.held.value <= 0) return;
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      if (motion.held.value <= 0) return;
      if (motion.epoch.value === end.epoch.value) {
        end.holding.value = Math.max(0, end.holding.value - motion.claim.value);
      }
      motion.held.value = 0;
    }),
  );
}

/**
 * Starts a height change next frame, with every other change made this frame: a turn's folds, its
 * status row and its reply move as one.
 */
function inFrame(start: () => void) {
  "worklet";
  requestAnimationFrame(start);
}

/** Sets a height at once; a shrink at the pinned end holds for one frame. */
export function snapShell(motion: ChatShellMotion, end: ChatEndState, to: number) {
  "worklet";
  const from = motion.height.value;
  if (from !== NOT_MEASURED) holdForShrink(motion, end, from, to);
  motion.height.value = to;
  if (from !== to) end.layoutVersion.value += 1;
  releaseHold(motion, end);
}

/**
 * How much of a shell's change the room below the rows takes while the reader is at the end: all
 * of a card's shrink, and as much of a growth as the room holds. Never beside a hold of the shell's
 * own, whose tail counts on the shell alone.
 */
function roomShare(
  end: ChatEndState,
  motion: ChatShellMotion,
  from: number,
  to: number,
  leavesRoom: boolean,
) {
  "worklet";
  const holds = motion.held.value > 0 && motion.epoch.value === end.epoch.value;
  if (!end.pinned.value || end.dragging.value || holds) return 0;
  if (to < from) return leavesRoom ? 1 : 0;
  const room = end.roomGoal.value;
  return room > 0 ? Math.min(1, room / (to - from)) : 0;
}

/** Shuts the room below the rows down to `keep`: the rows above move down into it as one. */
export function releaseRoom(end: ChatEndState, keep: number) {
  "worklet";
  const room = end.roomGoal.value - keep;
  const motion = end.release;
  if (room <= 0 || motion.height.value > 0) return;
  end.roomGoal.value = keep;
  end.layoutVersion.value += 1;
  motion.height.value = room;
  holdForShrink(motion, end, room, 0);
  inFrame(() => {
    motion.height.value = withSteadyClock(
      withSpring(0, SHELL_SPRING, (finished) => {
        if (finished) releaseHold(motion, end);
      }),
      roomFollower(end, -1, 0),
      SHELL_STEP,
    );
  });
}

/**
 * Below the rows and the status line, the room rows left as they shut or shrank while the turn
 * ran: the next rows grow into it and the rows above stay put. The status line rides on the rows.
 * What the reply leaves stays as the turn ends, so nothing settles after the reply lands.
 */
export function ChatRoom(props: { readonly end: ChatEndState }) {
  const { end } = props;
  const register = use(ChatTailsContext)?.register;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- lists the release's hold with the transcript, which draws it after the end marker
  useEffect(() => register?.(end.release), [register, end]);
  const style = useAnimatedStyle(() => ({ height: Math.max(0, end.room.value) }));
  return <Animated.View collapsable={false} style={style} />;
}

/**
 * The room a shrinking shell holds below the end. It sits after the transcript's end marker, so
 * the anchor that keeps the end still never sees it.
 */
export function ChatShellTail(props: { readonly motion: ChatShellMotion }) {
  const end = use(ChatEndContext);
  const { motion } = props;
  const epoch = end?.epoch;
  const style = useAnimatedStyle(() => {
    const shrunk = motion.held.value - Math.max(0, motion.height.value);
    const live =
      motion.held.value > 0 &&
      motion.epoch.value === epoch?.value &&
      shrunk > 0 &&
      shrunk <= motion.budget.value;
    return { height: live ? shrunk : 0 };
  });
  return <Animated.View collapsable={false} style={style} />;
}

/** What a swap inside a shell needs to start its fades with the shell's spring. */
interface ChatShellSwap {
  /**
   * Measures the content again on the UI thread and springs to it, then opens `gate` to `index`
   * in the frame the spring starts (or the next frame, when nothing moves).
   */
  readonly remeasure: (gate: SharedValue<number>, index: number) => void;
  /** Counts the springs the shell has started, bumped in the frame each one starts. */
  readonly springs: SharedValue<number>;
}

const ChatShellSwapContext = createContext<ChatShellSwap | null>(null);

/**
 * A transcript row's height, sprung on the UI thread to its content's. Its content lays out free
 * of it, top-aligned, so a growing reply is revealed downward and a leaving row is clipped as it
 * shuts, through a soft edge while content hides past it. Closed, it springs to nothing while its
 * content fades; Reduce Motion fades and snaps.
 */
export function ChatShell(props: {
  readonly style?: React.ComponentProps<typeof Animated.View>["style"];
  readonly open?: boolean;
  /** Grows open and fades in: a row that arrived while the chat showed. */
  readonly appear?: boolean;
  /** While the turn runs, shutting or shrinking at the end leaves its room for the next rows. */
  readonly leavesRoom?: boolean;
  /** Runs once a closed shell has shut, so the caller can unmount it. */
  readonly onClosed?: () => void;
  readonly children: ReactNode;
}) {
  const { reduced } = useMatterMotion();
  const end = use(ChatEndContext);
  const tails = use(ChatTailsContext);
  const register = tails?.register;
  const { onClosed } = props;
  const leavesRoom = props.leavesRoom === true;
  const open = props.open ?? true;
  const [startsHidden] = useState(() => props.appear === true || !open);
  const [motion] = useState(() => makeShellMotion(startsHidden ? 0 : NOT_MEASURED));
  const content = useSharedValue(NOT_MEASURED);
  const contentRef = useAnimatedRef<Animated.View>();
  const goal = useSharedValue(NOT_MEASURED);
  const shown = useSharedValue(startsHidden ? 0 : 1);
  const target = useSharedValue(open ? 1 : 0);
  // The spring waiting for next frame: which settle queued it and the room it claimed.
  const generation = useSharedValue(0);
  const queuedClaim = useSharedValue(0);
  const springs = useSharedValue(0);
  const firstLayout = useRef(true);
  const shift = useSharedValue<RowShift>({ y: 0, hidden: 0 });
  const [reflowRow] = useState<ReflowRow>(() => () => {
    "worklet";
    const from = motion.height.get();
    if (target.get() === 0 || from === NOT_MEASURED || shown.get() === 0) return null;
    const box = measure(contentRef);
    if (box === null) return null;
    const to = pixelCeil(box.height);
    if (from !== to || goal.get() !== to) {
      generation.set(generation.get() + 1);
      if (end !== null) {
        end.roomGoal.set(end.roomGoal.get() - queuedClaim.get());
        releaseHold(motion, end);
      }
      queuedClaim.set(0);
    }
    content.set(to);
    goal.set(to);
    motion.height.set(to);
    return { top: box.pageY, delta: to - from, from, shift };
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- lists this shell's hold with the transcript, which draws it after the end marker
  useEffect(() => register?.(motion, reflowRow), [register, motion, reflowRow]);
  const chatSettled = end?.settled;
  const relayout = end?.relayout;
  // Once the chat has settled, a row that laid out free holds its height, so its changes spring.
  useAnimatedReaction(
    () => chatSettled?.get() === true,
    (settled) => {
      if (!settled || motion.height.get() !== NOT_MEASURED) return;
      const box = measure(contentRef);
      if (box === null) return;
      const height = pixelCeil(box.height);
      content.set(height);
      goal.set(height);
      motion.height.set(height);
    },
  );

  const fadeTo = (fade: number, wait: number) => {
    "worklet";
    const timing = withTiming(fade, {
      duration: reduced ? MATTER_REDUCED_FADE_MS : fade === 1 ? FADE_IN_MS : FADE_OUT_MS,
      easing: Easing.out(Easing.quad),
      reduceMotion: ReduceMotion.Never,
    });
    shown.set(wait > 0 ? withDelay(wait, timing, ReduceMotion.Never) : timing);
  };

  // A new width rewraps every row in one layout pass, which the list's anchor follows in the same
  // commit: a shell holding its height would clip the rewrapped rows and spring to them after.
  useAnimatedReaction(
    () => relayout?.get() ?? 0,
    (now, before) => {
      if (before === null || now === before || target.get() === 0) return;
      if (motion.height.get() === NOT_MEASURED) return;
      generation.set(generation.get() + 1);
      if (end !== null) end.roomGoal.set(end.roomGoal.get() - queuedClaim.get());
      queuedClaim.set(0);
      goal.set(content.get());
      motion.held.set(0);
      motion.height.set(NOT_MEASURED);
    },
  );

  // The clip bottom follows the interpolated height. Counter-translate its contents by
  // the hidden portion so the first line stays on the row and the glyphs never scale.
  const slide = tails?.remaining;
  const hiddenBySlide = useDerivedValue(() => shift.get().hidden * (slide?.get() ?? 0));
  const rise = useDerivedValue(() => (shift.get().y - shift.get().hidden) * (slide?.get() ?? 0));
  const move = useAnimatedStyle(() => ({ transform: [{ translateY: rise.get() }] }));
  const reveal = useAnimatedStyle(() => ({ transform: [{ translateY: hiddenBySlide.get() }] }));

  const settle = (natural: number, isOpen: boolean) => {
    "worklet";
    const to = isOpen ? natural : 0;
    const fade = isOpen ? 1 : 0;
    // Content appearing fades in as its spring starts, once this frame's leaving rows have faded
    // most of the way: a reply its fold makes way for lands where the steps were, and the two
    // would otherwise show stacked.
    const handsOff = isOpen && !reduced && end !== null && shown.get() === 0;
    if (shown.get() !== fade && !handsOff) {
      if (!isOpen && end !== null) end.leavingUntil.set(Date.now() + HANDOFF_MS);
      fadeTo(fade, 0);
    }
    if (goal.get() === to) return;
    goal.set(to);
    if (end !== null) end.layoutVersion.set(end.layoutVersion.get() + 1);
    // Settling again before the last spring started replaces it (a reply that measures again as
    // it lays out): the room that one claimed goes back.
    generation.set(generation.get() + 1);
    if (end !== null) end.roomGoal.set(end.roomGoal.get() - queuedClaim.get());
    queuedClaim.set(0);
    const from = motion.height.get();
    // While a chat opens, its rows lay out free and follow their content as it settles.
    if (from === NOT_MEASURED && isOpen && end !== null && !end.settled.get()) return;
    if (from === NOT_MEASURED || end === null) {
      if (end === null) motion.height.set(to);
      else snapShell(motion, end, to);
      if (!isOpen && onClosed) runOnJS(onClosed)();
      return;
    }
    if (reduced) {
      holdForShrink(motion, end, from, to);
      // The fade plays first; the height then takes its size in one step.
      motion.height.set(
        withDelay(
          isOpen ? 0 : MATTER_REDUCED_FADE_MS,
          withTiming(to, { duration: 0, reduceMotion: ReduceMotion.Never }, (finished) => {
            if (!finished) return;
            releaseHold(motion, end);
            if (!isOpen && onClosed) runOnJS(onClosed)();
          }),
          ReduceMotion.Never,
        ),
      );
      return;
    }
    // A shrink claims its room now, so a growth starting beside it next frame (the reply its fold
    // makes way for) finds the room before either moves.
    const claimed = to < from ? roomShare(end, motion, from, to, leavesRoom) : 0;
    const turn = generation.get();
    queuedClaim.set(claimed * (from - to));
    end.roomGoal.set(end.roomGoal.get() + queuedClaim.get());
    inFrame(() => {
      if (generation.get() !== turn) return;
      springs.set(springs.get() + 1);
      if (handsOff) fadeTo(1, Math.max(0, end.leavingUntil.get() - Date.now()));
      queuedClaim.set(0);
      // Read as the spring starts: a spring it takes over from has moved on a frame since.
      const start = motion.height.get();
      const share = to < from ? claimed : roomShare(end, motion, start, to, leavesRoom);
      if (share === 0) holdForShrink(motion, end, start, to);
      else if (to > start) end.roomGoal.set(end.roomGoal.get() + share * (start - to));
      const grows = isOpen && to > start;
      if (grows) end.revealing.set(end.revealing.get() + 1);
      const done = (finished?: boolean) => {
        if (grows) end.revealing.set(Math.max(0, end.revealing.get() - 1));
        if (!finished) return;
        end.layoutVersion.set(end.layoutVersion.get() + 1);
        releaseHold(motion, end);
        if (!isOpen && onClosed) runOnJS(onClosed)();
      };
      motion.height.set(
        withSteadyClock(
          withSpring(to, SHELL_SPRING, done),
          share > 0 ? roomFollower(end, share, to) : undefined,
          SHELL_STEP,
        ),
      );
    });
  };

  const remeasure: ChatShellSwap["remeasure"] = (gate, index) => {
    "worklet";
    const box = measure(contentRef);
    if (box !== null) {
      const measured = pixelCeil(box.height);
      if (measured !== content.get()) {
        content.set(measured);
        settle(measured, target.get() === 1);
      }
    }
    // Queued after the spring's own start, so both land in one frame.
    inFrame(() => {
      if (gate.get() < index) gate.set(index);
    });
  };

  // Mounting or closing, the shell reads its content's committed layout on the UI thread with the
  // rest of its commit, not a layout event later: rows that change in one commit (a fold shutting
  // as the reply arrives) start their springs in the same frame, so the rows above move one way.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- starts the native height's spring from the commit's layout
  useLayoutEffect(() => {
    afterCommitMount(() =>
      runOnUI((isOpen: boolean) => {
        "worklet";
        const changed = target.get() !== (isOpen ? 1 : 0);
        target.set(isOpen ? 1 : 0);
        if (content.get() === NOT_MEASURED) {
          const box = measure(contentRef);
          if (box === null) return;
          content.set(pixelCeil(box.height));
        } else if (!changed) {
          return;
        }
        settle(content.get(), isOpen);
      })(open),
    );
  }, [open, content, target, contentRef, settle]);

  const handleLayout = (event: LayoutChangeEvent) => {
    // Free rows measure their final height together when the rewrap settles.
    if (end !== null && isRelaying(end)) return;
    const natural = pixelCeil(event.nativeEvent.layout.height);
    const start = () =>
      runOnUI((measured: number) => {
        "worklet";
        if (measured === content.get()) return;
        content.set(measured);
        settle(measured, target.get() === 1);
      })(natural);
    if (!firstLayout.current) {
      start();
      return;
    }
    // A layout event can beat the commit's starts; the first one waits for them, so a reply
    // arriving as its group folds grows in the frame the fold shuts.
    afterCommitMount(() => {
      firstLayout.current = false;
      start();
    });
  };

  const clip = useAnimatedStyle(() => {
    const height = motion.height.get();
    return {
      height: height === NOT_MEASURED ? ("auto" as const) : Math.max(0, height),
      opacity: shown.get(),
    };
  });
  const edge = useAnimatedStyle(() => {
    const height = motion.height.get();
    const hidden = height === NOT_MEASURED ? 0 : content.get() - height + hiddenBySlide.get();
    return { opacity: Math.min(1, Math.max(0, hidden / SOFT_EDGE)) };
  });
  const page = useChatGround().rgb;
  // Inside a clip shorter than itself the content would be laid out squashed, so once the clip
  // has a height of its own the content lays out free of it, in the same frame.
  const free = useAnimatedStyle(() =>
    motion.height.get() === NOT_MEASURED
      ? { position: "relative" }
      : { position: "absolute", top: 0, left: 0, right: 0 },
  );
  return (
    <Animated.View collapsable={false} style={props.style}>
      <Animated.View collapsable={false} style={[styles.clip, clip, move]}>
        <Animated.View ref={contentRef} style={[free, reveal]} onLayout={handleLayout}>
          <ChatShellSwapContext value={{ remeasure, springs }}>
            {props.children}
          </ChatShellSwapContext>
        </Animated.View>
        <Animated.View
          pointerEvents="none"
          style={[
            styles.edge,
            {
              experimental_backgroundImage: `linear-gradient(to bottom, rgba(${page}, 0), rgb(${page}))`,
            },
            edge,
          ]}
        />
      </Animated.View>
    </Animated.View>
  );
}

/**
 * What a fold shows while open. Opening, it joins the row and fades in as the row's shell springs
 * open over it. Closing, it leaves the row's layout where it stood and fades while the shell
 * springs shut over it, so the fade and the fold play together.
 */
export function ChatFoldBody(props: { readonly open: boolean; readonly children: ReactNode }) {
  const { reduced } = useMatterMotion();
  const { open } = props;
  const [mounted, setMounted] = useState(open);
  const [top, setTop] = useState(0);
  if (open && !mounted) setMounted(true);
  const shown = useSharedValue(open ? 1 : 0);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drives the fold's native fade; it unmounts once faded out
  useEffect(() => {
    if (!mounted) return;
    shown.value = withTiming(
      open ? 1 : 0,
      {
        duration: reduced ? MATTER_REDUCED_FADE_MS : open ? FADE_IN_MS : FADE_OUT_MS,
        reduceMotion: ReduceMotion.Never,
      },
      (finished) => {
        if (finished && !open) runOnJS(setMounted)(false);
      },
    );
  }, [open, mounted, reduced, shown, setMounted]);
  const style = useAnimatedStyle(() => ({ opacity: shown.value }));
  if (!mounted) return null;
  return (
    <Animated.View
      style={[style, open ? null : [styles.leaving, { top }]]}
      onLayout={open ? (event) => setTop(event.nativeEvent.layout.y) : undefined}
    >
      {props.children}
    </Animated.View>
  );
}

const SWAP_IN_DELAY_MS = 60;
const SWAP_IN_MS = 220;
const SWAP_OUT_MS = 140;
const SWAP_IN_REDUCED = FadeIn.duration(MATTER_REDUCED_FADE_MS).reduceMotion(ReduceMotion.Never);
const SWAP_OUT_REDUCED = FadeOut.duration(MATTER_REDUCED_FADE_MS).reduceMotion(ReduceMotion.Never);

/** Opens a swap's fades: its own gate, or the first spring its shell starts after the swap. */
interface SwapGate {
  readonly gate: SharedValue<number>;
  readonly springs: SharedValue<number> | null;
  /** The swap the shell's springs answer to, and the spring count when it committed. */
  readonly armed: SharedValue<number>;
  readonly base: SharedValue<number>;
}

function swapOpen(swap: SwapGate, index: number): boolean {
  "worklet";
  if (swap.gate.get() >= index) return true;
  return swap.springs !== null && swap.armed.get() >= index && swap.springs.get() > swap.base.get();
}

interface GatedFade extends AnimationObject {
  startAt: number;
  frames: number;
}

/**
 * An opacity fade that holds until `gate` reaches `index`, then plays after `delay` on wall-clock
 * time, so it never runs ahead of the shell's spring and leaves the old height empty. `open` starts
 * that spring from the fade's first frame on the UI thread, so a stalled JS thread can't hold it.
 */
function gatedFade(
  gate: SwapGate,
  index: number,
  from: number,
  to: number,
  delay: number,
  duration: number,
  open: (() => void) | null,
): number {
  "worklet";
  return defineAnimation<GatedFade>(from, () => {
    "worklet";
    const spec = { from, to, delay, duration, open, isOpen: () => swapOpen(gate, index) };
    const fade: GatedFade = {
      current: from,
      startAt: -1,
      frames: 0,
      onStart: (state) => {
        state.current = from;
        state.startAt = -1;
        state.frames = 0;
      },
      onFrame: (state, now) => swapFadeFrame(state as SwapFadeState, now, spec),
    } as GatedFade;
    return fade;
  }) as unknown as number;
}

/**
 * Cross-fades `children` when `swapKey` changes (a request answered). The leaving content keeps
 * its place while it fades; the row's shell springs to the new content's height around both, and
 * the fades start in the frame that spring does, so a stall never leaves the old height empty.
 */
export function ChatSwap(props: { readonly swapKey: string; readonly children: ReactNode }) {
  const { reduced } = useMatterMotion();
  const shell = use(ChatShellSwapContext);
  const gate = useSharedValue(0);
  const armed = useSharedValue(0);
  const base = useSharedValue(0);
  const springs = shell?.springs ?? null;
  const swapGate: SwapGate = { gate, springs, armed, base };
  const [swap, setSwap] = useState({ key: props.swapKey, index: 0 });
  if (swap.key !== props.swapKey) setSwap({ key: props.swapKey, index: swap.index + 1 });
  const { index } = swap;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- starts the shell's spring from the swap's committed layout, which opens the fades' gate
  useLayoutEffect(() => {
    if (index === 0) return;
    // Armed at commit, ahead of the layout event that may start the shell's spring first.
    runOnUI(() => {
      "worklet";
      if (springs !== null) base.set(springs.get());
      armed.set(index);
    })();
    afterCommitMount(() =>
      runOnUI(() => {
        "worklet";
        if (shell !== null) shell.remeasure(gate, index);
        else if (gate.get() < index) gate.set(index);
      })(),
    );
  }, [index, shell, springs, gate, armed, base]);
  // Leaving with its row (the chat closing), the content fades at once: no swap opens its gate.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- opens the native fade's gate as the swap unmounts
  useLayoutEffect(() => () => gate.set(Number.MAX_SAFE_INTEGER), [gate]);
  // The arriving content's view has mounted by its fade's first frame, so the shell can measure it
  // there and start its spring with the fades.
  const open =
    shell === null
      ? null
      : () => {
          "worklet";
          shell.remeasure(gate, index);
        };
  const entering: EntryExitAnimationFunction = () => {
    "worklet";
    return {
      initialValues: { opacity: 0 },
      animations: {
        opacity: gatedFade(swapGate, index, 0, 1, SWAP_IN_DELAY_MS, SWAP_IN_MS, open),
      },
    };
  };
  // The leaving content waits for the swap after its own: the gate it fades on opens then.
  const exiting: EntryExitAnimationFunction = () => {
    "worklet";
    return {
      initialValues: { opacity: 1 },
      animations: { opacity: gatedFade(swapGate, index + 1, 1, 0, 0, SWAP_OUT_MS, null) },
    };
  };
  return (
    <View>
      <Animated.View
        key={props.swapKey}
        {...(index > 0 ? { entering: reduced ? SWAP_IN_REDUCED : entering } : {})}
        exiting={reduced ? SWAP_OUT_REDUCED : exiting}
      >
        {props.children}
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  clip: { overflow: "hidden" },
  edge: { position: "absolute", left: 0, right: 0, bottom: 0, height: SOFT_EDGE },
  leaving: { position: "absolute", left: 0, right: 0 },
});
