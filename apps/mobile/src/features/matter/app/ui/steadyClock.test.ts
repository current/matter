import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("react-native-reanimated", () => ({ defineAnimation: vi.fn() }));

const { steadyStep } = await import("./steadyClock");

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
