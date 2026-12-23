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
/** By here a spring is within a third of a pixel of rest, however far it came. */
export const BOT_SPRING_MS = 480;

/** Critically damped, and slowed when it comes in too fast to stop, so it never turns back. */
export function botSpringAt({ x, v }: BotSpring, ms: number): BotSpring {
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
