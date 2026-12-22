import {
  chatScroll,
  initialChatScroll,
  type ChatScrollEvent,
  type ChatScrollState,
} from "@t3tools/client-runtime/matter/chat-scroll";
import { useLayoutEffect, useRef, useState, type RefObject } from "react";
import { useReanimatedKeyboardAnimation } from "react-native-keyboard-controller";
import { runOnJS, useAnimatedReaction } from "react-native-reanimated";
import { useStableCallback } from "../../lib/useStableCallback";
import { useAppActive } from "../../lib/appState";
import { useSendToTopSetting } from "../matter/app/chat/sendToTopStore";
import {
  replyKind,
  scrollArrival,
  unreadRow,
  type ScrollRows,
} from "../matter/app/chat/chatScrollRows";
import type { ThreadFeedProps } from "./ThreadFeed";
import type { GroupedThreadFeedRow } from "./pending-thread-feed";

export type FeedScrollCommand = (event: "input" | "latest") => void;
type Anchor = { key: string; top: number };
type Snapshot = { state: ChatScrollState; anchor: Anchor | null; rows: ScrollRows | null };
const memory = new Map<string, Snapshot>();

export function useFeedScroll(
  props: ThreadFeedProps,
  options: {
    rows: readonly GroupedThreadFeedRow[];
    key: string;
    top: number;
    header: RefObject<number>;
    native: boolean;
    ready: boolean;
    reduced: boolean;
    focused: boolean;
    queued: readonly string[];
  },
) {
  const {
    listRef,
    contentInsetEndAdjustment,
    keyboardOffset,
    scrollCommand: scrollCommandRef,
    onPill,
  } = props;
  const { key, rows, ready, header, top, native, focused, reduced, queued } = options;
  const active = useAppActive();
  const { loaded, value: enabled } = useSendToTopSetting();
  const [saved] = useState<Snapshot>(
    () => memory.get(key) ?? { state: initialChatScroll(), anchor: null, rows: null },
  );
  const session = useRef({ ...saved });
  const [room, setRoom] = useState(saved.state.room);
  const restored = useRef(!!saved.rows);
  const applied = useRef(0);
  const pending = useRef<ChatScrollEvent>("layout");
  const unread = useRef<string | null>(null);
  const frame = useRef<number | null>(null);
  const dragging = useRef(false);
  const ignoreMomentum = useRef(false);
  const resume = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const bottom = useRef(props.contentBottomInset ?? 0);
  const keyboard = useReanimatedKeyboardAnimation();
  const user = rows.findLast((row) => row.type === "message" && row.message.role === "user");
  const tail = rows.at(-1);
  const answer = tail?.type === "message" && tail.message.role === "assistant" ? tail : null;
  const projected = answer?.message.projectedItem?.item;
  const phase = projected?.type === "assistant_message" ? projected.phase : null;
  const readRow = (row: GroupedThreadFeedRow): ScrollRows["rows"][number] => {
    if (row.type !== "message" || row.message.role !== "assistant")
      return { id: row.id, kind: row === user ? "user" : "work" };
    const item = row.message.projectedItem?.item;
    return {
      id: row.id,
      kind: replyKind(item?.type === "assistant_message" ? item.phase : null),
    };
  };
  const current: ScrollRows = {
    user: user?.id ?? null,
    local: user?.type === "message" && !!user.pendingMessage,
    queued,
    answer: answer?.id ?? null,
    rows: rows.map(readRow),
    kind: answer ? replyKind(phase) : "work",
    revision: (tail?.id ?? "") + ":" + (answer?.message.text.length ?? 0),
  };
  const advanceRef = useRef<(() => void) | null>(null);
  const schedule = useStableCallback(() => {
    if (frame.current !== null) return;
    frame.current = requestAnimationFrame(() => {
      frame.current = null;
      advanceRef.current?.();
    });
  });
  const update = useStableCallback(
    (intent?: "input" | "scroll" | "latest" | "reflow" | "jump", y?: number) => {
      const list = listRef.current;
      if (!list || !ready || !loaded || ((!active || !focused) && pending.current !== "finish"))
        return;
      if (intent === "latest") {
        dragging.current = false;
        ignoreMomentum.current = true;
        list.cancelScroll();
      }
      const metrics = list.getState();
      if (metrics.dataKey !== key || !metrics.scrollLength) return;
      const inset = native ? top : 0;
      const base = header.current + 12 + inset;
      const position = (id: string | null) => (id ? metrics.positionByKey(id) : undefined);
      const event =
        intent === "reflow"
          ? pending.current
          : intent === "jump"
            ? "input"
            : (intent ?? pending.current);
      const id = event === "unread" ? unread.current : current.user;
      const row = position(id);
      const size = id ? metrics.sizes.get(id) : undefined;
      const message =
        id && row !== undefined && size !== undefined
          ? // An unread answer opens at its first line, however tall it is.
            { id, top: row + base - top, height: id === current.user ? size : 0 }
          : undefined;
      if (!message && id && ["send", "dequeue", "remote", "open", "unread"].includes(event)) return;
      const anchor = session.current.anchor;
      const nextAnchor = position(anchor?.key ?? null);
      const reply = position(current.answer);
      const before = session.current.state;
      const viewport = metrics.scrollLength - top - bottom.current;
      const anchorDelta =
        intent === "reflow" && y !== undefined && before.mode !== "LIFTING"
          ? y + inset - before.top
          : anchor && nextAnchor !== undefined
            ? nextAnchor - anchor.top
            : 0;
      const next = chatScroll(
        before,
        {
          now: Date.now(),
          top: (y ?? metrics.scroll) + inset,
          viewport,
          end: metrics.contentLength + inset - applied.current - bottom.current - top,
          message,
          kind: current.kind,
          answerTop: reply === undefined ? undefined : reply + base - top,
          anchorDelta,
          mountedRoom: applied.current,
          queuedIds: queued,
          working: props.activeWorkStartedAt !== null || props.runlessWorkActive,
          needsInput: props.awaitingUser,
          enabled,
          reducedMotion: reduced || !active || !focused,
        },
        event,
      );
      if (!intent || (pending.current !== "dequeue" && pending.current !== "remote"))
        pending.current = "layout";
      if (
        next.mode === "FOLLOW" &&
        next.quietUntil > Date.now() &&
        next.quietUntil !== before.quietUntil
      ) {
        clearTimeout(resume.current);
        resume.current = setTimeout(schedule, next.quietUntil - Date.now() + 1);
      }
      session.current.state = next;
      const first = rows[metrics.start];
      const firstTop = first && position(first.id);
      if (first && firstTop !== undefined)
        session.current.anchor = { key: first.id, top: firstTop };
      if (next.pill !== before.pill || event === "restore") onPill(next.pill);
      if (Math.abs(next.room - room) > 0.5) setRoom(next.room);
      if (
        next.room <= applied.current + 0.5 &&
        (Math.abs(anchorDelta) > 0.5 ||
          (!dragging.current && intent !== "input" && intent !== "scroll")) &&
        (intent === "latest" || Math.abs(next.top - inset - metrics.scroll) > 0.5)
      ) {
        void list.scrollToOffset({ offset: next.top - inset, animated: false });
      }
      if (next.mode === "LIFTING" && next.lift?.start !== null) schedule();
    },
  );
  const resize = useStableCallback((height: number) => {
    bottom.current = height;
    schedule();
  });
  useAnimatedReaction(
    () =>
      contentInsetEndAdjustment.get() +
      Math.max(0, -keyboard.height.get() - keyboardOffset * keyboard.progress.get()),
    (height, last) => {
      if (height !== last) runOnJS(resize)(height);
    },
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- synchronize committed virtual rows and the native list's current measurements
  useLayoutEffect(() => {
    if (!ready || !loaded) return;
    if (!active || !focused) {
      if (session.current.state.mode === "LIFTING") {
        pending.current = "finish";
        update();
      }
      return;
    }
    const action =
      restored.current && session.current.state.mode !== "FOLLOW"
        ? "restore"
        : scrollArrival(session.current.rows, current, restored.current, key);
    if (action !== "layout") pending.current = action;
    if (action === "unread" && session.current.rows)
      unread.current = unreadRow(session.current.rows, current);
    restored.current = false;
    session.current.rows = current;
    update();
  }, [current, ready, loaded, update, active, focused, key]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- attach the native feed's controls and detach its pending frame on navigation
  useLayoutEffect(() => {
    advanceRef.current = update;
    scrollCommandRef.current = update;
    return () => {
      scrollCommandRef.current = null;
      clearTimeout(resume.current);
      if (frame.current !== null) cancelAnimationFrame(frame.current);
      frame.current = null;
      if (session.current.rows) {
        memory.delete(key);
        memory.set(key, session.current);
        if (memory.size > 100) memory.delete(memory.keys().next().value!);
      }
    };
  }, [key, update, scrollCommandRef]);
  return {
    room,
    user: current.user,
    schedule,
    update,
    dragging,
    beginDrag: () => {
      ignoreMomentum.current = false;
      dragging.current = true;
    },
    beginMomentum: () => {
      if (!ignoreMomentum.current) dragging.current = true;
    },
    setDragging: (value: boolean) => {
      dragging.current = value;
    },
    setApplied: (value: number) => {
      applied.current = value;
      schedule();
    },
  };
}
