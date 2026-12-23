/**
 * How a bot's reply lands and its typing row leaves, for every client that draws a bot chat.
 * One handover: room opens, the bubble rises out of the typing row's place, and a run that ends
 * while that plays fades its row along the same glide instead of cutting it.
 */
export const BOT_LANDING = {
  /** Room opening for the reply, and the typing row's glide down with it. */
  roomMs: 380,
  /** The bubble's own fade; its rise takes `roomMs`. */
  bubbleFadeMs: 200,
  /** One block of the reply (paragraph, list, code) fading in. */
  blockFadeMs: 220,
  /** The first block waits this long, so the bubble is there before its words. */
  blockLeadMs: 40,
  /** Every block has started by here, however long the reply. */
  blockSpanMs: 140,
  /** A run ended: the status words go first. */
  wordsOutMs: 110,
  /** Then the face holds this beat. */
  faceBeatMs: 150,
  /** And fades, which closes the row. */
  faceOutMs: 220,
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
  ease: "cubic-bezier(0.22, 1, 0.36, 1)",
} as const;

/** When the last word of a reply is readable: the same for a one-line and a fifty-line reply. */
export const BOT_LANDING_READABLE_MS =
  BOT_LANDING.blockLeadMs + BOT_LANDING.blockSpanMs + BOT_LANDING.blockFadeMs;

/** When a block of a reply starts fading in. */
export function botLandingBlockDelayMs(index: number, count: number): number {
  if (count <= 1 || index <= 0) return BOT_LANDING.blockLeadMs;
  const step = Math.min(40, BOT_LANDING.blockSpanMs / (count - 1));
  return BOT_LANDING.blockLeadMs + Math.min(index, count - 1) * step;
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

/**
 * A run that ended this long after its reply landed. Inside the reply's own motion the typing
 * row keeps gliding and fades on the way ("handover"); after it, the row fades where it rests.
 */
export function botLandingEnd(sinceReplyMs: number | null): "handover" | "close" {
  return sinceReplyMs !== null && sinceReplyMs >= 0 && sinceReplyMs < BOT_LANDING.roomMs
    ? "handover"
    : "close";
}
