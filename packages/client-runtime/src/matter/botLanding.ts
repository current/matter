/**
 * How a bot's reply lands and its typing row leaves, for every client that draws a bot chat. Rows
 * the reply or the run's end displaces glide on one spring from where they were on screen, and the
 * reply fades in with a small rise.
 */
export const BOT_LANDING = {
  /** The reply starts this far under its place and rises with the spring. */
  risePx: 8,
  /** The reply's fade, once the typing row has begun to clear its place. */
  fadeDelayMs: 90,
  fadeMs: 180,
  /** A run ended: the status words go first. */
  wordsOutMs: 110,
  /** Then the face holds this beat. */
  faceBeatMs: 150,
  /** And fades, which closes the row. */
  faceOutMs: 220,
  /** Moves of the last row smaller than this leave the fading copy where it is heading. */
  settleSlackPx: 10,
  /** A row the settled turn drops (an interim line) fades where it stood. */
  leaveFadeMs: 160,
  /** Rows dropped this soon after the run's end belong to it; later ones are the reader's doing. */
  settleWindowMs: 1500,
  /** More dropped rows than this at once is history changing, not a turn settling. */
  maxLeftRows: 8,
  /** Reduced motion: the reply only fades. */
  reducedFadeMs: 150,
  /** More new rows than this at once is a sync, not a reply being watched. */
  maxLiveRows: 3,
} as const;

/** A distance still to go (px) and its speed (px/s). */
export interface BotSpring {
  readonly x: number;
  readonly v: number;
}

const SPRING_RATE = 18;
/** The same spring as mass, stiffness and damping, for an animator that takes those. */
export const BOT_SPRING = {
  mass: 1,
  stiffness: SPRING_RATE ** 2,
  damping: 2 * SPRING_RATE,
} as const;
/** By here a spring is within a third of a pixel of rest, however far it came. */
export const BOT_SPRING_MS = 480;

/** Critically damped, and slowed when it comes in too fast to stop, so it never turns back. */
export function botSpringAt({ x, v }: BotSpring, ms: number): BotSpring {
  "worklet";
  const t = Math.max(0, ms) / 1000;
  const push = x * v < 0 && Math.abs(v) > SPRING_RATE * Math.abs(x) ? 0 : v + SPRING_RATE * x;
  const left = Math.exp(-SPRING_RATE * t);
  const at = (x + push * t) * left;
  return { x: at, v: push * left - SPRING_RATE * at };
}

export interface BotLandingRow {
  readonly id: string;
  readonly kind: "reply" | "typing" | "user" | "other";
}

/** A timeline row's part in a landing: a line sent through the bot's message tool is a reply too. */
export function botLandingKind(row: {
  readonly kind: string;
  readonly message?: { readonly role: string };
}): BotLandingRow["kind"] {
  if (row.kind === "working") return "typing";
  if (row.kind === "message" && row.message?.role === "user") return "user";
  return row.kind === "sent-message" ||
    (row.kind === "message" && row.message?.role === "assistant")
    ? "reply"
    : "other";
}

export interface BotLandingChange {
  /** Replies that arrived while their run was being watched, in order. */
  readonly arrived: readonly string[];
  /** Rows the turn dropped as it settled: they fade, and what follows glides into their place. */
  readonly left: readonly string[];
  /** The typing row was there and is gone: the run ended. */
  readonly typingLeft: boolean;
  /** A typing row is there now and was not. */
  readonly typingEntered: boolean;
}

const NOTHING: BotLandingChange = {
  arrived: [],
  left: [],
  typingLeft: false,
  typingEntered: false,
};

/**
 * What should move between two renders of one chat. Opening, switching, paging and a sync report
 * nothing: only rows added at the end while a run was live or a message sent here awaits its answer
 * (`awaitingReply`), and rows dropped as that run ends (`runEndedMsAgo`: since its typing row left).
 */
export function botLandingChange(
  before: readonly BotLandingRow[],
  after: readonly BotLandingRow[],
  runEndedMsAgo: number | null = null,
  awaitingReply = false,
): BotLandingChange {
  if (before.length === 0 || before === after) return NOTHING;
  const hadTyping = before.some((row) => row.kind === "typing");
  const hasTyping = after.some((row) => row.kind === "typing");
  const anchor = before.findLast((row) => row.kind !== "typing");
  if (anchor === undefined) {
    return { ...NOTHING, typingEntered: !hadTyping && hasTyping };
  }
  const anchorIndex = after.findIndex((row) => row.id === anchor.id);
  // Another chat, or history replaced under the reader.
  if (anchorIndex === -1) return NOTHING;
  const added = after.slice(anchorIndex + 1).filter((row) => row.kind !== "typing");
  const live =
    (hadTyping || awaitingReply) && added.length > 0 && added.length <= BOT_LANDING.maxLiveRows;
  const held = new Set(after.map((row) => row.id));
  const dropped = before.filter((row) => row.kind !== "typing" && !held.has(row.id));
  const settling =
    hadTyping ||
    (runEndedMsAgo !== null && runEndedMsAgo >= 0 && runEndedMsAgo < BOT_LANDING.settleWindowMs);
  return {
    left:
      settling && dropped.length > 0 && dropped.length <= BOT_LANDING.maxLeftRows
        ? dropped.map((row) => row.id)
        : [],
    arrived: live ? added.filter((row) => row.kind === "reply").map((row) => row.id) : [],
    typingLeft: hadTyping && !hasTyping,
    typingEntered: !hadTyping && hasTyping,
  };
}

