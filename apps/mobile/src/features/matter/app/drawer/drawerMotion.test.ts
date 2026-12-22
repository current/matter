import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("react-native-reanimated", () => ({
  defineAnimation: (_starting: unknown, factory: () => unknown) => factory(),
  Easing: { out: (easing: (t: number) => number) => easing, cubic: (t: number) => t },
  ReduceMotion: { Never: "never" },
}));

const {
  createDrawerReveal,
  drawerDragOffset,
  drawerReleaseSpring,
  drawerSettlesOpen,
  drawerWidthFor,
  SIDEBAR_OMEGA,
  withTapSpring,
} = await import("./drawerMotion");

interface TapSpringFrames {
  current: number;
  velocity: number;
  onStart: (state: unknown, value: number, now: number, previous: unknown) => void;
  onFrame: (state: unknown, now: number) => boolean;
}

function tapSpring(toValue: number) {
  return withTapSpring(toValue) as unknown as TapSpringFrames;
}

/** Runs a tap spring at 60 Hz until it ends, returning where it drew each frame. */
function framesOf(spring: TapSpringFrames, start: number): number[] {
  const drawn: number[] = [];
  for (let frame = 1; frame < 120; frame += 1) {
    const ended = spring.onFrame(spring, start + frame * (1000 / 60));
    drawn.push(spring.current);
    if (ended) break;
  }
  return drawn;
}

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

  it("projects gentle releases across halfway in either direction without a flick cutoff", () => {
    expect(drawerSettlesOpen(100, 100, 300)).toBe(false);
    expect(drawerSettlesOpen(100, 101, 300)).toBe(true);
    expect(drawerSettlesOpen(200, -100, 300)).toBe(true);
    expect(drawerSettlesOpen(200, -101, 300)).toBe(false);
    expect(drawerSettlesOpen(150, 0, 300)).toBe(false);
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

describe("withTapSpring", () => {
  it("gets 90% of the way in about 0.19s from the frame that first draws it", () => {
    const spring = tapSpring(306);
    spring.onStart(spring, 0, 1000, undefined);
    // The UI thread mounts the layout the motion slides before it draws a frame.
    const first = 1120;
    spring.onFrame(spring, first);
    expect(spring.current).toBeLessThan(306 * 0.1);
    for (let at = first + 1000 / 60; at < first - 1000 / 60 + 190; at += 1000 / 60) {
      spring.onFrame(spring, at);
    }
    spring.onFrame(spring, first - 1000 / 60 + 190);
    expect(spring.current / 306).toBeCloseTo(0.9, 1);
  });

  it("draws nothing as it starts, then one frame of progress on its first drawn frame", () => {
    const spring = tapSpring(290);
    spring.onStart(spring, 0, 1000, undefined);
    // Reanimated steps a new animation once at its start time, before any frame draws it.
    spring.onFrame(spring, 1000);
    expect(spring.current).toBe(0);
    spring.onFrame(spring, 1033);
    expect(spring.current / 290).toBeCloseTo(0.046, 2);
  });

  it("starts the sidebar one frame in, then goes on a frame at a time through the mount", () => {
    const spring = withTapSpring(290, undefined, SIDEBAR_OMEGA) as unknown as TapSpringFrames;
    spring.onStart(spring, 0, 1000, undefined);
    spring.onFrame(spring, 1000);
    expect(spring.current / 290).toBeCloseTo(0.037, 2);
    spring.onFrame(spring, 1033);
    expect(spring.current / 290).toBeCloseTo(0.126, 2);
  });

  it("absorbs an early stall at the observed cadence and keeps the same sidebar curve", () => {
    for (const hz of [60, 120]) {
      const frame = 1000 / hz;
      const spring = withTapSpring(310, undefined, SIDEBAR_OMEGA) as unknown as TapSpringFrames;
      spring.onStart(spring, 0, 1000, undefined);
      for (let i = 1; i <= hz / 2; i++) {
        spring.onFrame(spring, 1000 + frame * (i + (i > 1 ? 3 : 0)));
        const phase = 18.4 * (i / hz + 1 / 60);
        expect(spring.current).toBeCloseTo(310 * (1 - (1 + phase) * Math.exp(-phase)), 5);
      }
    }
  });

  it("absorbs a single early sidebar mount stall (frame 1 or frame 2) and follows wall time after", () => {
    const frame = 1000 / 60;
    // Stall on frame 1:
    const spring1 = withTapSpring(290, undefined, SIDEBAR_OMEGA) as unknown as TapSpringFrames;
    spring1.onStart(spring1, 0, 1000, undefined);
    spring1.onFrame(spring1, 1020);
    const mounted1 = 1020 + 37;
    for (const elapsed of [0, frame, 3 * frame, 8 * frame, 11 * frame]) {
      spring1.onFrame(spring1, mounted1 + elapsed);
      const phase = (SIDEBAR_OMEGA * (3 * frame + elapsed)) / 1000;
      expect(spring1.current).toBeCloseTo(290 * (1 - (1 + phase) * Math.exp(-phase)), 5);
    }
    // Stall on frame 2 (after a clean frame 1), followed by a later stall that stays on wall time:
    const spring2 = withTapSpring(290, undefined, SIDEBAR_OMEGA) as unknown as TapSpringFrames;
    spring2.onStart(spring2, 0, 1000, undefined);
    spring2.onFrame(spring2, 1020);
    spring2.onFrame(spring2, 1020 + frame);
    const mounted2 = 1020 + frame + 28;
    for (const elapsed of [0, frame, 3 * frame, 8 * frame]) {
      spring2.onFrame(spring2, mounted2 + elapsed);
      const phase = (SIDEBAR_OMEGA * (4 * frame + elapsed)) / 1000;
      expect(spring2.current).toBeCloseTo(290 * (1 - (1 + phase) * Math.exp(-phase)), 5);
    }
  });

  it("holds through a stall in its first moments instead of jumping", () => {
    const spring = tapSpring(306);
    spring.onStart(spring, 0, 1000, undefined);
    spring.onFrame(spring, 1000);
    const before = spring.current as number;
    // The relaid-out page lands on the UI thread and holds it for 130ms.
    spring.onFrame(spring, 1130);
    expect((spring.current as number) - before).toBeLessThan(40);
  });

  it("turned back on its way, eases out of its speed before it returns, with no jump", () => {
    const opening = { velocity: 2000, lastTimestamp: 1000 };
    const spring = tapSpring(0);
    spring.onStart(spring, 200, 1004, opening);
    const drawn = framesOf(spring, 1000);
    const steps = drawn.map((at, index) => at - (index === 0 ? 200 : drawn[index - 1]!));
    expect(drawn[0]).toBeGreaterThan(200);
    expect(Math.max(...steps.map(Math.abs))).toBeLessThan(40);
    expect(drawn.at(-1)).toBe(0);
  });

  it("goes on from the frame the motion it takes over last drew", () => {
    const spring = tapSpring(0);
    spring.onStart(spring, 100, 1010, { velocity: 0, lastTimestamp: 1000 });
    spring.onFrame(spring, 1000 + 1000 / 60);
    const fromLastFrame = spring.current;
    const fresh = tapSpring(0);
    fresh.onStart(fresh, 100, 1000, undefined);
    fresh.onFrame(fresh, 1000 + 1000 / 60);
    expect(fromLastFrame).toBeCloseTo(fresh.current, 5);
  });
});

describe("createDrawerReveal", () => {
  it("shows the drawer before a tap moves it, and moves it once that has mounted", () => {
    const reveal = createDrawerReveal();
    const notified = vi.fn();
    reveal.subscribe(notified);
    const start = vi.fn();
    reveal.open(start);
    expect(reveal.get()).toBe(true);
    expect(notified).toHaveBeenCalledTimes(1);
    expect(start).not.toHaveBeenCalled();
    reveal.mounted();
    reveal.mounted();
    expect(start).toHaveBeenCalledTimes(1);
    // The drawer moving keeps it shown without another commit.
    reveal.setMoved(true);
    expect(notified).toHaveBeenCalledTimes(1);
    reveal.setMoved(false);
    expect(reveal.get()).toBe(false);
    expect(notified).toHaveBeenCalledTimes(2);
  });

  it("hides again when another tap comes before the drawer moves", () => {
    const reveal = createDrawerReveal();
    const start = vi.fn();
    reveal.open(start);
    reveal.cancel();
    reveal.mounted();
    expect(reveal.get()).toBe(false);
    expect(start).not.toHaveBeenCalled();
  });

  it("stays shown while the drawer is on screen", () => {
    const reveal = createDrawerReveal();
    reveal.setMoved(true);
    reveal.cancel();
    expect(reveal.get()).toBe(true);
  });
});
