/**
 * Matter: where a sent message rests (matter/send-to-top). It moves only as far
 * as its reply needs: it stays where it landed when the reply has room there,
 * sits right under the exchange before it when both fit, and otherwise rises
 * to the top edge, its beginning always clear of the header.
 */

/** Share of the visible chat a reply gets below its message before the message moves. */
const REPLY_ROOM_SHARE = 0.35;
const REPLY_ROOM_MIN = 160;

export function sendReplyRoom(visibleHeight: number): number {
  return Math.round(Math.max(REPLY_ROOM_MIN, visibleHeight * REPLY_ROOM_SHARE));
}

export type SendPlacementKind = "stay" | "below-previous" | "top";

/**
 * All positions are the bubble's top, measured from the chat's top edge.
 * `predecessorDistance` runs from the previous exchange's start (its user
 * message) to the bubble's top; null when there is none.
 */
export function resolveSendPlacement(input: {
  readonly top: number;
  readonly height: number;
  readonly scrollTop: number;
  readonly visibleHeight: number;
  readonly predecessorDistance: number | null;
  readonly anchorOffset: number;
}): { readonly kind: SendPlacementKind; readonly top: number } {
  const room = sendReplyRoom(input.visibleHeight);
  // Scrolled to the very start, the bubble can sit no lower than this.
  const lowest = input.top + input.scrollTop;
  const clear = Math.min(input.anchorOffset, lowest);
  const fits = (top: number) => top + input.height + room <= input.visibleHeight;
  if (input.top >= clear && fits(input.top)) return { kind: "stay", top: input.top };
  if (input.predecessorDistance !== null) {
    const below = Math.min(input.anchorOffset + input.predecessorDistance, lowest);
    if (fits(below)) return { kind: "below-previous", top: below };
  }
  return { kind: "top", top: clear };
}

/**
 * How much of the room kept under a pinned turn can go once the reader
 * scrolls, without moving what they see: only what lies below the viewport.
 * The list's end space and the composer's inset overlap (the larger one is
 * drawn), so end space hidden under the inset goes whole.
 */
export function releasableEndSpace(input: {
  readonly endSpace: number;
  readonly hiddenBelow: number;
  readonly composerInset: number;
}): number {
  if (input.endSpace <= 0) return 0;
  const kept = input.endSpace - Math.max(0, input.hiddenBelow);
  return input.endSpace - (kept > input.composerInset ? kept : 0);
}
