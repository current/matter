export const chatScrollTuning = {
  peek: 139,
  share: 1 / 4,
  replyRoom: 120,
  duration: 200,
  /** How many pages a sent message glides from; from further off the glide would only be a blur. */
  glidePages: 3,
  proseOverflow: 80,
  pill: 40,
  /** Once up, the pill stays until this close to the end, so it never flickers at its threshold. */
  pillLeave: 32,
  bottom: 8,
  underCard: 80,
  /** A card this much taller than its page slips its heading under the bar to keep its buttons free. */
  cardSlip: 40,
  /** With more of a card than this in view, the pill would say what it says and lie on its buttons. */
  cardShown: 64,
  remote: 300,
  quietMs: 1000,
} as const;

export const SEND_TO_TOP_STORAGE_KEY = "mattr:chat-send-to-top:v1";
export const DEFAULT_SEND_TO_TOP = true;

export function parseStoredSendToTop(raw: string | null): boolean {
  try {
    const stored: unknown = raw === null ? null : JSON.parse(raw);
    if (stored && typeof stored === "object" && SEND_TO_TOP_STORAGE_KEY in stored) {
      const choice = stored[SEND_TO_TOP_STORAGE_KEY];
      if (typeof choice === "boolean") return choice;
    }
    return typeof stored === "boolean" ? stored : DEFAULT_SEND_TO_TOP;
  } catch {
    return DEFAULT_SEND_TO_TOP;
  }
}

type Box = { top: number; height: number };

// Positions are in content coordinates. The spacer is never part of end.
export type ChatScrollFrame = {
  now: number;
  viewport: number;
  /** Native views commit the spacer asynchronously. Omit when the adapter writes it synchronously. */
  mountedRoom?: number | undefined;
  /** How long a sent message takes to rise, on `chatLiftEase`; the shared 200 ms ease-out when absent. */
  liftMs?: number | undefined;
  /** Reserve space during synchronous layout, then start the clock on the first paint. */
  deferLift?: boolean | undefined;
  queuedIds?: readonly string[] | undefined;
  end: number;
  top: number;
  message?: (Box & { id: string }) | undefined;
  answerTop?: number | undefined;
  kind?: "work" | "answer" | "prose" | undefined;
  /** The message joined the running turn, so its work goes on below it and nothing starts over. */
  steered?: boolean | undefined;
  /** The message is the reader's own spoken words, which a waiting card keeps from being sent. */
  said?: boolean | undefined;
  working?: boolean | undefined;
  selected?: boolean | undefined;
  needsInput?: boolean | undefined;
  reducedMotion?: boolean | undefined;
  enabled?: boolean | undefined;
  anchorDelta?: number | undefined;
  card?: Box | undefined;
  /** The reader types in that card, so its field and buttons matter more than its first line. */
  typing?: boolean | undefined;
  /** How much of the end is room that folded steps left for the turn's next rows. */
  kept?: number | undefined;
  /** What stands over the end, where a line or a notice that leaves it must not bring the page down. */
  dock?: number | undefined;
  /** How much of the dock is folding away: a message rises to where it rests without it. */
  leaving?: number | undefined;
  /** Where the rows of bots at work start, which never push the sent message off the top. */
  typingTop?: number | undefined;
};

export type ChatScrollEvent =
  | "layout"
  | "send"
  | "open"
  | "retry"
  | "queue"
  | "dequeue"
  | "remote"
  | "failed"
  /** The server queued the held message, so it left the chat for the Queued line. */
  | "withdrawn"
  | "input"
  | "scroll"
  | "latest"
  | "finish"
  | "restore"
  | "unread";

