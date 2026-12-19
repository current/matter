import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("react-native-reanimated", () => ({
  Easing: { out: (fn: unknown) => fn, cubic: (t: number) => t },
  ReduceMotion: { Never: "never" },
}));

const { MATTER_REDUCED_FADE_MS, MATTER_SPRING } = await import("./chatMotion");

/** Where a critically damped spring from 1 to 0 stands after `t` seconds, at `omega` rad/s. */
const criticallyDamped = (omega: number, t: number) => (1 + omega * t) * Math.exp(-omega * t);

describe("chat motion timing", () => {
  it("settles every height change within half a second, however far it goes", () => {
    expect(MATTER_SPRING.dampingRatio).toBe(1);
    // Reanimated settles a perceptual duration in 1.5 times it, to a 6e-9 energy fraction.
    const settleS = (MATTER_SPRING.duration * 1.5) / 1000;
    expect(settleS).toBeLessThanOrEqual(0.55);
    // Solve (1 + ωt)e^(-ωt) = √6e-9 for ω: the spring's stiffness depends only on its duration.
    let omega = 1;
    while (criticallyDamped(omega, settleS) > Math.sqrt(6e-9)) omega += 0.01;
    // The share of the way left at 350ms is the same for a 20pt move and an 800pt one.
    for (const distance of [20, 800]) {
      expect(distance * criticallyDamped(omega, 0.35)).toBeLessThan(distance * 0.01);
    }
  });

  it("keeps Reduce Motion's cross-fade within Apple's fade range", () => {
    expect(MATTER_REDUCED_FADE_MS).toBeGreaterThanOrEqual(200);
    expect(MATTER_REDUCED_FADE_MS).toBeLessThanOrEqual(250);
  });
});
