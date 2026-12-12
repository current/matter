import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

import {
  createBotComputerSession,
  initialComputerView,
  type ComputerState,
} from "./botComputerSession";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const legacy: ComputerState = { controller: "bot", site: null, egress: null, peers: [] };
const awake: ComputerState = { ...legacy, awake: true };
const sleeping: ComputerState = { ...awake, awake: false };

function setup() {
  let view = initialComputerView;
  let ticket = 0;
  const read = vi.fn(async () => awake);
  const change = vi.fn(async () => awake);
  const viewer = vi.fn(async (input: boolean) => (input ? "control" : "watch") + ++ticket);
  const session = createBotComputerSession({
    read,
    change,
    viewer,
    onChangeError: vi.fn(),
    publish: (next) => {
      view = next;
    },
  });
  return { session, read, change, viewer, current: () => view };
}

it("checks for sleep before attaching, including on retry and after backgrounding", async () => {
  const { session, read, change, viewer, current } = setup();
  read.mockResolvedValue(sleeping);
  await session.resume();
  await vi.advanceTimersToNextTimerAsync();
  await session.resume();
  session.pause();
  await session.resume();
  expect(current().phase).toBe("sleeping");
  expect(viewer).not.toHaveBeenCalled();
  expect(change).not.toHaveBeenCalled();

  await session.change({ awake: true });
  expect(current().url).toBe("watch1");
  session.viewerEvent("watch1", "connected");
  const poll = Promise.withResolvers<ComputerState>();
  read.mockReturnValueOnce(poll.promise);
  await vi.advanceTimersToNextTimerAsync();
  change.mockResolvedValueOnce(sleeping);
  await session.change({ awake: false });
  poll.resolve(awake);
  await vi.advanceTimersByTimeAsync(0);
  expect(current()).toMatchObject({ phase: "sleeping", url: null });
  expect(viewer).toHaveBeenCalledTimes(1);

  read.mockResolvedValueOnce(awake);
  await vi.advanceTimersToNextTimerAsync();
  expect(current().url).toBe("watch2");
  session.viewerEvent("watch2", "disconnected");
  await vi.advanceTimersToNextTimerAsync();
  expect(current().phase).toBe("sleeping");
  expect(viewer).toHaveBeenCalledTimes(2);
  expect(change).toHaveBeenCalledTimes(2);
});

it("changes to a fresh apps stream and returns to the browser after revocation", async () => {
  const { session, read, change, viewer, current } = setup();
  read.mockResolvedValue({ ...awake, desktopApps: true });
  await session.resume();
  await session.showApps(true);
  expect(viewer).toHaveBeenLastCalledWith(false, true);
  expect(current()).toMatchObject({ apps: true, url: "watch2" });
  session.viewerEvent("watch1", "disconnected");
  session.viewerEvent("watch2", "connected");
  read.mockResolvedValue(awake);
  await vi.advanceTimersToNextTimerAsync();
  expect(viewer).toHaveBeenLastCalledWith(false, false);
  expect(current()).toMatchObject({ apps: false, url: "watch3" });
  await session.showApps(true);
  expect(viewer).toHaveBeenCalledTimes(3);
  expect(change).not.toHaveBeenCalled();
});

it("drops a stale ticket and WebView messages, and yields even with a broken viewer", async () => {
  const { session, read, change, viewer, current } = setup();
  const pending = Promise.withResolvers<string>();
  viewer.mockReturnValueOnce(pending.promise);
  const first = session.resume();
  await vi.advanceTimersByTimeAsync(0);
  session.pause();
  pending.resolve("expired");
  await first;
  expect(current().url).toBeNull();

  read.mockResolvedValue({ ...awake, controller: "you" });
  await session.resume();
  session.viewerEvent("control1", "disconnected");
  await vi.advanceTimersToNextTimerAsync();
  session.viewerEvent("control1", "disconnected");
  expect(current().url).toBe("control2");
  session.viewerEvent("control2", "disconnected");
  await session.change({ take: false });
  expect(current().url).toBe("watch3");
  expect(change).toHaveBeenCalledExactlyOnceWith({ take: false });
});

it("bounds retries even when every viewer briefly connects, then allows manual retry", async () => {
  const { session, current, viewer } = setup();
  await session.resume();
  for (const url of ["watch1", "watch2", "watch3", "watch4"]) {
    session.viewerEvent(url, "connected");
    session.viewerEvent(url, "disconnected");
    await vi.advanceTimersToNextTimerAsync();
  }
  expect(current().phase).toBe("disconnected");
  expect(viewer).toHaveBeenCalledTimes(4);
  expect(vi.getTimerCount()).toBe(0);
  await session.resume();
  expect(current().url).toBe("watch5");
});

it("waits for a real handshake on new hosts but accepts page load on old ones", async () => {
  const { session, current, read } = setup();
  await session.resume();
  session.viewerEvent("watch1", "loaded");
  expect(current().phase).toBe("connecting");
  await vi.advanceTimersToNextTimerAsync();
  expect(current().phase).toBe("reconnecting");
  read.mockResolvedValue(legacy);
  await vi.advanceTimersToNextTimerAsync();
  session.viewerEvent("watch2", "loaded");
  expect(current().phase).toBe("connected");
});

it("reads back an uncertain takeover without repeating it and follows another device's lease", async () => {
  const { session, read, change, current } = setup();
  await session.resume();
  session.viewerEvent("watch1", "connected");
  change.mockRejectedValueOnce(new Error("timeout"));
  read
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValueOnce({ ...awake, controller: "you" });
  await session.change({ take: true });
  await vi.advanceTimersToNextTimerAsync();
  expect(current().url).toBe("control2");
  session.viewerEvent("control2", "connected");
  read.mockResolvedValueOnce({ ...awake, controller: "another-device" });
  await vi.advanceTimersToNextTimerAsync();
  expect(current().url).toBe("watch3");
  expect(change).toHaveBeenCalledExactlyOnceWith({ take: true });
});
