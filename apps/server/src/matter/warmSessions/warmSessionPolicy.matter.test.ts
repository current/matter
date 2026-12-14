import { describe, expect, it } from "@effect/vitest";

import { planWarmEvictions, WARM_GRACE_MS } from "./warmSessionPolicy.ts";

const nowMs = 10 * 60 * 60 * 1000;
// Ten idle sessions, last used 3..12 minutes ago: all past the grace period.
const idle = Array.from({ length: 10 }, (_, index) => ({
  id: `s${index}`,
  lastActiveMs: nowMs - (3 + index) * 60_000,
}));

describe("planWarmEvictions", () => {
  it("tightens the warm limit with host memory pressure, least recently used first", () => {
    expect(planWarmEvictions({ sessions: idle, memory: "none", nowMs })).toEqual(["s9", "s8"]);
    expect(planWarmEvictions({ sessions: idle, memory: "elevated", nowMs })).toHaveLength(8);
    expect(planWarmEvictions({ sessions: idle, memory: "severe", nowMs })).toHaveLength(10);
  });

  it("never closes a session used within the grace period", () => {
    const fresh = { id: "fresh", lastActiveMs: nowMs - WARM_GRACE_MS + 1 };
    expect(
      planWarmEvictions({ sessions: [...idle, fresh], memory: "severe", nowMs }),
    ).not.toContain("fresh");
  });
});
