import {
  chatScroll,
  chatScrollTuning,
  initialChatScroll,
  parseStoredSendToTop,
  SEND_TO_TOP_STORAGE_KEY,
  unreadChatRow,
  type ChatScrollEvent,
  type ChatScrollFrame,
  type ChatScrollReadRow,
  type ChatScrollState,
} from "@t3tools/client-runtime/matter/chat-scroll";
import type { ThreadFeedEntry } from "@t3tools/client-runtime/work-log/thread-feed";
import type { ChatMetrics, ChatPosition, KeyboardInsetView } from "app-t3uikit";
import type { MessageResolver } from "../../i18n/messages.ts";
import { msg } from "gt-i18n";

import { type ChatScrollSignal } from "./chatScrollSignals.ts";

export function decodeScrollToNewMessages(raw: string | null | undefined): boolean {
  return parseStoredSendToTop(raw ?? null);
}

export function encodeScrollToNewMessages(value: boolean): string {
  return JSON.stringify({ [SEND_TO_TOP_STORAGE_KEY]: value });
}

export type NitroAssistantPhase = "commentary" | "partial_answer" | "final_answer" | undefined;

export function isPendingInlineAgentRequestEntry(entry: ThreadFeedEntry): boolean {
  if (entry.type !== "activity-group") return false;
  for (const activity of entry.activities) {
    const { item, visibility } = activity.projectedItem;
    if (visibility !== "local") continue;
    if (item.type === "secret_request" && item.secretStatus === "pending") return true;
    if (item.type === "feedback_request" && item.feedbackStatus === "pending") return true;
    if (item.type === "handoff_request" && item.handoffStatus === "pending") return true;
    if (item.type === "link_request" && item.linkStatus === "pending") return true;
  }
  return false;
}

export function assistantPhaseOfEntry(entry: ThreadFeedEntry): NitroAssistantPhase {
  if (entry.type !== "message" || entry.message.role !== "assistant") return undefined;
  const projected = entry.message.projectedItem?.item;
  if (projected?.type !== "assistant_message") return undefined;
  return projected.phase;
}

interface Timeline {
  keys: string[];
  revision: number;
  user: number;
  answer: number;
  /** What each key's row is; only the prompt at `user` counts as one. */
  kinds: readonly ChatScrollReadRow["kind"][];
  card: number;
  kind: ChatScrollFrame["kind"];
  working: boolean;
  needsInput: boolean;
  enabled: boolean;
  openAtLastUserMessage: boolean;
  m: MessageResolver;
}

interface SavedPosition {
  state: ChatScrollState;
  keys: readonly string[];
  revision: number;
  visibleKey: string | undefined;
  visibleTop: number;
}

const saved = new Map<string, SavedPosition>();

function label(pill: ChatScrollState["pill"], m: MessageResolver) {
  switch (pill) {
    case "input":
      return m(msg("Needs your input"));
    case "new":
      return m(msg("New message"));
    case "working":
      return m(msg("Working"));
    case "latest":
      return m(msg("Jump to latest"));
    case null:
      return "";
  }
}

export class NitroChatScrollSession {
  private host: KeyboardInsetView | null = null;
  private timeline?: Timeline;
  private state: ChatScrollState;
  private visibleKey: string | undefined;
  private visibleTop: number;
  private readonly dispatched = new Map<string, "send" | "dequeue" | "layout">();
  private pending: ChatScrollEvent = "layout";
  private opening = true;
  private anchor = -1;
  /** The row measured as the message: the prompt, or what a reopened chat opens at. */
  private message = -1;
  private unread: string | null = null;
  private seekingCard = false;
  private jumpTo: string | null = null;

  streamRevision(revision: number) {
    if (!this.timeline) return;
    this.timeline.revision = revision;
    const previous = saved.get(this.pane);
    if (previous?.state === this.state) previous.revision = revision;
  }

