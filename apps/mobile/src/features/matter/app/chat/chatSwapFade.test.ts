import { describe, expect, it } from "vite-plus/test";

import { SWAP_GATE_MS, swapFadeFrame, type SwapFadeState } from "./chatSwapFade";

const FRAME_MS = 1000 / 120;

function fade(spec: { open?: () => void; isOpen: () => boolean; delay?: number }) {
  const state: SwapFadeState = { current: 1, startAt: -1, frames: 0 };
  const full = {
    from: 1,
    to: 0,
    delay: spec.delay ?? 0,
    duration: 140,
    open: spec.open ?? null,
    isOpen: spec.isOpen,
  };
  return { state, frame: (now: number) => swapFadeFrame(state, now, full) };
}

describe("swapFadeFrame", () => {
  it("starts the shell's spring from its own first frame, so a stalled JS thread can't hold it", () => {
    let gate = false;
    let opened = 0;
    const swap = fade({
      open: () => {
        opened += 1;
        gate = true;
      },
      isOpen: () => gate,
    });
    expect(swap.frame(0)).toBe(false);
    expect(opened).toBe(1);
    // The JS thread never answers; the fade still plays with the spring the UI thread started.
    swap.frame(FRAME_MS);
    swap.frame(FRAME_MS * 2);
    expect(opened).toBe(1);
    expect(swap.state.current).toBeLessThan(1);
  });

  it("holds the leaving card whole until its gate opens, then fades on wall-clock time", () => {
    let gate = false;
    const swap = fade({ isOpen: () => gate });
    for (let frame = 0; frame < 10; frame += 1) expect(swap.frame(frame * FRAME_MS)).toBe(false);
    expect(swap.state.current).toBe(1);
    gate = true;
    const openedAt = 10 * FRAME_MS;
    swap.frame(openedAt);
    expect(swap.state.current).toBe(1);
    // Its commit's mount stalls the first frame: the fade starts late, not partway.
    swap.frame(openedAt + 100);
    expect(swap.state.current).toBeGreaterThan(0.7);
    const startedAt = openedAt + 100 - 1000 / 60;
    swap.frame(startedAt + 26);
    swap.frame(startedAt + 34);
    // After that a slow frame lands where the clock says, not a frame's worth further.
    swap.frame(startedAt + 70);
    expect(swap.state.current).toBeCloseTo(1 - (1 - 0.5 * 0.5), 5);
    expect(swap.frame(startedAt + 140)).toBe(true);
    expect(swap.state.current).toBe(0);
  });

  it("lets a gate nobody opens go after its wall-clock limit regardless of refresh rate", () => {
    const swap = fade({ isOpen: () => false });
    const startAt = 500;
    // 60 frames at 120Hz is only 500ms, so it must still wait for the full SWAP_GATE_MS.
    for (let frame = 0; frame < 60; frame += 1) {
      expect(swap.frame(startAt + frame * FRAME_MS)).toBe(false);
    }
    expect(swap.state.startAt).toBe(-1);
    expect(swap.frame(startAt + SWAP_GATE_MS - 1)).toBe(false);
    expect(swap.state.startAt).toBe(-1);
    swap.frame(startAt + SWAP_GATE_MS);
    expect(swap.state.startAt).toBe(startAt + SWAP_GATE_MS);
  });
});