export type ChatScrollState = {
  mode: "LIFTING" | "HOLD" | "FOLLOW" | "ANSWER_HOLD" | "FREE";
  top: number;
  room: number;
  pill: "input" | "new" | "working" | "latest" | null;
  messageId: string | null;
  /** The spoken words that came into view over a waiting card, and stay there while it waits. */
  saidId: string | null;
  end: number;
  /** The end the page follows: short of `end` while rows of bots at work wait below the page. */
  reach: number;
  viewport: number;
  quietUntil: number;
  queued: "none" | "pending" | "moved";
  movedQueues: readonly string[];
  unread: boolean;
  /** The end is the reader's own place, so only the reader or a new message ends the follow. */
  explicitFollow: boolean;
  working: boolean;
  kind: ChatScrollFrame["kind"];
  cardVisible: boolean;
  /** Enough of that card is on the page to be what the reader is at. */
  cardShows: boolean;
  /** The least the rows have reached since a card or part of the dock left; null once followed again. */
  answeredEnd: number | null;
  dock: number | undefined;
  answerTop: number | undefined;
  lift: {
    start: number | null;
    from: number;
    target: number;
    forward: boolean;
    /** It rises to the chat's end, which is followed again from there. */
    follows: boolean;
  } | null;
};

export function initialChatScroll(): ChatScrollState {
  "worklet";
  return {
    mode: "FOLLOW",
    top: 0,
    room: 0,
    pill: null,
    messageId: null,
    saidId: null,
    end: 0,
    reach: 0,
    viewport: 0,
    quietUntil: 0,
    queued: "none",
    movedQueues: [],
    unread: false,
    explicitFollow: true,
    working: false,
    kind: undefined,
    cardVisible: false,
    cardShows: false,
    answeredEnd: null,
    dock: undefined,
    answerTop: undefined,
    lift: null,
  };
}

/** A critically damped spring over 0..1: it starts from rest, so the first frame of a rise is no hop. */
export function chatLiftEase(progress: number): number {
  "worklet";
  const spring = (at: number) => 1 - (1 + 6.6 * at) * Math.exp(-6.6 * at);
  return spring(progress) / spring(1);
}

// Above its callers: a worklet captures the functions it calls as the module runs.
function answerPeek(viewport: number): number {
  "worklet";
  return Math.min(chatScrollTuning.peek, viewport * chatScrollTuning.share);
}

/** The offset a growing answer stops at, so its first line stays on the page. */
export function chatAnswerRest(frame: ChatScrollFrame): number {
  "worklet";
  const words = frame.kind === "answer" || frame.kind === "prose";
  if (!words || frame.answerTop === undefined) return Infinity;
  return frame.answerTop - answerPeek(frame.viewport);
}

/**
 * How tall an answer may grow while its adapter holds the end natively, with `below` under it: any
 * taller would carry its first line past `chatAnswerRest`. Never less than it already stands, or the
 * chat would drop to the answer's start as the rest was cut away. Null when it follows without a stop.
 */
export function chatAnswerLimit(
  state: ChatScrollState,
  frame: ChatScrollFrame,
  below: number,
): number | null {
  "worklet";
  if (state.explicitFollow || state.messageId === null || frame.enabled === false) return null;
  const peek = answerPeek(frame.viewport);
  const answerTop = chatAnswerRest(frame) + peek;
  const stands = frame.end - (frame.kept ?? 0) - below - answerTop;
  return Math.max(0, stands, frame.viewport - peek - below);
}

function present(s: ChatScrollState, f: ChatScrollFrame) {
  "worklet";
  const hidden = f.end - s.top - f.viewport;
  if (s.mode !== "LIFTING") {
    s.lift = null;
    s.room = Math.max(0, -hidden);
  }
  if (hidden <= chatScrollTuning.bottom) s.unread = false;
  // What the page is held short of never hides without the pill, however little.
  const held = s.mode === "ANSWER_HOLD" || (s.mode !== "FREE" && s.reach < f.end);
  const enter = held ? chatScrollTuning.bottom : chatScrollTuning.pill;
  const leave = Math.min(enter, chatScrollTuning.pillLeave);
  const cardShows = !!f.card && s.top + f.viewport - f.card.top > chatScrollTuning.cardShown;
  s.cardShows = cardShows;
  s.pill =
    s.mode === "LIFTING" || cardShows || hidden - (f.kept ?? 0) <= (s.pill === null ? enter : leave)
      ? null
      : f.needsInput
        ? "input"
        : s.unread
          ? "new"
          : f.working
            ? "working"
            : "latest";
  return s;
}

