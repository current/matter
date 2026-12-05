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

/**
 * A pinned message taller than this share of the visible chat shows only its
 * end, so the reply still streams in below it.
 */
const PINNED_MESSAGE_MAX_SHARE = 0.5;

function cubicBezier(x1: number, y1: number, x2: number, y2: number) {
  const cx = 3 * x1;
  const bx = 3 * (x2 - x1) - cx;
  const ax = 1 - cx - bx;
  const cy = 3 * y1;
  const by = 3 * (y2 - y1) - cy;
  const ay = 1 - cy - by;
  const sampleX = (t: number) => ((ax * t + bx) * t + cx) * t;
  const sampleY = (t: number) => ((ay * t + by) * t + cy) * t;
  return (x: number) => {
    let lo = 0;
    let hi = 1;
    for (let step = 0; step < 24; step += 1) {
      const mid = (lo + hi) / 2;
      if (sampleX(mid) < x) lo = mid;
      else hi = mid;
    }
    return sampleY((lo + hi) / 2);
  };
}

const sendToTopEase = cubicBezier(...SEND_TO_TOP_CURVE);

/** Share of the rise done `elapsedMs` after it starts, 0 to 1. */
export function sendToTopProgress(elapsedMs: number): number {
  const x = elapsedMs / SEND_TO_TOP_SCROLL_DURATION_MS;
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  return sendToTopEase(x);
}

export function sendToTopFinished(elapsedMs: number): boolean {
  return elapsedMs >= SEND_TO_TOP_SCROLL_DURATION_MS;
}

/** Most of a sent message that stays in view once pinned; undefined when the chat is unmeasured. */
export function pinnedMessageMaxHeight(visibleHeight: number): number | undefined {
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
  const maxHeight = pinnedMessageMaxHeight(input.visibleHeight);
  const overflow = maxHeight === undefined ? 0 : Math.max(0, input.messageHeight - maxHeight);
  return input.anchorOffset - overflow;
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
