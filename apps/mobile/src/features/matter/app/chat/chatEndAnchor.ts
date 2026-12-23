/** What the list's own anchor at the chat's end has yet to move the offset by. */
export interface EndAnchorMove {
  /** The offset last asked for, or seen once nothing was owed. */
  readonly offset: number;
  /** The offset on screen when that was asked: a new one can take a frame to show. */
  readonly from: number;
  /** How far UIKit will move the offset when it mounts the commit already measured. */
  readonly owed: number;
  /** Frames left before an owed move counts as never coming. */
  readonly wait: number;
}

export const NO_END_ANCHOR_MOVE: EndAnchorMove = { offset: 0, from: 0, owed: 0, wait: 0 };

const WAIT_FRAMES = 6;

/**
 * The controller can measure a commit before UIKit mounts it. The anchor at the end then moves the
 * offset by what the content `grew`, so a scroll sent meanwhile has to leave that move out.
 */
export function endAnchorMove(
  before: EndAnchorMove,
  frame: { readonly held: boolean; readonly offset: number; readonly grew: number },
): EndAnchorMove {
  "worklet";
  const rest = { offset: frame.offset, from: frame.offset, owed: 0, wait: 0 };
  const owed = before.owed + frame.grew;
  // Any other move is UIKit's too: the commit has mounted, wherever that left the offset.
  const mounted =
    Math.abs(frame.offset - before.offset) >= 1 && Math.abs(frame.offset - before.from) >= 1;
  if (!frame.held || mounted || Math.abs(owed) < 1) return rest;
  const wait = Math.abs(frame.grew) >= 1 ? WAIT_FRAMES : before.wait - 1;
  return wait > 0 ? { ...before, owed, wait } : rest;
}
