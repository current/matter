import * as Clipboard from "expo-clipboard";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

import {
  createBotComputerSession,
  initialComputerView,
  type ComputerState,
} from "./botComputerSession";
import type { PhonePreview, PhoneTextIO } from "./botComputerText";

vi.mock("expo-clipboard", () => ({
  StringFormat: { PLAIN_TEXT: "plainText" },
  getStringAsync: vi.fn(),
  setStringAsync: vi.fn(),
}));
vi.mock("expo-crypto", () => {
  let counter = 0;
  return { randomUUID: () => `AAAAAAAA-0000-4000-8000-${String(++counter).padStart(12, "0")}` };
});

beforeEach(() => {
  vi.useFakeTimers();
  vi.mocked(Clipboard.getStringAsync).mockReset().mockResolvedValue(marker);
  vi.mocked(Clipboard.setStringAsync).mockReset().mockResolvedValue(true);
});
afterEach(() => vi.useRealTimers());

const legacy: ComputerState = { controller: "bot", site: null, egress: null, peers: [] };
const awake: ComputerState = { ...legacy, awake: true };
const sleeping: ComputerState = { ...awake, awake: false };

function setup(phone?: PhoneTextIO) {
  const published: (typeof initialComputerView)[] = [];
  let view = initialComputerView;
  let ticket = 0;
  const read = vi.fn(async () => awake);
  const change = vi.fn(async () => awake);
  const viewer = vi.fn(async (input: boolean) => (input ? "control" : "watch") + ++ticket);
  const session = createBotComputerSession({
    ...(phone ? { phone } : {}),
    read,
    change,
    viewer,
    onChangeError: vi.fn(),
    publish: (next) => {
      view = next;
      published.push(next);
    },
  });
  return { session, read, change, viewer, published, current: () => view };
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

const marker = "  synthetic phone text 🌳\nnext line  ";
const source = "https://example.test/viewer";
const url = source + "#phoneText=1&input=1";

async function phoneSession(mode: "browser" | "desktop" = "browser") {
  const webView = { postMessage: vi.fn<(message: string) => void>() };
  const confirm = vi.fn<(preview: PhonePreview) => void>();
  const failed = vi.fn();
  const viewer = vi.fn<PhoneTextIO["viewer"]>(() => webView);
  const fixture = setup({ viewer, confirm, failed });
  const { session, current } = fixture;
  const text = session.text!;
  fixture.read.mockResolvedValue({
    ...awake,
    controller: "you",
    mode,
    desktopApps: mode === "desktop",
  });
  let ticket = 0;
  fixture.viewer
    .mockResolvedValueOnce(url)
    .mockImplementation(async (input) =>
      input ? url + "&ticket=" + ++ticket : source + "#input=0",
    );
  await session.resume();
  session.viewerEvent(url, "connected");
  const message = (event: object, from = source) => text.message(url, from, JSON.stringify(event));
  const ready = (revision: number) => message({ type: "phoneReady", mode, revision });
  ready(1);
  const start = (action: "paste" | "copy") => text.start(current().phoneTarget!, action);
  const request = () => JSON.parse(webView.postMessage.mock.lastCall![0]) as { id: string };
  const reply = (data: object) =>
    message({ type: "phoneResult", revision: 1, id: request().id, ok: true, ...data });
  const preview = () => confirm.mock.lastCall![0];
  return {
    ...fixture,
    text,
    start,
    viewer,
    confirm,
    failed,
    post: webView.postMessage,
    message,
    ready,
    reply,
    request,
    preview,
  };
}

it("requires an opted-in controller and a matching live viewer capability", async () => {
  const { session, text, current, message, ready, read, post } = await phoneSession();
  const target = current().phoneTarget!;
  message({ type: "phoneReady", mode: "desktop", revision: 2 });
  expect(current().phoneTarget).toBeNull();
  ready(Number.MAX_SAFE_INTEGER + 1);
  expect(current().phoneTarget).toBeNull();
  ready(1);
  await text.start(target, "paste");
  expect(Clipboard.getStringAsync).not.toHaveBeenCalled();

  read.mockResolvedValue({ ...awake, mode: "browser", controller: "bot" });
  await session.resume();
  const watch = current().url!;
  session.viewerEvent(watch, "connected");
  const announcement = JSON.stringify({ type: "phoneReady", mode: "browser", revision: 2 });
  text.message(watch, source, announcement);
  expect(current().phoneTarget).toBeNull();

  read.mockResolvedValue({ ...legacy, controller: "you" });
  await session.resume();
  const old = current().url!;
  session.viewerEvent(old, "loaded");
  expect(current().phase).toBe("connected");
  text.message(old, source, announcement);
  expect(current().phoneTarget).toBeNull();
  expect(post).not.toHaveBeenCalled();
  expect(Clipboard.getStringAsync).not.toHaveBeenCalled();
  expect(Clipboard.setStringAsync).not.toHaveBeenCalled();
});

it("previews one plain-text snapshot locally before sending it once to the same target", async () => {
  const { start, post, preview, request, reply, current, published } = await phoneSession();
  expect(Clipboard.getStringAsync).not.toHaveBeenCalled();
  await start("paste");
  const canceled = preview();
  canceled.onCancel();
  await start("paste");
  canceled.onConfirm();
  expect(post).not.toHaveBeenCalled();
  expect(preview().value).toBe(marker);
  preview().onConfirm();
  preview().onConfirm();
  expect(Clipboard.getStringAsync).toHaveBeenCalledTimes(2);
  expect(Clipboard.getStringAsync).toHaveBeenLastCalledWith({ preferredFormat: "plainText" });
  expect(post).toHaveBeenCalledTimes(1);
  expect(request()).toEqual({
    type: "phoneInsert",
    id: expect.stringMatching(/^[a-f0-9-]{36}$/),
    revision: 1,
    value: marker,
  });
  reply({});
  expect(current().phoneBusy).toBe(false);
  expect(Clipboard.setStringAsync).not.toHaveBeenCalled();
  expect(JSON.stringify(published)).not.toContain("synthetic phone text");
});

it("accepts only the requested selection, and writes it locally on confirmation once", async () => {
  const { start, message, confirm, reply, preview, request, published } = await phoneSession();
  const unsolicited = { type: "phoneResult", revision: 1, id: "none", ok: true, value: marker };
  message(unsolicited);
  await start("copy");
  const original = request();
  expect(original).toEqual({ type: "phoneSelection", id: expect.any(String), revision: 1 });
  message({ ...unsolicited, id: original.id }, "https://other.test/viewer");
  reply({ revision: 2, value: marker });
  reply({ id: "none", value: marker });
  expect(confirm).not.toHaveBeenCalled();
  reply({ value: marker });
  reply({ value: "second" });
  expect(confirm).toHaveBeenCalledTimes(1);
  expect(Clipboard.setStringAsync).not.toHaveBeenCalled();
  preview().onCancel();
  await start("copy");
  expect(request().id).not.toBe(original.id);
  reply({ id: original.id, value: "stale" });
  reply({ value: marker });
  expect(preview().value).toBe(marker);
  preview().onConfirm();
  preview().onConfirm();
  expect(Clipboard.setStringAsync).toHaveBeenCalledExactlyOnceWith(marker, {
    ios: { localOnly: true },
  });
  expect(Clipboard.getStringAsync).not.toHaveBeenCalled();
  expect(JSON.stringify(published)).not.toContain("synthetic phone text");
});

it("ignores late reads, selections and alerts across navigation, loss of access and reconnect", async () => {
  const { start, session, viewer, current, ready, confirm, post, preview, reply } =
    await phoneSession();
  const read = Promise.withResolvers<string>();
  vi.mocked(Clipboard.getStringAsync).mockReturnValueOnce(read.promise);
  const paste = start("paste");
  ready(0);
  ready(1);
  read.resolve(marker);
  await paste;
  expect(confirm).not.toHaveBeenCalled();

  await start("copy");
  await vi.advanceTimersByTimeAsync(10_001);
  reply({ value: marker });
  expect(confirm).not.toHaveBeenCalled();
  await start("copy");
  reply({ value: marker });
  ready(2);
  preview().onConfirm();
  expect(Clipboard.setStringAsync).not.toHaveBeenCalled();

  post.mockClear();
  await start("paste");
  session.viewerEvent(url, "loading");
  preview().onConfirm();
  ready(3);
  await start("paste");
  viewer.mockReturnValueOnce(null);
  preview().onConfirm();
  await start("paste");
  await vi.advanceTimersByTimeAsync(61_000);
  preview().onConfirm();
  await start("paste");
  session.viewerEvent(url, "disconnected");
  await vi.advanceTimersToNextTimerAsync();
  preview().onConfirm();
  ready(4);
  expect(current().phoneTarget).toBeNull();
  expect(post).not.toHaveBeenCalled();
});

it("invalidates native confirmations on background, give-back, Documents and surface changes", async () => {
  vi.mocked(Clipboard.getStringAsync).mockResolvedValue("one line");
  const { start, session, post, text, preview, current, message, confirm } =
    await phoneSession("desktop");
  const target = current().phoneTarget!;
  await start("paste");
  text.cancel();
  preview().onConfirm();
  await start("paste");
  await session.showApps(true);
  preview().onConfirm();
  const apps = current().url!;
  session.viewerEvent(apps, "connected");
  text.message(apps, apps, JSON.stringify({ type: "phoneReady", mode: "desktop", revision: 1 }));
  await start("paste");
  session.pause();
  await session.resume();
  preview().onConfirm();
  const next = current().url!;
  session.viewerEvent(next, "connected");
  text.message(next, next, JSON.stringify({ type: "phoneReady", mode: "desktop", revision: 1 }));
  await start("paste");
  await session.change({ take: false });
  preview().onConfirm();
  expect(confirm).toHaveBeenCalledTimes(4);
  message({ type: "phoneReady", mode: "desktop", revision: 2 });
  await text.start(target, "paste");
  expect(current().phoneTarget).toBeNull();
  expect(post).not.toHaveBeenCalled();
});

it("refuses desktop selection, denied reads, oversize text and multiline typing", async () => {
  const { start, confirm, post, preview, failed, request } = await phoneSession("desktop");
  await start("copy");
  vi.mocked(Clipboard.getStringAsync)
    .mockRejectedValueOnce(new Error(marker))
    .mockResolvedValueOnce("a".repeat(513))
    .mockResolvedValueOnce(marker)
    .mockResolvedValueOnce("one line");
  await start("paste");
  await start("paste");
  await start("paste");
  expect(failed.mock.calls).toEqual([[], [], []]);
  expect(confirm).not.toHaveBeenCalled();
  expect(post).not.toHaveBeenCalled();
  await start("paste");
  preview().onConfirm();
  expect(request()).toMatchObject({ type: "phoneInsert", value: "one line" });
});
