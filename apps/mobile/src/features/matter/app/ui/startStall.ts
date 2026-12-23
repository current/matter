const FRAME_MS = 1000 / 60;
const STALL_MS = 2 * FRAME_MS;
/** The commit that starts a motion mounts within this many of its first frames. */
const START_FRAMES = 2;

/**
 * How much of the `gap` before a motion's nth frame to leave off its clock. The commit that starts a
 * motion can hold UIKit long enough to use up a short fade before any of it shows, so a stall in the
 * first frames delays the motion; a later one drops frames.
 */
export function startStall(frame: number, gap: number): number {
  "worklet";
  return frame <= START_FRAMES && gap > STALL_MS ? gap - FRAME_MS : 0;
}
