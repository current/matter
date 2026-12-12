// @effect-diagnostics nodeBuiltinImport:off -- In-memory pipes stand in for the Linux display helper.
import * as NodeEvents from "node:events";
import * as NodeStream from "node:stream";
import type { BrowserContext, Page } from "playwright-core";
import { expect, it, vi } from "vite-plus/test";
import { botBrowser } from "./BotBrowser.ts";
import { launchBotDesktop } from "./BotDesktop.ts";

const { spawn, persistent } = vi.hoisted(() => ({ spawn: vi.fn(), persistent: vi.fn() }));
vi.mock("node:child_process", () => ({ spawn }));
vi.mock("node:fs/promises", () => ({ mkdir: vi.fn() }));
vi.mock("node:module", () => ({
  createRequire: () => () => ({ chromium: { launchPersistentContext: persistent } }),
}));

function setup() {
  const display = Object.assign(new NodeEvents.EventEmitter(), {
    stdin: new NodeStream.PassThrough(),
    stdout: new NodeStream.PassThrough(),
  });
  display.stdin.once("finish", () => display.emit("close"));
  const context = Object.assign(new NodeEvents.EventEmitter(), {
    pages: () => [],
    isClosed: () => false,
    close: vi.fn(async () => {
      context.emit("close");
    }),
  });
  spawn.mockReturnValueOnce(display);
  persistent.mockReset().mockResolvedValue(context);
  const start = (site?: string) => {
    const pending = launchBotDesktop("/profile", undefined, site);
    display.stdout.write(
      JSON.stringify({
        display: ":1",
        authority: "/display",
        watch: "watch",
        control: "control",
      }) + "\n",
    );
    return pending;
  };
  return { start, context, display };
}

it("focuses a late restored sign-in frame without navigating or adding a startup tab", async () => {
  const { start, context, display } = setup();
  const waiting = Promise.withResolvers<void>();
  context.pages = () => {
    waiting.resolve();
    return [];
  };
  const pending = start("login.example.org");
  await waiting.promise;
  const page = { bringToFront: vi.fn(async () => {}) };
  context.emit("framenavigated", {
    url: () => "https://login.example.org/challenge",
    page: () => page,
  });
  const desktop = await pending;
  expect(page.bringToFront).toHaveBeenCalledOnce();
  expect(context.listenerCount("framenavigated")).toBe(0);
  expect(persistent).toHaveBeenCalledWith(
    "/profile",
    expect.objectContaining({
      headless: false,
      chromiumSandbox: true,
      args: expect.arrayContaining(["--restore-last-session"]),
      ignoreDefaultArgs: ["about:blank"],
    }),
  );
  await Promise.all([desktop.close(), desktop.close()]);
  expect(context.close).toHaveBeenCalledOnce();
  expect(display.stdin.writableEnded).toBe(true);
});

it("closes the display if Chromium hangs while saving its session", async () => {
  const { start, display, context } = setup();
  const desktop = await start();
  const stuck = Promise.withResolvers<void>();
  context.close.mockReturnValueOnce(stuck.promise);
  vi.useFakeTimers();
  try {
    const closing = expect(desktop.close()).rejects.toThrow("browser did not close");
    await vi.advanceTimersByTimeAsync(10_000);
    await closing;
    expect(display.stdin.writableEnded).toBe(true);
  } finally {
    stuck.resolve();
    vi.useRealTimers();
  }
});

it("bounds a silent helper startup and shuts it down without launching Chromium", async () => {
  const { display } = setup();
  vi.useFakeTimers();
  try {
    const starting = expect(launchBotDesktop("/profile")).rejects.toThrow("helper did not start");
    await vi.advanceTimersByTimeAsync(25_000);
    await starting;
    expect(persistent).not.toHaveBeenCalled();
    expect(display.stdin.writableEnded).toBe(true);
  } finally {
    vi.useRealTimers();
  }
});

it("drops a stale key after a popup and releases the old page’s pointer on handoff", async () => {
  const page = () =>
    Object.assign(new NodeEvents.EventEmitter(), {
      url: () => "https://example.test/review",
      isClosed: () => false,
      mouse: { move: vi.fn(), down: vi.fn(), up: vi.fn(async () => {}) },
      keyboard: { insertText: vi.fn() },
    });
  const main = page();
  const popup = page();
  const context = Object.assign(new NodeEvents.EventEmitter(), { pages: () => [main] });
  const surface = botBrowser(context as unknown as BrowserContext);
  const { input, release } = surface.controls();
  const active = () => JSON.parse(surface.snapshot().header).active as number;
  const first = active();
  await input({ type: "point", id: first, x: 43, y: 200, button: "down" });
  context.emit("page", popup);
  await input({ type: "text", id: first, value: "Field notes" });
  expect(popup.keyboard.insertText).not.toHaveBeenCalled();
  expect(main.mouse.up).toHaveBeenCalledOnce();
  await input({ type: "point", id: active(), x: 43, y: 200, button: "down" });
  surface.focus(main as unknown as Page);
  await release();
  await release();
  expect(popup.mouse.up).toHaveBeenCalledOnce();
  expect(active()).toBe(first);
});
