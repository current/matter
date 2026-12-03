import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("react-native-reanimated", () => ({
  Easing: { out: (easing: (t: number) => number) => easing, cubic: (t: number) => t },
}));

const { drawerDragOffset, drawerReleaseSpring, drawerSettlesOpen, drawerWidthFor } =
  await import("./drawerMotion");

describe("drawerWidthFor", () => {
  it("takes four fifths of a phone's width, as Claude's drawer does", () => {
    expect(drawerWidthFor(402)).toBe(322);
  });

  it("stays within its bounds on small and wide windows", () => {
    expect(drawerWidthFor(320)).toBe(260);
    expect(drawerWidthFor(1024)).toBe(360);
  });

  it("widens at accessibility text sizes, keeping a strip of page to close it", () => {
    expect(drawerWidthFor(402, 1.35)).toBe(322);
    expect(drawerWidthFor(402, 3.1)).toBe(326);
    expect(drawerWidthFor(1024, 3.1)).toBe(360);
  });
});

describe("drawerSettlesOpen", () => {
  it("follows a flick whichever side the drawer is on", () => {
    expect(drawerSettlesOpen(20, 900, 293)).toBe(true);
    expect(drawerSettlesOpen(280, -900, 293)).toBe(false);
  });

  it("settles on the nearer side after a slow release", () => {
    expect(drawerSettlesOpen(160, 100, 293)).toBe(true);
    expect(drawerSettlesOpen(120, -100, 293)).toBe(false);
  });
});

describe("drawerDragOffset", () => {
  it("tracks the finger 1:1 inside the travel", () => {
    expect(drawerDragOffset(-30, 293)).toBe(0);
    expect(drawerDragOffset(150, 293)).toBe(150);
    expect(drawerDragOffset(293, 293)).toBe(293);
  });

  it("gives less and less past full open", () => {
    const past = drawerDragOffset(333, 293);
    expect(past).toBeGreaterThan(293);
    expect(past).toBeLessThan(333);
    expect(drawerDragOffset(1_000, 293)).toBeLessThan(333);
  });
});

describe("drawerReleaseSpring", () => {
  it("never overshoots closed and keeps the finger's speed", () => {
    expect(drawerReleaseSpring(false, -800)).toMatchObject({
      overshootClamping: true,
      velocity: -800,
    });
    expect(drawerReleaseSpring(true, 800)).toMatchObject({ velocity: 800 });
    expect(drawerReleaseSpring(true, 800).overshootClamping).toBeUndefined();
  });
});
