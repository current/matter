import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

import {
  createRootPageWatch,
  ROOT_PAGE_FIRST_CHECK_MS,
  ROOT_PAGE_RECHECK_MS,
} from "./rootPageWatch";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

function watchPage(missing: (remounts: number) => boolean) {
  const remount = vi.fn();
  const watch = createRootPageWatch(
    () => Promise.resolve(missing(remount.mock.calls.length)),
    remount,
  );
  return { remount, watch };
}

it("replaces a stack whose page stays missing, in bounded time, until it shows", async () => {
  const { remount, watch } = watchPage((remounts) => remounts < 1);
  watch.changed();
  await vi.advanceTimersByTimeAsync(ROOT_PAGE_FIRST_CHECK_MS - 1);
  // Changes that keep coming don't put the check off.
  watch.changed();
  await vi.advanceTimersByTimeAsync(1);
  expect(remount).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(ROOT_PAGE_RECHECK_MS);
  expect(remount).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(60_000);
  expect(remount).toHaveBeenCalledTimes(1);
});

it("leaves a page alone that was only on its way, and stops replacing one that never shows", async () => {
  let looks = 0;
  const late = watchPage(() => ++looks === 1);
  late.watch.changed();
  await vi.advanceTimersByTimeAsync(60_000);
  expect(late.remount).not.toHaveBeenCalled();

  const never = watchPage(() => true);
  never.watch.changed();
  await vi.advanceTimersByTimeAsync(60_000);
  never.watch.changed();
  await vi.advanceTimersByTimeAsync(60_000);
  expect(never.remount).toHaveBeenCalledTimes(3);
});
