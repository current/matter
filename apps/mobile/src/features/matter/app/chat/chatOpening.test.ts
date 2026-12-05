import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

import { afterChatPageDrawn, chatOpeningKey, chatPageDrawn, chatPageGone } from "./chatOpening";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const key = (thread: string) => chatOpeningKey("env", thread);

it("waits for the chat's first page, then runs once", () => {
  const run = vi.fn();
  afterChatPageDrawn(key("waits"), run, 700);
  chatPageDrawn(key("other"));
  expect(run).not.toHaveBeenCalled();
  chatPageDrawn(key("waits"));
  expect(run).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(700);
  expect(run).toHaveBeenCalledTimes(1);
  chatPageGone(key("waits"));
  chatPageGone(key("other"));
});

it("runs at once for a chat that has drawn, until it is gone", () => {
  const run = vi.fn();
  chatPageDrawn(key("shown"));
  afterChatPageDrawn(key("shown"), run, 700);
  expect(run).toHaveBeenCalledTimes(1);
  chatPageGone(key("shown"));
  afterChatPageDrawn(key("shown"), run, 700);
  expect(run).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(700);
  expect(run).toHaveBeenCalledTimes(2);
});

it("gives up waiting after the limit", () => {
  const run = vi.fn();
  afterChatPageDrawn(key("slow"), run, 700);
  vi.advanceTimersByTime(699);
  expect(run).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(run).toHaveBeenCalledTimes(1);
  chatPageDrawn(key("slow"));
  expect(run).toHaveBeenCalledTimes(1);
  chatPageGone(key("slow"));
});

it("runs nothing once cancelled", () => {
  const run = vi.fn();
  const cancel = afterChatPageDrawn(key("cancelled"), run, 700);
  cancel();
  chatPageDrawn(key("cancelled"));
  vi.advanceTimersByTime(700);
  expect(run).not.toHaveBeenCalled();
  chatPageGone(key("cancelled"));
});

it("counts a chat shown in two places as drawn until both are gone", () => {
  const run = vi.fn();
  chatPageDrawn(key("twice"));
  chatPageDrawn(key("twice"));
  chatPageGone(key("twice"));
  afterChatPageDrawn(key("twice"), run, 700);
  expect(run).toHaveBeenCalledTimes(1);
  chatPageGone(key("twice"));
});