/**
 * Whether the chat's newest row is a message the reader watched being sent. A bot's first line can
 * arrive with its typing row, or before it, so the typing row alone can't say the run was watched.
 */
export function botAwaitingReply(
  before: readonly BotLandingRow[],
  after: readonly BotLandingRow[],
  awaiting: boolean,
): boolean {
  const newest = after.findLast((row) => row.kind !== "typing");
  if (newest?.kind !== "user" || before.length === 0) return false;
  if (before.some((row) => row.id === newest.id)) return awaiting;
  const anchor = before.findLast((row) => row.kind !== "typing");
  return anchor !== undefined && after.some((row) => row.id === anchor.id);
}

/** A room's bot at work on one message: its typing row. */
export interface RoomLiveRow {
  readonly id: string;
  readonly botId: string;
  readonly messageId: string;
}

export interface RoomPost {
  readonly id: string;
  readonly speaker: string;
  readonly parentId: string | null;
}

export interface RoomLanding {
  /** Each reply that arrived while it was watched, with the live row it came out of. */
  readonly landed: ReadonlyMap<string, string | null>;
  /** Live rows that ended without a reply. */
  readonly ended: readonly string[];
}

/** Pairs each new reply with its own bot's live row: several bots can be answering at once. */
export function pairRoomLanding(
  arrived: readonly string[],
  messages: readonly RoomPost[],
  gone: readonly RoomLiveRow[],
): RoomLanding {
  const left = new Set(gone);
  const landed = new Map<string, string | null>();
  for (const id of arrived) {
    const post = messages.find((message) => message.id === id);
    const own = [...left].filter((row) => row.botId === post?.speaker);
    const from = own.find((row) => row.messageId === post?.parentId) ?? own[0];
    if (from) left.delete(from);
    landed.set(id, from?.id ?? null);
  }
  return { landed, ended: [...left].map((row) => row.id) };
}

/** What a room showed last, to tell the next change from. */
export interface RoomRows {
  readonly rows: readonly BotLandingRow[];
  readonly live: readonly RoomLiveRow[];
  readonly awaitingReply: boolean;
}

export const NO_ROOM_ROWS: RoomRows = { rows: [], live: [], awaitingReply: false };

/**
 * What should move between two renders of one room. `landing` is null where nothing may: opening,
 * switching, paging and syncs.
 */
export function roomLandingChange(
  before: RoomRows,
  messages: readonly RoomPost[],
  live: readonly RoomLiveRow[],
): { readonly shown: RoomRows; readonly landing: RoomLanding | null } {
  const rows: BotLandingRow[] = [
    ...messages.map(({ id, speaker }) => ({
      id,
      kind: speaker === "user" ? ("user" as const) : ("reply" as const),
    })),
    ...live.map(({ id }) => ({ id, kind: "typing" as const })),
  ];
  const shown = {
    rows,
    live,
    awaitingReply: botAwaitingReply(before.rows, rows, before.awaitingReply),
  };
  const { arrived } = botLandingChange(before.rows, rows, null, before.awaitingReply);
  const last = before.rows.findLast((row) => row.kind !== "typing");
  const at = last ? messages.findIndex((message) => message.id === last.id) : -1;
  const replies = messages.slice(at + 1).filter((message) => message.speaker !== "user");
  if (at === -1 || replies.length !== arrived.length) return { shown, landing: null };
  const gone = before.live.filter((row) => !live.some(({ id }) => id === row.id));
  return { shown, landing: pairRoomLanding(arrived, messages, gone) };
}

/**
 * Where the notes of bots that just ended without a reply go. A note right under the live rows takes
 * its own row's room, so nothing moves. One under an older message pushes down the messages after
 * `under`, which is -1 when none does.
 */
export function roomNotePlaces(
  messages: readonly RoomPost[],
  notes: readonly { readonly id: string; readonly messageId: string }[],
  /** The first message that arrived with them. */
  first: string | null,
  /** A reply takes over the first live row's face, which a note above it would move. */
  carried: boolean,
): { readonly inPlace: ReadonlySet<string>; readonly under: number } {
  const inPlace = new Set<string>();
  let under = -1;
  for (const note of notes) {
    const at = messages.findIndex(({ id }) => id === note.messageId);
    if (at === -1) continue;
    const next = messages[at + 1]?.id ?? null;
    if (next === first) {
      if (!carried) inPlace.add(note.id);
    } else if (first === null) under = Math.max(under, at);
  }
  return { inPlace, under };
}
