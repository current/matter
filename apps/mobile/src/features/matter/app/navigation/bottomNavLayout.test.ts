import { describe, expect, it } from "vite-plus/test";

import { bottomNavMetrics, bottomNavPillOffset } from "./bottomNavLayout";

const phone = { availableWidth: 402, bottomInset: 34 };

describe("bottomNavMetrics", () => {
  it("matches the reference capsule with three items at default text size", () => {
    const metrics = bottomNavMetrics({ ...phone, count: 3, fontScale: 1 });
    expect(metrics).toMatchObject({
      width: 275,
      height: 62,
      pillWidth: 97,
      pillHeight: 53,
      spacing: 84.5,
      iconSize: 23,
      bottom: 19,
    });
    expect(metrics.reserved).toBe(19 + 62 + 8);
  });

  it("grows icons up to 1.5× and no further", () => {
    const large = bottomNavMetrics({ ...phone, count: 3, fontScale: 1.35 });
    const largest = bottomNavMetrics({ ...phone, count: 3, fontScale: 3.1 });
    expect(large.iconSize).toBe(31);
    expect(largest.iconSize).toBe(35);
    expect(largest.pillHeight).toBeGreaterThan(53);
  });

  it("keeps four large items clear of the screen edges", () => {
    const metrics = bottomNavMetrics({ ...phone, count: 4, fontScale: 3.1 });
    expect(metrics.width).toBeLessThanOrEqual(402 - 32);
    expect(metrics.pillWidth).toBeGreaterThanOrEqual(44);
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
    expect(bottomNavPillOffset(metrics, 0)).toBe(4.5);
    expect(bottomNavPillOffset(metrics, 2)).toBe(4.5 + 2 * 84.5);
    expect(bottomNavPillOffset(metrics, 2) + metrics.pillWidth).toBeLessThanOrEqual(
      metrics.width - metrics.inset,
    );
  });
});
