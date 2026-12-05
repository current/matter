import { describe, expect, it } from "vite-plus/test";

import { bottomNavMetrics, bottomNavPillOffset } from "./bottomNavLayout";

const phone = { availableWidth: 402, bottomInset: 34 };

describe("bottomNavMetrics", () => {
  it("matches the reference capsule with three items at default text size", () => {
    const metrics = bottomNavMetrics({ ...phone, count: 3, fontScale: 1 });
    expect(metrics.width).toBeCloseTo(271.1, 1);
    expect(metrics.pillWidth).toBeCloseTo(95.7, 1);
    expect(metrics).toMatchObject({
      height: 63,
      pillHeight: 53,
      spacing: 82.7,
      iconSize: 27,
      bottom: 19,
    });
    expect(metrics.reserved).toBe(19 + 63 + 8);
  });

  it("grows icons up to 1.5× and no further", () => {
    const large = bottomNavMetrics({ ...phone, count: 3, fontScale: 1.35 });
    const largest = bottomNavMetrics({ ...phone, count: 3, fontScale: 3.1 });
    expect(large.iconSize).toBe(36);
    expect(largest.iconSize).toBe(40);
    expect(largest.pillHeight).toBeGreaterThan(53);
  });

  it("keeps four large items clear of the screen edges", () => {
    const metrics = bottomNavMetrics({ ...phone, count: 4, fontScale: 3.1 });
    expect(metrics.width).toBeLessThanOrEqual(402 - 32);
    expect(metrics.pillWidth).toBeGreaterThanOrEqual(44);
  });

  it("at its widest, shares the composer's layout margins", () => {
    const metrics = bottomNavMetrics({
      availableWidth: 440,
      bottomInset: 34,
      count: 5,
      fontScale: 1,
    });
    expect(metrics.width).toBeCloseTo(440 - 40, 5);
  });

  it("sits above the screen edge on devices without a home indicator", () => {
    expect(
      bottomNavMetrics({ availableWidth: 375, bottomInset: 0, count: 3, fontScale: 1 }).bottom,
    ).toBe(16);
  });
});

describe("bottomNavPillOffset", () => {
  it("lines the pill up under each slot", () => {
    const metrics = bottomNavMetrics({ ...phone, count: 3, fontScale: 1 });
    expect(bottomNavPillOffset(metrics, 0)).toBeCloseTo(5, 1);
    expect(bottomNavPillOffset(metrics, 2)).toBeCloseTo(5 + 2 * 82.7, 1);
    expect(bottomNavPillOffset(metrics, 2) + metrics.pillWidth).toBeCloseTo(
      metrics.width - metrics.inset,
      5,
    );
  });
});
