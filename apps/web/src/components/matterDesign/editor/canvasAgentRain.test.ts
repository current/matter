import { describe, expect, it } from "vite-plus/test";
import { createRain, rainIntensity, RAIN_REST, stepRain } from "./canvasAgentRain";

describe("agent rain", () => {
  it("starts the same every time, with columns out of step", () => {
    const rain = createRain(32);
    expect(rain).toEqual(createRain(32));
    expect(new Set(rain.map((column) => column.speed.toFixed(3))).size).toBeGreaterThan(24);
    expect(new Set(rain.map((column) => column.head.toFixed(3))).size).toBeGreaterThan(24);
    for (const column of rain) {
      expect(column.speed).toBeGreaterThanOrEqual(0.75);
      expect(column.speed).toBeLessThanOrEqual(1.25);
    }
  });

  it("moves each drop down by its own drifting speed", () => {
    const rain = createRain(8).map((column) => ({ ...column, head: 0 }));
    const early = stepRain(rain, 33, 0);
    const later = stepRain(rain, 33, 4000);
    for (const [index, column] of early.entries()) {
      expect(column.head).toBeGreaterThan(0);
      // 3.2 rows a second × 0.75–1.25 speed × 0.8–1.2 drift, over 33 ms.
      expect(column.head).toBeGreaterThan(3.2 * 0.75 * 0.8 * 0.033 - 1e-9);
      expect(column.head).toBeLessThan(3.2 * 1.25 * 1.2 * 0.033 + 1e-9);
      // The drift changes a column's speed over time.
      expect(later[index]!.head).not.toBeCloseTo(column.head, 6);
    }
    expect(early[0]!.head).not.toBeCloseTo(early[1]!.head, 6);
  });

  it("wraps a drop back above the strip once its trail and rest have passed", () => {
    let rain = createRain(4);
    const heads: number[] = [];
    for (let step = 0; step < 300; step++) {
      rain = stepRain(rain, 33, step * 33);
      heads.push(rain[0]!.head);
    }
    expect(Math.min(...heads)).toBeLessThan(0);
    expect(Math.max(...heads)).toBeLessThan(2 + 1.6 + 3);
    expect(heads.some((head, index) => index > 0 && head < heads[index - 1]!)).toBe(true);
  });

  it("caps a long gap to one step, so a hidden window doesn't jump", () => {
    const rain = createRain(1).map((column) => ({ ...column, head: 0 }));
    expect(stepRain(rain, 10_000, 0)[0]!.head).toBeCloseTo(stepRain(rain, 100, 0)[0]!.head, 9);
    expect(stepRain(rain, -5, 0)[0]).toBe(rain[0]);
  });

  it("lights the head brightest and fades the trail to rest", () => {
    expect(rainIntensity(1, 1)).toBe(1);
    expect(rainIntensity(1.5, 1)).toBeLessThan(1);
    expect(rainIntensity(1.5, 1)).toBeGreaterThan(rainIntensity(2.5, 1));
    expect(rainIntensity(5, 1)).toBe(RAIN_REST);
    expect(rainIntensity(-1, 1)).toBe(RAIN_REST);
    // The leading edge softens in over half a row.
    expect(rainIntensity(0.75, 1)).toBeGreaterThan(RAIN_REST);
    expect(rainIntensity(0.75, 1)).toBeLessThan(1);
    for (let head = -1; head < 6; head += 0.1)
      for (const row of [0, 1]) {
        expect(rainIntensity(head, row)).toBeGreaterThanOrEqual(RAIN_REST);
        expect(rainIntensity(head, row)).toBeLessThanOrEqual(1);
      }
  });
});
