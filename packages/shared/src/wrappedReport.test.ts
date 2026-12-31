import type { WrappedHistory } from "@t3tools/contracts/wrapped";
import { describe, expect, it } from "vite-plus/test";

import { EVERYONE } from "./wrappedEveryone.ts";
import { buildWrappedReport } from "./wrappedReport.ts";

const HOUR = 3_600_000;
const FIRST = Date.parse("2026-12-01T10:00:00.000Z");

/** Ten prompts a day for ten days, and `agents` runs that all go at the same time. */
const history = (agents: number): WrappedHistory => ({
  threads: ["thread"],
  models: [{ name: "Opus 5.5", family: "claude" }],
  prompts: Array.from({ length: 100 }, (_, index) => ({
    t: 0,
    at: FIRST + Math.floor(index / 10) * 24 * HOUR + (index % 10) * 60_000,
    f: "claude" as const,
    m: 0,
  })),
  settled: [],
  turns: Array.from({ length: agents }, () => [0, FIRST, FIRST + HOUR] as const),
  tasks: [],
});

describe("buildWrappedReport", () => {
  it("takes the title from the person's own numbers", () => {
    const report = buildWrappedReport([history(12)], "UTC");
    expect(report.title).toBe("airTrafficController");
    expect(report.highlight).toEqual({ stat: "agentsAtOnce", value: 12 });
    expect(buildWrappedReport([history(2)], "UTC").title).toBe("regular");
  });

  // Upstream ships how T3 Code's users rank, and a sync could bring it back.
  it("knows nothing about other people", () => {
    expect(Object.keys(EVERYONE)).toEqual(["launched"]);
    expect(JSON.stringify(buildWrappedReport([history(40)], "UTC"))).not.toMatch(
      /ranking|percent|typical|compared/i,
    );
  });
});
