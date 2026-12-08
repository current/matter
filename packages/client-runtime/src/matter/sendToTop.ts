/**
 * "New messages scroll to top", measured off ChatGPT's macOS app: the sent
 * message rises under the top edge and the room below it stays after the turn
 * ends. Only the reader lets go of a pinned turn; the chat never follows it.
 */

/**
 * Where the sent bubble's top rests below the chat's top edge: ChatGPT's
 * 34–38 pt under its toolbar, which leaves the previous turn's last line
 * fading under the edge above it.
 */
export const SEND_TO_TOP_ANCHOR_OFFSET = 36;

/**
 * Length of the rise. ChatGPT shows the message where it lands for about two
 * frames, then eases it up over about 450 ms; laying the message out takes
 * those two frames here.
 */
export const SEND_TO_TOP_SCROLL_DURATION_MS = 450;
/** The rise's curve, fitted to ChatGPT's frames: cubic-bezier(0.3, 0, 0.1, 1). */
const SEND_TO_TOP_CURVE = [0.3, 0, 0.1, 1] as const;

/** The per-device setting's key, as the web keeps it in localStorage and iOS in its own file. */
export const SEND_TO_TOP_STORAGE_KEY = "mattr:chat-send-to-top:v1";
/** On unless the device turned it off. */
export const DEFAULT_SEND_TO_TOP = true;

export function parseStoredSendToTop(raw: string | null): boolean {
  if (raw === null) return DEFAULT_SEND_TO_TOP;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed === null || typeof parsed !== "object") return DEFAULT_SEND_TO_TOP;
    const value = (parsed as Record<string, unknown>)[SEND_TO_TOP_STORAGE_KEY];
    return typeof value === "boolean" ? value : DEFAULT_SEND_TO_TOP;
  } catch {
    return DEFAULT_SEND_TO_TOP;
  }
}

/**
 * A pinned message taller than this share of the visible chat shows only its
 * end, so the reply still streams in below it.
 */
const PINNED_MESSAGE_MAX_SHARE = 0.5;

// Worklets: iOS runs the rise on the UI thread, which can call only functions marked so.
function sampleCurve(x: number): number {
  "worklet";
  const [x1, y1, x2, y2] = SEND_TO_TOP_CURVE;
  const cx = 3 * x1;
  const bx = 3 * (x2 - x1) - cx;
  const ax = 1 - cx - bx;
  const cy = 3 * y1;
  const by = 3 * (y2 - y1) - cy;
  const ay = 1 - cy - by;
  let lo = 0;
  let hi = 1;
  for (let step = 0; step < 24; step += 1) {
    const mid = (lo + hi) / 2;
    if (((ax * mid + bx) * mid + cx) * mid < x) lo = mid;
    else hi = mid;
  }
  const t = (lo + hi) / 2;
  return ((ay * t + by) * t + cy) * t;
}

/** Share of the rise done `elapsedMs` after it starts, 0 to 1. */
export function sendToTopProgress(elapsedMs: number): number {
  "worklet";
  const x = elapsedMs / SEND_TO_TOP_SCROLL_DURATION_MS;
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  return sampleCurve(x);
}

export function sendToTopFinished(elapsedMs: number): boolean {
  "worklet";
  return elapsedMs >= SEND_TO_TOP_SCROLL_DURATION_MS;
}

/** Most of a sent message that stays in view once pinned; undefined when the chat is unmeasured. */
export function pinnedMessageMaxHeight(visibleHeight: number): number | undefined {
  "worklet";
  return visibleHeight > 0 ? Math.round(visibleHeight * PINNED_MESSAGE_MAX_SHARE) : undefined;
}

/**
 * Where the message's top rests, from the top of the chat's viewport: just
 * under the top edge, or above it by whatever exceeds `pinnedMessageMaxHeight`.
 */
export function pinnedMessageTop(input: {
  readonly anchorOffset: number;
  readonly messageHeight: number;
  readonly visibleHeight: number;
}): number {
  "worklet";
  const maxHeight = pinnedMessageMaxHeight(input.visibleHeight);
  const overflow = maxHeight === undefined ? 0 : Math.max(0, input.messageHeight - maxHeight);
  return input.anchorOffset - overflow;
}

/**
 * Where the message's top is `elapsedMs` into its rise from `from` to `rest`, both measured
 * from the chat's top edge. A message sent from far below the screen starts at its bottom edge
 * (`visibleBottom`), so the rise never sweeps the whole history past.
 */
export function sendToTopLiftTop(input: {
  readonly from: number;
  readonly rest: number;
  readonly visibleBottom: number;
  readonly elapsedMs: number;
}): number {
  "worklet";
  const from = Math.min(input.from, input.visibleBottom);
  return from + (input.rest - from) * sendToTopProgress(input.elapsedMs);
}

/**
 * The room kept below everything after the sent message, so the chat's end still sits on its
 * bottom edge while the message rests at `restTop`: what `visibleHeight` (from the top edge to
 * the bottom edge) has left past the message and the rows below it (`belowTop`, measured from
 * the message's top). Nothing once the reply reaches the bottom edge.
 */
export function sendToTopEndRoom(input: {
  readonly visibleHeight: number;
  readonly restTop: number;
  readonly belowTop: number;
}): number {
  "worklet";
  return Math.max(0, input.visibleHeight - input.restTop - input.belowTop);
}

/** How far past the bottom edge the reply runs before the scroll-to-end button shows. */
const SEND_TO_TOP_PAST_END = 40;

/** While a turn is pinned, the scroll-to-end button shows once the reply has run past the end. */
export function pinnedReplyPastEnd(distanceBelowEnd: number): boolean {
  "worklet";
  return distanceBelowEnd > SEND_TO_TOP_PAST_END;
}

/**
 * Which row the room is reserved under: the message just sent, wherever it
 * sits. Upstream reserves room only under a thread's first message.
 */
export function resolveSentMessageEndSpace<Item, AnchorId>(
  items: ReadonlyArray<Item>,
  anchorId: AnchorId | null,
  getAnchorId: (item: Item) => AnchorId | null,
  anchorOffset: number,
): { readonly anchorIndex: number; readonly anchorOffset: number } | undefined {
  if (anchorId === null) return undefined;
  for (let index = items.length - 1; index >= 0; index -= 1) {
    const item = items[index];
    if (item !== undefined && getAnchorId(item) === anchorId) {
      return { anchorIndex: index, anchorOffset };
    }
  }
  return undefined;
}
