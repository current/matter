import { startStall } from "../ui/startStall";

/** A gate nobody opens (a swap outside any shell) lets the fade go after this long. */
export const SWAP_GATE_MS = 1000;

export interface SwapFadeState {
  current: number;
  /** When the fade plays from (wall-clock ms); negative while it waits on its gate. */
  startAt: number;
  frames: number;
  /** Frames since the gate opened, and when the last one was. */
  shownFrames?: number;
  lastAt?: number;
  /** Wall-clock ms of the first frame waiting on the gate; initialized on frame 1. */
  firstAt?: number;
}

export interface SwapFadeSpec {
  readonly from: number;
  readonly to: number;
  readonly delay: number;
  readonly duration: number;
  readonly isOpen: () => boolean;
  /**
   * Run on the fade's first frame, on the UI thread: it measures the shell and opens the gate in
   * the frame the shell's spring starts. A gate opened from the JS thread waits out any stall there.
   */
  readonly open: (() => void) | null;
}

/**
 * One frame of a swap's cross-fade: it holds until its gate opens, then eases out on wall-clock
 * time from that frame, leaving out a stall as its commit mounts. Returns whether it has finished.
 */
export function swapFadeFrame(state: SwapFadeState, now: number, spec: SwapFadeSpec): boolean {
  "worklet";
  if (state.startAt < 0) {
    state.frames += 1;
    if (state.frames === 1) {
      state.firstAt = now;
      if (spec.open !== null) spec.open();
    }
    const waited = state.firstAt === undefined ? 0 : now - state.firstAt;
    if (!spec.isOpen() && waited < SWAP_GATE_MS) return false;
    state.startAt = now + spec.delay;
    state.shownFrames = 0;
  } else {
    state.shownFrames = (state.shownFrames ?? 0) + 1;
    state.startAt += startStall(state.shownFrames, now - (state.lastAt ?? now));
  }
  state.lastAt = now;
  const t = Math.min(1, Math.max(0, (now - state.startAt) / spec.duration));
  state.current = spec.from + (spec.to - spec.from) * (1 - (1 - t) * (1 - t));
  return t >= 1;
}
