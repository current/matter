import { expect, it } from "vite-plus/test";

import { titleFitsBesideTime } from "./textEms";

it("gives a sideways sidebar's title the whole line only when it needs it", () => {
  const fits = (title: string, over: { marks?: number; time?: string; ticks?: boolean } = {}) =>
    titleFitsBesideTime({
      title,
      unread: false,
      marks: 0,
      time: "9:03 PM",
      ticks: false,
      room: 216,
      textScale: 1,
      ...over,
    });
  expect(fits("Fix sign-in")).toBe(true);
  expect(fits("Add rate limiting to the public API")).toBe(false);
  // A run's clock going from 9m to 10m leaves the title where it is.
  const working = "Ship the new docs site";
  expect(fits(working, { time: "9m", ticks: true })).toBe(
    fits(working, { time: "10m", ticks: true }),
  );
});
