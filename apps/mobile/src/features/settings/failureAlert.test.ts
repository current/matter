import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

import { createFailureAlert } from "./failureAlert";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

it("names machines that fail together in one alert, and never stacks a later one on it", () => {
  const shown: Array<{ message: string; closed: () => void }> = [];
  const report = createFailureAlert();
  const fail = (line: string) =>
    report(line, (message, closed) => void shown.push({ message, closed }));
  const messages = () => shown.map(({ message }) => message);

  fail("A: offline");
  fail("B: offline");
  vi.advanceTimersByTime(1_000);
  expect(messages()).toEqual(["A: offline\n\nB: offline"]);

  fail("C: no answer");
  fail("D: no answer");
  vi.advanceTimersByTime(1_000);
  expect(shown).toHaveLength(1);
  shown[0]!.closed();
  vi.advanceTimersByTime(1_000);
  expect(messages()[1]).toBe("C: no answer\n\nD: no answer");
});