  constructor(
    private readonly pane: string,
    private readonly fromComposer: boolean,
  ) {
    const previous = saved.get(pane);
    this.state = previous?.state ?? initialChatScroll();
    this.visibleKey = previous?.visibleKey;
    this.visibleTop = previous?.visibleTop ?? 0;
  }

  bind = (host: KeyboardInsetView | null) => {
    this.host = host;
    if (!host) return;
    host.setChatController(this.measure);
    this.request();
    return () => {
      host.setChatController(undefined);
      this.host = null;
    };
  };

  private request() {
    const rows = this.timeline;
    if (!rows) return;
    this.anchor = this.visibleKey === undefined ? -1 : rows.keys.indexOf(this.visibleKey);
    const target = this.opening && !this.fromComposer ? this.unreadRow(rows) : null;
    this.unread = target;
    const jump = this.jumpTo === null ? -1 : rows.keys.indexOf(this.jumpTo);
    this.message =
      jump >= 0
        ? jump
        : target === null || target === "end"
          ? rows.user
          : rows.keys.indexOf(target);
    this.host?.measureChat(rows.keys.length, this.message, rows.answer, rows.card, this.anchor);
  }

  private changed(rows: Timeline, before: SavedPosition) {
    return before.keys.at(-1) !== rows.keys.at(-1) || rows.revision > before.revision;
  }

  private unreadRow(rows: Timeline) {
    const before = saved.get(this.pane);
    if (before?.state.mode !== "FOLLOW" || !this.changed(rows, before)) return null;
    const tail = rows.keys.at(-1);
    const row = unreadChatRow(
      rows.keys.map((id, index) => ({ id, kind: rows.kinds[index]! })),
      new Set(before.keys),
      ({ id }) => id === tail && id === before.keys.at(-1),
    );
    return row === null || row === "end" ? row : row.id;
  }

  signal = (signal: ChatScrollSignal) => {
    if (signal.kind === "send" || signal.kind === "queue") {
      this.dispatched.set(signal.messageId, signal.kind === "send" ? "send" : "dequeue");
      if (signal.kind === "send") return;
    }
    if (signal.kind === "failed") this.dispatched.delete(signal.messageId);
    if (
      signal.kind === "failed" &&
      this.state.messageId !== signal.messageId &&
      this.timeline?.keys[this.timeline.user] !== signal.messageId
    )
      return;
    if (signal.kind === "finish" && this.state.mode !== "LIFTING") return;
    this.pending = signal.kind;
    this.request();
  };

  /** Shows a row from its top once it is listed, and leaves it there as if the reader had scrolled. */
  jump(key: string) {
    this.jumpTo = key;
    this.request();
  }

  update(rows: Timeline) {
    const previous = this.timeline;
    this.timeline = rows;
    const user = rows.keys[rows.user];
    if (user && user !== previous?.keys[previous.user]) {
      const local = this.dispatched.get(user);
      if (local) {
        this.pending = local;
        this.dispatched.delete(user);
      } else if (
        !this.opening &&
        previous &&
        previous.user >= 0 &&
        rows.keys.includes(previous.keys[previous.user]!)
      )
        this.pending = "remote";
    }
    this.request();
  }

