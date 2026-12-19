import { describe, expect, it } from "vite-plus/test";

import {
  formatBotTimeDivider,
  formatDayAwareTimestamp,
  formatUpcomingTimestamp,
} from "./timestampFormat";

describe("timestamps in an explicit time zone", () => {
  // 23:00 UTC on July 1 is 7 PM on July 1 in New York, whatever the host zone.
  const now = Date.parse("2026-07-01T23:00:00.000Z");
  const zone = "America/New_York";

  it("picks relative days from the calendar in that zone", () => {
    expect(formatUpcomingTimestamp("2026-07-02T00:30:00.000Z", "12-hour", now, zone)).not.toMatch(
      /tomorrow/,
    );
    expect(formatUpcomingTimestamp("2026-07-02T05:30:00.000Z", "12-hour", now, zone)).toMatch(
      /^tomorrow at /,
    );
    expect(formatDayAwareTimestamp("2026-07-01T03:30:00.000Z", "12-hour", now, zone)).toMatch(
      /^yesterday at /,
    );
  });

  it("formats centered bot chat time dividers for today, yesterday, and older dates", () => {
    expect(formatBotTimeDivider("2026-07-01T15:27:00.000Z", "12-hour", now, zone)).toBe(
      "Today 11:27 AM",
    );
    expect(formatBotTimeDivider("2026-06-30T12:29:00.000Z", "12-hour", now, zone)).toBe(
      "Yesterday 8:29 AM",
    );
    expect(formatBotTimeDivider("2026-06-20T16:05:00.000Z", "12-hour", now, zone)).toBe(
      "Jun 20, 12:05 PM",
    );
  });
});