export function chatScroll(
  previous: ChatScrollState,
  frame: ChatScrollFrame,
  event: ChatScrollEvent = "layout",
): ChatScrollState {
  "worklet";

  if (frame.viewport <= 0) return previous;
  const tuning = chatScrollTuning;
  const viewport = frame.viewport;
  const peek = answerPeek(viewport);
  const message = frame.message;
  const delta = frame.anchorDelta ?? 0;
  const first = !previous.viewport;
  const spare = message ? viewport - tuning.replyRoom - message.height : 0;
  const rest = message ? Math.max(0, message.top - Math.max(0, Math.min(peek, spare))) : 0;
  const words = frame.kind === "answer" || frame.kind === "prose";
  const opensHeld = first && !!frame.working && !!message && !words;
  const holdsMessage = message && (opensHeld || !previous.explicitFollow);
  const reach =
    holdsMessage && frame.typingTop !== undefined
      ? Math.min(frame.end, Math.max(frame.typingTop, message.top + viewport))
      : frame.end;
  const last = Math.max(0, frame.end - viewport);
  const bottom = Math.max(0, reach - viewport);
  const settled = Math.max(0, bottom - (frame.leaving ?? 0));
  // The end can show with the first line of the reply it belongs to.
  const fits = words && bottom <= (frame.answerTop ?? -Infinity);
  const rowsEnd = reach - (frame.kept ?? 0);
  const least = previous.cardVisible ? rowsEnd : previous.answeredEnd;
  const state: ChatScrollState = {
    ...previous,
    top: Math.max(0, (first ? frame.top : previous.top) + delta),
    end: frame.end,
    reach,
    viewport,
    kind: frame.kind ?? previous.kind,
    working: frame.working ?? previous.working,
    cardVisible: !!frame.card,
    answerTop: frame.answerTop,
    dock: frame.dock,
    answeredEnd:
      least === null || frame.card || (event !== "layout" && event !== "queue")
        ? null
        : Math.min(least + (previous.cardVisible ? 0 : delta), rowsEnd),
  };
  if (frame.dock !== undefined && previous.dock !== undefined && viewport !== previous.viewport) {
    // The keyboard, or another page, moves the end whatever the dock does with it.
    const page = Math.abs(viewport - previous.viewport - previous.dock + frame.dock) > 1;
    if (page) state.answeredEnd = null;
    else if (frame.dock < previous.dock && previous.mode === "FOLLOW" && event === "layout")
      state.answeredEnd ??= Math.min(previous.reach + delta, rowsEnd);
    else if (bottom >= state.top) state.answeredEnd = null;
  }
  // An answered card folds and the composer comes back over it. Neither moves the page: only rows
  // that grow after it do, once they pass its end.
  const follow = () => {
    "worklet";
    if (state.answeredEnd === null) return Math.min(bottom, Math.max(settled, state.top));
    const grew = rowsEnd > state.answeredEnd + 0.5;
    const top = grew ? Math.max(state.top, rowsEnd - viewport) : state.top;
    if (grew && top === bottom) state.answeredEnd = null;
    return top;
  };
  if (opensHeld) {
    // The turn's answer is still to come, so it is held like one the reader sent here.
    state.messageId = message.id;
    state.explicitFollow = false;
  }
  const moved = message && previous.movedQueues.includes(message.id);
  if (frame.queuedIds && previous.movedQueues.length) {
    const ids = frame.queuedIds;
    state.movedQueues = previous.movedQueues.filter((id) => ids.includes(id));
  }
  if (event === "queue" && state.queued === "none") state.queued = "pending";
  if (event === "latest" || (event === "withdrawn" && previous.mode !== "FREE")) {
    state.top = last;
    state.reach = frame.end;
    state.mode = "FOLLOW";
    state.explicitFollow = true;
    state.quietUntil = 0;
    return present(state, frame);
  }
  if (event === "input" || event === "scroll") {
    if (state.queued !== "none") state.queued = "moved";
    if (frame.queuedIds) state.movedQueues = frame.queuedIds;
    // Rubber-band offsets must never manufacture more room or turn the rebound into a drag up.
    state.top = Math.min(
      Math.max(0, frame.end - viewport + previous.room),
      Math.max(0, frame.top + delta),
    );
    state.quietUntil = frame.now + tuning.quietMs;
    state.mode = "FREE";
    state.explicitFollow = false;
    // UIKit rests on whole pixels, so the end can read a fraction short of where the rows end.
    const atEnd = Math.abs(last - state.top) <= 1;
    const reaches = state.top >= previous.top + delta && last - state.top <= tuning.bottom;
    if (event === "scroll" && (atEnd || reaches)) {
      state.mode = state.top - last > 0.5 ? "HOLD" : "FOLLOW";
      state.explicitFollow = state.mode === "FOLLOW";
    }
    return present(state, frame);
  }
  if (event === "failed" || frame.selected) {
    if (state.mode === "LIFTING") state.top = Math.max(0, frame.top);
    if (event === "failed" || state.mode === "LIFTING") state.mode = "FREE";
    return present(state, frame);
  }
  const own = event === "send" || event === "retry" || event === "open" || event === "dequeue";
  const remote = event === "remote";
  // Words just said come into view even under a card, whose buttons may leave the page for them:
  // the card alone can have kept the end off it, and the reader didn't scroll away.
  const says = remote && !!frame.said && !!frame.card && !frame.typing && previous.mode !== "FREE";
  if (says && message) state.saidId = message.id;
  const wasAtEnd = first || previous.reach - previous.viewport - previous.top <= tuning.bottom;
  if (event === "dequeue") state.queued = "none";
  if (
    (remote &&
      (previous.mode === "FREE" ||
        (!wasAtEnd && !says) ||
        (!says && message && message.top > frame.top + viewport + tuning.remote))) ||
    (event === "dequeue" && (frame.queuedIds ? moved : previous.queued === "moved"))
  ) {
    state.mode = "FREE";
    state.unread = true;
    return present(state, frame);
  }
  const repeat = event === "send" && message?.id === previous.messageId;
  if ((own || remote || event === "unread") && message && !repeat) {
    const visible =
      message.top >= frame.top && message.top + message.height <= frame.top + viewport;
    if (
      event === "retry" &&
      message.top < frame.top + viewport &&
      message.top + message.height > frame.top
    )
      return present(state, frame);
    state.messageId = message.id;
    state.explicitFollow = false;
    state.unread = false;
    state.kind = frame.kind;
    if (frame.enabled === false && !wasAtEnd && !says) {
      state.mode = "FREE";
      state.unread = true;
      return present(state, frame);
    }
    state.explicitFollow = frame.enabled === false;
    state.quietUntil = 0;
    // Steered into a turn whose end is followed, or never brought to the top, it stops at the end.
    const follows =
      says ||
      state.explicitFollow ||
      (event === "dequeue" && frame.steered === true && state.mode === "FOLLOW");
    const target = follows ? settled : rest;
    if (
      visible &&
      !follows &&
      frame.top + viewport - message.top - message.height > viewport / 2 &&
      event !== "unread" &&
      event !== "open"
    ) {
      state.mode = "HOLD";
      state.top = frame.top;
      return present(state, frame);
    }
    state.mode = "LIFTING";
    state.lift = {
      start: null,
      // It starts where the reader stands: replies that ran on under the page leave the end more than
      // a page off with the keyboard up, and a cut there flashes rows they weren't at. From far off
      // it starts a page away. From the end it starts where it stands, however tall the message: a
      // photo over the keyboard is taller than the page.
      from:
        follows || Math.abs(target - frame.top) <= tuning.glidePages * viewport
          ? frame.top
          : Math.max(target - viewport, Math.min(target + viewport, frame.top)),
      target,
      forward: target >= frame.top,
      follows,
    };
  }
  const shows =
    !!frame.card &&
    !frame.typing &&
    message !== undefined &&
    message.id === state.saidId &&
    message.top > frame.card.top;
  if (state.mode === "LIFTING" && frame.card && !shows) {
    state.mode = "HOLD";
    state.top = frame.top;
  }
  if (state.mode === "LIFTING" && state.lift) {
    const lift = state.lift;
    const forward = lift.forward;
    const nextTarget = lift.follows
      ? settled
      : message && message.id === state.messageId
        ? rest
        : lift.target + delta;
    const from = lift === previous.lift ? lift.from + delta : lift.from;
    const instant =
      frame.reducedMotion ||
      event === "open" ||
      event === "finish" ||
      event === "restore" ||
      event === "unread";
    const required = Math.max(0, nextTarget + viewport - frame.end);
    if (!instant && lift.start === null && (frame.mountedRoom ?? required) + 0.5 < required) {
      state.room = Math.max(required, state.top + viewport - frame.end);
      state.lift = { ...lift, from, target: nextTarget };
      return present(state, frame);
    }
    const start = lift.start ?? (frame.deferLift ? null : frame.now);
    const progress = instant
      ? 1
      : start === null
        ? 0
        : Math.max(0, Math.min(1, (frame.now - start) / (frame.liftMs ?? tuning.duration)));
    const eased = frame.liftMs === undefined ? 1 - (1 - progress) ** 3 : chatLiftEase(progress);
    const current = from + (nextTarget - from) * eased;
    const limit = lift === previous.lift ? state.top : from;
    // The end itself can come down as the dock over it does.
    state.top = lift.follows
      ? current
      : Math.max(0, forward ? Math.max(current, limit) : Math.min(current, limit));
    state.room = Math.max(0, Math.max(state.top, nextTarget) + viewport - frame.end);
    state.lift = { ...lift, start, from, target: nextTarget };
    if (progress === 1 || state.top === nextTarget) {
      state.mode = "HOLD";
      if (lift.follows) {
        state.mode = "FOLLOW";
      } else if (
        bottom > state.top &&
        ((frame.kind === "work" && frame.working === false && event !== "unread") ||
          (((frame.kind === "work" && frame.working) || fits) && spare >= 0))
      ) {
        state.mode = "FOLLOW";
        state.top = bottom;
      } else if (words) {
        state.mode = "ANSWER_HOLD";
      }
    }
    return present(state, frame);
  }
  // A card that filled a short page (the Duo closed sideways) leaves no blank under it on a tall one.
  if (
    frame.card &&
    !first &&
    state.mode !== "FREE" &&
    previous.room === 0 &&
    viewport - previous.viewport > tuning.replyRoom
  )
    state.top = Math.min(state.top, bottom);
  // Answering a card is the reader's own act, like a send: they are at the end again, and the next
  // card or step may come into view.
  if (state.mode === "FREE" && previous.cardShows && !frame.card) state.mode = "HOLD";
  if (state.mode === "FREE" || event === "restore" || event === "queue")
    return present(state, frame);
  const answerRest = chatAnswerRest(frame);
  // A reply that lands whole, or that the dock or the keyboard comes over, shows its end when its first
  // line can stay on the page; one that grows stops with that line in view.
  const landed =
    frame.answerTop !== undefined &&
    (previous.answerTop === undefined || frame.answerTop > previous.answerTop + delta + 1);
  const whole = (landed || viewport < previous.viewport) && fits;
  if (previous.working && frame.working === false && !frame.card && !state.explicitFollow) {
    if (state.mode === "FOLLOW" || (whole && wasAtEnd)) {
      state.mode = "HOLD";
      const stop = whole ? bottom : answerRest;
      if (stop < Infinity) state.top = Math.max(state.top, Math.min(bottom, stop));
    }
    if (words) return present(state, frame);
  }
  if (frame.now < state.quietUntil && !first) {
    if (state.mode === "FOLLOW" && viewport !== previous.viewport) state.top = follow();
    return present(state, frame);
  }
  if (frame.card) {
    const card = frame.card;
    const over = card.height - viewport;
    state.top =
      over > 0
        ? card.top + (frame.typing || over <= tuning.cardSlip ? over : 0)
        : card.top < state.top
          ? card.top
          : Math.max(state.top, card.top + over);
    // The status line under a card belongs with it: covered, it would lift the page once answered.
    if (frame.end - card.top - card.height <= tuning.underCard)
      state.top = Math.max(state.top, Math.min(card.top, bottom));
    if (shows) state.top = Math.max(state.top, bottom);
    return present(state, frame);
  }
  if (previous.cardVisible) return present(state, frame);

  if (frame.enabled !== false && !state.explicitFollow && !first && state.messageId !== null) {
    if (state.mode === "ANSWER_HOLD" && frame.kind === "work" && previous.kind === "prose") {
      state.mode =
        previous.end - previous.top - previous.viewport > tuning.proseOverflow ? "FREE" : "HOLD";
    }
    if (state.mode === "HOLD" && words) state.mode = "ANSWER_HOLD";
    // The composer growing over a live line (a queued message, the keyboard) counts as it growing.
    const covered =
      viewport < previous.viewport && previous.end - previous.top <= previous.viewport;
    // A reader at the end sees the next row whole, one that says why the turn failed included. With
    // the end already below the page, only work follows, and never past a message this tall. A reply
    // stays with the message over it, unless it starts too low on the page to be read there.
    const startsLow =
      answerRest < Infinity &&
      answerRest > state.top + 0.5 &&
      frame.answerTop! + tuning.replyRoom > state.top + viewport;
    if (
      (state.mode === "HOLD" || (state.mode === "ANSWER_HOLD" && wasAtEnd)) &&
      (frame.kind === "work" || ((startsLow || whole) && wasAtEnd)) &&
      bottom > state.top &&
      (wasAtEnd || (frame.working !== false && spare >= 0)) &&
      (frame.end > previous.end + delta || covered)
    )
      state.mode = "FOLLOW";
    const target = follow();
    if (state.mode === "FOLLOW" && target >= answerRest) {
      state.top = Math.max(state.top, whole ? target : answerRest);
      state.mode = "ANSWER_HOLD";
    }
  }
  if (state.mode === "FOLLOW") state.top = follow();
  return present(state, frame);
}

export type ChatScrollReadRow = {
  readonly id: string;
  readonly kind: "user" | "work" | "prose" | "answer" | "status";
};

/**
 * The row a reopened chat shows first: the newest new prompt, else the newest new answer, else the
 * newest new prose. Only what follows the last row it showed before is new, since paging and folds
 * change the rows above. "end" when none of those rows are left; null when nothing new has words.
 */
export function unreadChatRow<Row extends ChatScrollReadRow>(
  rows: readonly Row[],
  before: { has(id: string): boolean },
  grew: (row: Row) => boolean,
): Row | "end" | null {
  const last = rows.findLastIndex((row) => before.has(row.id));
  if (last === -1) return "end";
  const fresh = rows.slice(grew(rows[last]!) ? last : last + 1);
  const newest = (kind: Row["kind"]) => fresh.findLast((row) => row.kind === kind);
  return newest("user") ?? newest("answer") ?? newest("prose") ?? null;
}

export function isQueuedChatSend(working: boolean, dispatchMode: string | null | undefined) {
  return working && (dispatchMode === "queue" || dispatchMode === "steer");
}
