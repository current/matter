import type { AnimationObject } from "react-native-reanimated";
import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("react-native-reanimated", () => ({
  defineAnimation: (_start: unknown, factory: () => unknown) => factory(),
}));

const { steadyStep, withSteadyClock } = await import("./steadyClock");
const { movesToRest, REST_MS } = await import("./restsBy");

/** A 500ms linear move from 0 to 100, which records the times it is given. */
function linearMove() {
  const times: number[] = [];
  let startedAt = 0;
  const inner = {
    current: 0,
    toValue: 100,
    onStart: (_self: unknown, _value: number, now: number) => {
      startedAt = now;
      times.push(now);
    },
    onFrame: (self: { current: number }, now: number) => {
      times.push(now);
      self.current = Math.min(100, ((now - startedAt) / 500) * 100);
      return now - startedAt >= 500;
    },
  };
  return { inner, times };
}

type Driven = AnimationObject & {
  onStart: (self: unknown, value: number, now: number, previous: unknown) => void;
  onFrame: (self: unknown, now: number) => boolean;
};

describe("withSteadyClock", () => {
  it("runs on wall-clock time: a slow frame drops frames rather than stretching the motion", () => {
    const { inner, times } = linearMove();
    const steady = withSteadyClock(inner as unknown as number) as unknown as Driven;
    steady.onStart(steady, 0, 1000, null);
    expect(steady.onFrame(steady, 1016)).toBe(false);
    // A 200ms stall: the motion lands where wall time says, not one frame on.
    expect(steady.onFrame(steady, 1216)).toBe(false);
    expect(steady.current).toBeCloseTo(43.2);
    expect(steady.onFrame(steady, 1500)).toBe(true);
    expect(times).toEqual([1000, 1016, 1216, 1500]);
  });

  it("starts late rather than partway when the commit that starts it stalls the first frame", () => {
    const { inner } = linearMove();
    const steady = withSteadyClock(
      inner as unknown as number,
      undefined,
      0,
      true,
    ) as unknown as Driven;
    steady.onStart(steady, 0, 1000, null);
    steady.onFrame(steady, 1200);
    expect(steady.current).toBeCloseTo(3.33);
    steady.onFrame(steady, 1209);
    steady.onFrame(steady, 1217);
    // Moving, it keeps to the wall's time.
    steady.onFrame(steady, 1317);
    expect(steady.current).toBeCloseTo(26.73);
  });

  it("hands a takeover the animation it replaces, on the same clock", () => {
    const first = linearMove();
    const steady = withSteadyClock(first.inner as unknown as number) as unknown as Driven;
    steady.onStart(steady, 0, 1000, null);
    steady.onFrame(steady, 1100);
    const second = linearMove();
    const onStart = vi.spyOn(second.inner, "onStart");
    const next = withSteadyClock(second.inner as unknown as number) as unknown as Driven;
    next.onStart(next, 20, 1116, steady);
    expect(onStart).toHaveBeenCalledWith(second.inner, 20, 1116, first.inner);
  });
});

describe("steadyStep", () => {
  // A list's scroll anchor ignores moves of half a point or less, so a row shell steps by 1pt.
  it("holds a move smaller than a step", () => {
    expect(steadyStep(100, 100.4, 50, 1)).toBeNull();
    expect(steadyStep(100, 99.5, undefined, 1)).toBeNull();
  });

  it("moves once the animation has gone a whole step", () => {
    expect(steadyStep(100, 98.9, 50, 1)).toEqual({ value: 98.9, ends: false });
  });

  it("lands on its end within a step of it, rather than creeping in while it settles", () => {
    expect(steadyStep(51.2, 50.6, 50, 1)).toEqual({ value: 50, ends: true });
    expect(steadyStep(50.3, 50.1, 50, 1)).toEqual({ value: 50, ends: true });
  });
});

it("stands what a motion brings at rest in time, though the motion never ran", () => {
  vi.useFakeTimers();
  try {
    let below = 84;
    const place = { get: () => below, set: (value: number) => void (below = value) };
    movesToRest(place, 84);
    expect(below).toBe(84);
    vi.advanceTimersByTime(REST_MS);
    expect(below).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});
