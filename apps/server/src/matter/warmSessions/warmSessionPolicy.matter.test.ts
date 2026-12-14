import { describe, expect, it } from "@effect/vitest";

import { planWarmEvictions, WARM_GRACE_MS } from "./warmSessionPolicy.ts";

const nowMs = 10 * 60 * 60 * 1000;
// Ten idle sessions turns used 3..12 minutes ago: all past the grace period.
const used = Array.from({ length: 10 }, (_, index) => ({
  id: `s${index}`,
  lastActiveMs: nowMs - (3 + index) * 60_000,
  prewarmed: false,
}));

describe("planWarmEvictions", () => {
  it("tightens the warm limit with host memory pressure, least recently used first", () => {
    expect(planWarmEvictions({ sessions: used, memory: "none", nowMs })).toEqual(["s9", "s8"]);
    expect(planWarmEvictions({ sessions: used, memory: "elevated", nowMs })).toHaveLength(8);
    expect(planWarmEvictions({ sessions: used, memory: "severe", nowMs })).toHaveLength(10);
  });

  it("keeps a session a turn just used, and closes prewarmed ones first with no grace", () => {
    const fresh = { id: "fresh", lastActiveMs: nowMs - WARM_GRACE_MS + 1, prewarmed: false };
    const prewarmed = { id: "prewarmed", lastActiveMs: nowMs, prewarmed: true };
    const evicted = planWarmEvictions({
      sessions: [...used.slice(0, 7), fresh, prewarmed],
      memory: "none",
      nowMs,
    });
    expect(evicted).toEqual(["prewarmed"]);
    expect(
      planWarmEvictions({ sessions: [...used, fresh], memory: "severe", nowMs }),
    ).not.toContain("fresh");
  });
});