  measure = (metrics: ChatMetrics): ChatPosition => {
    const rows = this.timeline!;
    const { top, viewport, event, userTop, userHeight, anchorTop, selected } = metrics;
    // Detached RecyclerView rows cannot establish proximity to the end.
    const end = metrics.endKnown
      ? metrics.end
      : Math.max(metrics.end, top + viewport + chatScrollTuning.pill + 1);
    const id = rows.keys[this.message];
    let action = this.pending;
    if (this.opening && action === "layout" && this.unread === "end") action = "latest";
    if (this.opening && id && action === "layout") {
      const previous = saved.get(this.pane);
      if (this.fromComposer && id) action = "open";
      else if (previous) {
        if (this.unread) action = "unread";
        else if (previous.state.mode !== "FOLLOW" || !this.changed(rows, previous))
          action = "restore";
      } else if (rows.openAtLastUserMessage && id) action = "open";
    }
    const jumps = event === "layout" && !selected && this.jumpTo !== null && id === this.jumpTo;
    if (jumps) action = "input";
    const reader = event === "input" || event === "scroll";
    const queueBeforeInput = reader && action === "queue";
    if (reader || event === "latest") {
      action = event;
      // A send whose row has not arrived must not lift against a newer move.
      for (const [key, kind] of this.dispatched)
        if (kind === "send") this.dispatched.set(key, "layout");
    }
    // RecyclerView only attaches visible cells. Bring a distant target into its layout
    // before asking the controller to compute a lift from the measured box.
    const now = Date.now();
    const seekCard =
      action === "layout" &&
      this.state.mode !== "FREE" &&
      now >= this.state.quietUntil &&
      rows.card >= 0 &&
      metrics.cardHeight <= 0;
    const seek = selected
      ? -1
      : jumps
        ? userHeight <= 0
          ? this.message
          : -1
        : seekCard
          ? rows.card
          : action === "restore" && this.anchor >= 0 && anchorTop < 0
            ? this.anchor
            : id &&
                userHeight <= 0 &&
                rows.enabled &&
                (action === "open" ||
                  action === "unread" ||
                  action === "send" ||
                  action === "retry" ||
                  (action === "dequeue" && !this.state.movedQueues.includes(id)))
              ? this.message
              : -1;
    if (seek >= 0) {
      this.seekingCard = seekCard;
      return {
        top,
        room: this.state.room,
        label: "",
        animating: false,
        following: false,
        seekIndex: seek,
      };
    }
    if (id || reader || action === "latest") this.opening = false;
    if (jumps || event === "input" || event === "latest") this.jumpTo = null;
    this.pending = "layout";
    const delta =
      reader || selected || jumps
        ? 0
        : this.seekingCard
          ? top - this.state.top
          : this.anchor >= 0 && anchorTop >= 0
            ? anchorTop - this.visibleTop + metrics.lineDelta
            : 0;
    this.seekingCard = false;
    const frame: ChatScrollFrame = {
      now,
      queuedIds: Array.from(this.dispatched)
        .filter(([, event]) => event === "dequeue")
        .map(([key]) => key),
      selected,
      viewport,
      top: jumps ? userTop : top,
      end,
      anchorDelta: delta,
      message:
        id && userHeight > 0
          ? // An unread answer opens at its first line, however tall it is.
            { id, top: userTop, height: this.message === rows.user ? userHeight : 0 }
          : undefined,
      answerTop: metrics.answerTop >= 0 ? metrics.answerTop : undefined,
      card:
        metrics.cardHeight > 0 ? { top: metrics.cardTop, height: metrics.cardHeight } : undefined,
      working: rows.working,
      needsInput: rows.needsInput,
      enabled: rows.enabled,
      reducedMotion: metrics.reducedMotion,
      kind: rows.kind,
    };
    if (queueBeforeInput) this.state = chatScroll(this.state, frame, "queue");
    const previous =
      action === "remote" && !frame.message ? { ...this.state, mode: "FREE" as const } : this.state;
    this.state = chatScroll(previous, frame, action);
    this.anchor = metrics.visibleIndex;
    this.visibleKey = rows.keys[this.anchor];
    this.visibleTop = metrics.visibleTop;
    if (!this.opening && rows.keys.length) {
      if (saved.size >= 64 && !saved.has(this.pane)) saved.delete(saved.keys().next().value!);
      saved.set(this.pane, {
        state: this.state,
        keys: rows.keys,
        revision: rows.revision,
        visibleKey: this.visibleKey,
        visibleTop: this.visibleTop,
      });
    }
    return {
      top: this.state.top,
      room: this.state.room,
      label: label(this.state.pill, rows.m),
      animating: this.state.mode === "LIFTING",
      following: !selected && this.state.mode === "FOLLOW" && this.state.top >= end - viewport,
      seekIndex: -1,
    };
  };
}
