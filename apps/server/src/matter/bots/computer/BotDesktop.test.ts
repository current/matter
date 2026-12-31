// oxlint-disable effecttsgo/node-builtin-import -- In-memory pipes stand in for the Linux display helper.
import * as NodeEvents from "node:events";
import * as NodeStream from "node:stream";
import * as NodeVM from "node:vm";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Queue from "effect/Queue";
import type * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as TestClock from "effect/testing/TestClock";
import type { BrowserContext, Page } from "playwright-core";
import { vi } from "vite-plus/test";
import { botBrowser, type BotBrowser } from "./BotBrowser.ts";
import { streamBotBrowser } from "./botBrowserStream.ts";
import { browserScript } from "./botBrowserViewer.ts";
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

type Capture = { onFrame: (frame: { data: Uint8Array }) => void };

function page() {
  const frame = {};
  return Object.assign(new NodeEvents.EventEmitter(), {
    url: vi.fn(() => "https://example.test/review?ticket=private#challenge"),
    mainFrame: () => frame,
    title: vi.fn(async () => ""),
    isClosed: () => false,
    bringToFront: vi.fn(async () => {}),
    screencast: {
      start: vi.fn<(options: Capture) => Promise<void>>().mockResolvedValue(undefined),
      stop: vi.fn(async () => {}),
    },
    mouse: { move: vi.fn(), down: vi.fn(), up: vi.fn(async () => {}) },
    keyboard: { insertText: vi.fn() },
  });
}

it("labels only registered pages, follows their selected popups and returns to a live related tab", () => {
  const restored = page();
  const context = Object.assign(new NodeEvents.EventEmitter(), { pages: () => [restored] });
  const surface = botBrowser(context as unknown as BrowserContext);
  const off = surface.subscribe(() => {});
  const header = () => JSON.parse(surface.snapshot().header);
  const initial = header().revision;
  const open = () => {
    const tab = page();
    context.emit("page", tab);
    return tab as unknown as Page & NodeEvents.EventEmitter;
  };
  const topic = { kind: "topic", threadId: "private-topic" } as const;
  const a = open();
  const b = open();
  const main = open();
  const sibling = open();
  surface.bindOrigin(page() as unknown as Page, { kind: "topic", threadId: "unregistered" });
  surface.bindOrigin(a, topic);
  surface.bindOrigin(a, { kind: "main" });
  surface.bindOrigin(b, { kind: "topic", threadId: "private-other" });
  surface.bindOrigin(main, { kind: "main" });
  surface.bindOrigin(sibling, topic);
  expect(header()).toEqual({
    type: "tabs",
    active: 1,
    revision: initial,
    tabs: [
      { id: 1, host: "example.test" },
      { id: 2, host: "example.test", origin: 1 },
      { id: 3, host: "example.test", origin: 2 },
      { id: 4, host: "example.test", origin: 0 },
      { id: 5, host: "example.test", origin: 1 },
    ],
  });
  expect(a.screencast.start).not.toHaveBeenCalled();
  surface.focus(sibling);
  surface.focus(a);
  const before = header().revision;
  const background = open();
  b.emit("popup", background);
  expect(header().tabs.at(-1)).toEqual({ id: 6, host: "example.test" });
  expect(header()).toMatchObject({ active: 2, revision: before });
  background.emit("close");
  expect(header().revision).toBe(before);
  const popup = open();
  a.emit("popup", popup);
  expect(header().active).toBe(7);
  expect(header().tabs.at(-1)).toEqual({ id: 7, host: "example.test", origin: 1 });
  const unrelated = open();
  popup.emit("close");
  expect(header().active).toBe(2);
  a.emit("crash");
  surface.focus(a);
  expect(header().active).toBe(5);
  expect(unrelated.screencast.start).not.toHaveBeenCalled();
  off();
  const disconnect = surface.subscribe(() => {});
  expect(header().tabs).toContainEqual({ id: 5, host: "example.test", origin: 1 });
  expect(surface.snapshot().header).not.toMatch(/private|review|challenge|threadId/);
  context.emit("close");
  expect(surface.snapshot()).toEqual({ closed: true, frame: undefined, header: "" });
  disconnect();
});

it("sends live bot pointer positions only on the current page and viewer lease", async () => {
  const first = page();
  const second = page();
  const context = Object.assign(new NodeEvents.EventEmitter(), { pages: () => [first, second] });
  const surface = botBrowser(context as unknown as BrowserContext);
  const target = second as unknown as Page;
  // Without a viewer the pointer is only remembered for the thumbnail.
  surface.cursor(target)!(5, 6, "move");
  expect(surface.pointer()).toEqual({ x: 5, y: 6 });
  const points: unknown[] = [];
  const watch = () =>
    surface.subscribe((point) => {
      if (point) points.push(point);
    });
  const off = watch();
  expect(surface.cursor(first as unknown as Page)).toBeUndefined();
  const frame = new Uint8Array([1, 2]);
  const start = second.screencast.start.mock.calls[0]![0];
  start.onFrame({ data: frame });
  const point = surface.cursor(target)!;
  const { header } = surface.snapshot();
  const { active, revision } = JSON.parse(header);
  point(12.25, 400, "move");
  point(12.25, 400, "click");
  point(-1, 2, "click");
  point(1280, 799, "click");
  point(1, Number.NaN, "move");
  expect(points).toEqual([
    { active, revision, phase: "move", x: 12.25, y: 400 },
    { active, revision, phase: "click", x: 12.25, y: 400 },
  ]);
  expect(surface.snapshot()).toEqual({ header, frame, closed: false });
  second.emit("framenavigated", second.mainFrame());
  point(99, 42, "click");
  const afterNavigation = surface.cursor(target)!;
  surface.handoff();
  expect(surface.cursor(target)).toBeUndefined();
  expect(surface.pointer()).toBeNull();
  surface.focus(target);
  afterNavigation(99, 42, "click");
  const beforeDisconnect = surface.cursor(target)!;
  const restarted = Promise.withResolvers<Capture>();
  second.screencast.start.mockImplementationOnce(async (next) => restarted.resolve(next));
  await second.screencast.start.mock.results[0]!.value;
  off();
  const close = watch();
  (await restarted.promise).onFrame({ data: frame });
  beforeDisconnect(99, 42, "click");
  expect(points.slice(2)).toEqual([{ phase: "clear" }]);
  close();
});

it("keeps manual selection independent of bot origin and ignores late opens across handoff", async () => {
  const main = page();
  const manual = page();
  const events = new NodeEvents.EventEmitter();
  const context = Object.assign(events, {
    pages: () => [main],
    newPage: vi.fn(async () => {
      events.emit("page", manual);
      return manual;
    }),
  });
  const surface = botBrowser(context as unknown as BrowserContext);
  const off = surface.subscribe(() => {});
  const header = () => JSON.parse(surface.snapshot().header);
  const target = main as unknown as Page;
  surface.bindOrigin(target, { kind: "main" });
  const delayed = page();
  context.emit("page", delayed);
  surface.handoff();
  const { input, phoneTarget } = surface.controls();
  main.emit("popup", delayed);
  expect(header().active).toBe(1);
  await input({ type: "new" });
  expect(header().active).toBe(3);
  await input({ type: "select", id: 1 });
  expect(main.bringToFront).toHaveBeenCalledOnce();
  expect(header().active).toBe(1);
  const popup = page();
  context.emit("page", popup);
  main.emit("popup", popup);
  expect(header().active).toBe(4);
  expect(header().tabs).toEqual([
    { id: 1, host: "example.test", origin: 0 },
    { id: 2, host: "example.test" },
    { id: 3, host: "example.test" },
    { id: 4, host: "example.test" },
  ]);
  const pending = Promise.withResolvers<void>();
  manual.bringToFront.mockReturnValueOnce(pending.promise);
  const switching = input({ type: "select", id: 3 });
  surface.handoff();
  expect(header().active).toBe(4);
  surface.focus(target);
  pending.resolve();
  await switching;
  expect(header().active).toBe(1);
  const next = surface.controls();
  expect(next.phoneTarget(header().revision)).toBe(main);
  expect(phoneTarget(header().revision)).toBeUndefined();
  await input({ type: "text", id: 1, value: "stale" });
  expect(main.keyboard.insertText).not.toHaveBeenCalled();
  off();
});

it("drops a stale key after a popup and releases the old page’s pointer on handoff", async () => {
  const main = page();
  const popup = page();
  const context = Object.assign(new NodeEvents.EventEmitter(), { pages: () => [main] });
  const surface = botBrowser(context as unknown as BrowserContext);
  const off = surface.subscribe(() => {});
  const { input, release } = surface.controls();
  const active = () => JSON.parse(surface.snapshot().header).active as number;
  const first = active();
  await input({ type: "point", id: first, x: 43, y: 200, button: "down" });
  context.emit("page", popup);
  main.emit("popup", popup);
  await input({ type: "text", id: first, value: "Field notes" });
  expect(main.keyboard.insertText).not.toHaveBeenCalled();
  expect(popup.keyboard.insertText).not.toHaveBeenCalled();
  expect(main.mouse.up).toHaveBeenCalledOnce();
  await input({ type: "point", id: active(), x: 43, y: 200, button: "down" });
  surface.focus(main as unknown as Page);
  await release();
  await release();
  expect(popup.mouse.up).toHaveBeenCalledOnce();
  expect(active()).toBe(first);
  off();
});

it("only shares clipped same-host titles with live viewers and rejects late navigation and popup reads", async () => {
  const main = page();
  const popup = page();
  const context = Object.assign(new NodeEvents.EventEmitter(), { pages: () => [main] });
  const surface = botBrowser(context as unknown as BrowserContext);
  const off = surface.subscribe(() => {});
  expect(main.title).not.toHaveBeenCalled();
  const first = main.screencast.start.mock.calls[0]?.[0];
  const data = new Uint8Array([1]);
  first?.onFrame({ data });
  expect(surface.snapshot().frame).toBe(data);
  const old = Promise.withResolvers<string>();
  const late = Promise.withResolvers<string>();
  main.title.mockReturnValueOnce(old.promise);
  popup.title.mockReturnValueOnce(late.promise);
  context.emit("page", popup);
  main.emit("popup", popup);
  expect(surface.snapshot().frame).toBeUndefined();
  const current = Promise.resolve("  \u202eBudget\n  draft " + "a".repeat(90));
  main.title.mockReturnValueOnce(current);
  main.emit("framenavigated", main.mainFrame());
  await current;
  old.resolve("Stale title");
  await old.promise;
  expect(JSON.parse(surface.snapshot().header)).toEqual({
    type: "tabs",
    active: 2,
    revision: expect.any(Number),
    tabs: [
      { id: 1, host: "example.test", title: "Budget draft " + "a".repeat(34) + "…" },
      { id: 2, host: "example.test" },
    ],
  });
  const ready = Promise.resolve("Inbox");
  main.title.mockReturnValueOnce(ready);
  main.emit("load");
  await ready;
  expect(surface.snapshot().header).toContain("Inbox");
  expect(main.screencast.start).toHaveBeenCalledOnce();
  expect(main.screencast.stop).toHaveBeenCalledOnce();
  expect(popup.screencast.start).toHaveBeenCalledOnce();
  const resumed = Promise.withResolvers<Capture>();
  main.screencast.start.mockImplementationOnce(async (options) => resumed.resolve(options));
  popup.emit("close");
  const currentCapture = await resumed.promise;
  first?.onFrame({ data });
  expect(surface.snapshot().frame).toBeUndefined();
  currentCapture.onFrame({ data });
  expect(surface.snapshot().frame).toBe(data);
  late.resolve("Closed popup");
  await late.promise;
  expect(JSON.parse(surface.snapshot().header)).toEqual({
    type: "tabs",
    active: 1,
    revision: expect.any(Number),
    tabs: [{ id: 1, host: "example.test" }],
  });
  off();
});

it("omits address and sign-in titles and discards pending reads across viewer leases", async () => {
  const first = page();
  const second = page();
  const context = Object.assign(new NodeEvents.EventEmitter(), { pages: () => [first, second] });
  const surface = botBrowser(context as unknown as BrowserContext);
  expect(first.title).not.toHaveBeenCalled();
  const echoed = Promise.resolve(first.url());
  const challenge = Promise.resolve("Your verification code is 123456");
  first.title.mockReturnValueOnce(echoed);
  second.title.mockReturnValueOnce(challenge);
  const off = surface.subscribe(() => {});
  await Promise.all([echoed, challenge]);
  expect(surface.snapshot().header).not.toMatch(/title|review|private|challenge|123456/);
  const stale = Promise.withResolvers<string>();
  first.title.mockReturnValueOnce(stale.promise);
  first.emit("domcontentloaded");
  off();
  expect(surface.snapshot().header).toBe("");
  second.title.mockRejectedValueOnce(new Error("private"));
  const disconnect = surface.subscribe(() => {});
  stale.resolve("Old viewer");
  await stale.promise;
  expect(surface.snapshot().header).not.toMatch(/title|private/);
  first.url.mockReturnValue("https://user:password@example.test/secret");
  first.emit("framenavigated", first.mainFrame());
  expect(first.title).toHaveBeenCalledTimes(3);
  expect(surface.snapshot().header).not.toMatch(/title|user|password|secret|private/);
  disconnect();
});

it("keeps the host first and numbers indistinguishable titles, blank tabs and legacy headers", () => {
  const host = "example.test";
  const tabs = [
    { host, title: "other.test" },
    { host, title: "Notes" },
    { host, title: "Notes" },
    { host },
    { host },
    { host: "" },
    { host: "" },
  ];
  const labels: string[] = NodeVM.runInNewContext(browserScript + '\ntabLabels(tabs,"New tab")', {
    tabs,
    EventTarget,
  });
  expect(labels[0]).toMatch(/^example\.test .*other\.test/);
  expect(new Set(labels).size).toBe(tabs.length);
  expect(labels.slice(3)).toEqual([
    "4 · example.test",
    "5 · example.test",
    "6 · New tab",
    "7 · New tab",
  ]);
});

function phoneBrowser() {
  const main = page();
  const document = {
    activeElement: {} as object,
    getSelection: vi.fn(() => ({
      isCollapsed: false,
      rangeCount: 1,
      toString: (): string => "selected",
    })),
  };
  class HTMLInputElement {
    type = "text";
    value = "before selected after";
    selectionStart = 7;
    selectionEnd = 15;
  }
  class HTMLTextAreaElement {
    value = "a\n😀\tz";
    selectionStart = 1;
    selectionEnd = 5;
  }
  const evaluate = vi.fn(async (expression: string): Promise<unknown> =>
    NodeVM.runInNewContext(expression, {
      document,
      HTMLInputElement,
      HTMLTextAreaElement,
      location: { protocol: "https:" },
    }),
  );
  const detach = vi.fn(async () => {});
  const context = Object.assign(new NodeEvents.EventEmitter(), {
    pages: () => [main],
    newCDPSession: vi.fn(async () => ({
      detach,
      send: async (method: string, params: Record<string, unknown>) => {
        if (method === "Page.getFrameTree")
          return { frameTree: { frame: { id: "main", url: main.url() } } };
        if (method === "Page.createIsolatedWorld" && params.frameId === "main")
          return { executionContextId: 17 };
        if (
          method === "Runtime.evaluate" &&
          params.contextId === 17 &&
          params.returnByValue === true
        ) {
          return { result: { value: await evaluate(String(params.expression)) } };
        }
        throw new Error("Unexpected browser command");
      },
    })),
  });
  Object.assign(main, { context: () => context });
  const surface = botBrowser(context as unknown as BrowserContext);
  const revision = () => JSON.parse(surface.snapshot().header).revision as number;
  return {
    main,
    context,
    surface,
    document,
    HTMLInputElement,
    HTMLTextAreaElement,
    evaluate,
    detach,
    revision,
  };
}

it("reads only selected plain text, without falling back to a field value or a frame", async () => {
  const { surface, document, HTMLInputElement, HTMLTextAreaElement, revision, evaluate, detach } =
    phoneBrowser();
  const off = surface.subscribe(() => {});
  const { phoneText } = surface.controls();
  const read = () =>
    phoneText("phoneSelection", revision(), undefined, new AbortController().signal);
  const input = new HTMLInputElement();
  document.activeElement = { shadowRoot: { activeElement: input } };
  expect(await read()).toBe("selected");
  input.type = "password";
  expect(await read()).toBe(false);
  input.type = "text";
  input.selectionStart = input.selectionEnd;
  expect(await read()).toBe(false);
  document.activeElement = new HTMLTextAreaElement();
  expect(await read()).toBe("\n😀\t");
  document.activeElement = { tagName: "IFRAME" };
  expect(await read()).toBe(false);
  expect(document.getSelection).not.toHaveBeenCalled();
  document.activeElement = { tagName: "DIV" };
  for (const text of ["", "x".repeat(513), "\u202eselected", "\ud800"]) {
    document.getSelection.mockReturnValueOnce({
      isCollapsed: false,
      rangeCount: 1,
      toString: () => text,
    });
    expect(await read()).toBe(false);
  }
  expect(detach).toHaveBeenCalledTimes(evaluate.mock.calls.length);
  off();
});

const viewer = Effect.fnUntraced(function* (
  surface: BotBrowser,
  control: boolean,
  phoneText = false,
) {
  const inbox = yield* Queue.unbounded<string[]>();
  const ready = yield* Queue.unbounded<void>();
  const writes: string[] = [];
  const write = vi.fn((message: string) => Effect.sync(() => void writes.push(message)));
  const socket = { destroyed: false, writableLength: 0, destroy: vi.fn() };
  const request = {
    source: { headers: {}, socket },
    upgrade: Effect.succeed({
      reader: Effect.succeed({
        pull: Queue.offer(ready, undefined).pipe(Effect.andThen(Queue.take(inbox))),
      }),
      writer: Effect.succeed({ write }),
    }),
  } as unknown as HttpServerRequest.HttpServerRequest;
  const stream = yield* streamBotBrowser(request, surface, control, phoneText).pipe(
    Effect.scoped,
    Effect.forkScoped,
  );
  yield* Queue.take(ready);
  const send = (...requests: object[]) =>
    Queue.offer(
      inbox,
      requests.map((r) => JSON.stringify(r)),
    ).pipe(Effect.andThen(Queue.take(ready)));
  const replies = () =>
    writes
      .map((message) => JSON.parse(message) as Record<string, unknown>)
      .filter((message) => message.type === "phoneResult");
  return { send, stream, socket, write, writes, replies };
});

it.effect("keeps phone reads and one-shot inserts private to the opted-in controller", () =>
  Effect.gen(function* () {
    const { surface, main, revision, context } = phoneBrowser();
    const watch = yield* viewer(surface, false, true);
    const legacy = yield* viewer(surface, true);
    const controller = yield* viewer(surface, true, true);
    const read = {
      type: "phoneSelection",
      revision: revision(),
      id: "aaaaaaaa-0000-4000-8000-000000000001",
    };
    const insert = {
      ...read,
      type: "phoneInsert",
      id: "aaaaaaaa-0000-4000-8000-000000000002",
      value: " \r\n\t😀 ",
    };
    yield* watch.send(read, insert);
    yield* legacy.send(read, insert);
    yield* controller.send({ ...read, id: read.id.toUpperCase() }, { ...insert, revision: 0 });
    expect(context.newCDPSession).not.toHaveBeenCalled();
    expect(main.keyboard.insertText).not.toHaveBeenCalled();
    yield* controller.send(read, insert, read, insert);
    expect(controller.replies()).toEqual([
      { type: "phoneResult", revision: read.revision, id: read.id, ok: true, value: "selected" },
      { type: "phoneResult", revision: read.revision, id: insert.id, ok: true },
    ]);
    expect(main.keyboard.insertText).toHaveBeenCalledExactlyOnceWith(insert.value);
    expect(context.newCDPSession).toHaveBeenCalledOnce();
    for (const [index, value] of ["", "\u0000", "a".repeat(513), "\u202e", "\ud800"].entries()) {
      yield* controller.send({
        ...insert,
        id: `aaaaaaaa-0000-4000-8000-00000000001${index}`,
        value,
      });
      expect(controller.replies().at(-1)).toMatchObject({ ok: false });
    }
    expect(main.keyboard.insertText).toHaveBeenCalledOnce();
    expect(watch.replies()).toEqual([]);
    expect(legacy.replies()).toEqual([]);
    expect([...watch.writes, ...legacy.writes, surface.snapshot().header].join("")).not.toMatch(
      /selected|😀/,
    );
  }),
);

it.effect(
  "invalidates in-flight reads and confirmed inserts on reload, replacement and disconnect",
  () =>
    Effect.gen(function* () {
      const { surface, main, context, revision, evaluate, detach } = phoneBrowser();
      const controller = yield* viewer(surface, true, true);
      const initial = revision();
      expect(Number.isSafeInteger(initial) && initial > 0).toBe(true);
      const read = {
        type: "phoneSelection",
        revision: initial,
        id: "aaaaaaaa-0000-4000-8000-000000000001",
      };
      const insert = {
        ...read,
        type: "phoneInsert",
        id: "aaaaaaaa-0000-4000-8000-000000000002",
        value: "selected",
      };
      evaluate.mockImplementationOnce(async () => {
        main.emit("framenavigated", main.mainFrame());
        return "selected";
      });
      yield* controller.send(read, insert);
      const next = revision();
      expect(next).toBeGreaterThan(initial);
      const popup = page();
      context.emit("page", popup);
      main.emit("popup", popup);
      popup.emit("close");
      expect(revision()).toBeGreaterThan(next);
      yield* controller.send({
        ...insert,
        id: "aaaaaaaa-0000-4000-8000-000000000003",
        revision: next,
      });
      main.url.mockReturnValue("chrome://settings");
      yield* controller.send({
        ...insert,
        id: "aaaaaaaa-0000-4000-8000-000000000004",
        revision: revision(),
      });
      main.url.mockReturnValue("https://example.test");
      expect(controller.replies().map((r) => r.ok)).toEqual([false, false, false, false]);
      expect(main.keyboard.insertText).not.toHaveBeenCalled();
      evaluate.mockImplementationOnce(async () => {
        controller.socket.destroyed = true;
        return "selected";
      });
      yield* Effect.forkChild(
        controller.send({
          ...read,
          id: "aaaaaaaa-0000-4000-8000-000000000005",
          revision: revision(),
        }),
      );
      yield* Fiber.await(controller.stream);
      expect(detach).toHaveBeenCalledTimes(2);
      expect(controller.writes.join("")).not.toContain("selected");
    }),
);

it.effect("detaches a stalled selection and rejects late results", () =>
  Effect.gen(function* () {
    const { surface, revision, evaluate, detach } = phoneBrowser();
    const controller = yield* viewer(surface, true, true);
    const pending = Promise.withResolvers<string>();
    const started = Promise.withResolvers<void>();
    evaluate.mockImplementationOnce(() => {
      started.resolve();
      return pending.promise;
    });
    const read = {
      type: "phoneSelection",
      revision: revision(),
      id: "aaaaaaaa-0000-4000-8000-000000000001",
    };
    const sent = yield* Effect.forkChild(controller.send(read));
    yield* Effect.promise(() => started.promise);
    yield* TestClock.adjust("2 seconds");
    yield* Fiber.join(sent);
    expect(detach).toHaveBeenCalledOnce();
    pending.resolve("selected");
    expect(controller.replies()).toEqual([{ ...read, type: "phoneResult", ok: false }]);
  }),
);

it.effect("bounds a stalled insert and a blocked private reply without retrying either", () =>
  Effect.gen(function* () {
    const { main, surface, revision } = phoneBrowser();
    const controller = yield* viewer(surface, true, true);
    const started = Promise.withResolvers<void>();
    const stalled = Promise.withResolvers<void>();
    main.keyboard.insertText.mockImplementationOnce(() => {
      started.resolve();
      return stalled.promise;
    });
    const insert = {
      type: "phoneInsert",
      revision: revision(),
      id: "aaaaaaaa-0000-4000-8000-000000000001",
      value: "selected",
    };
    const sent = yield* Effect.forkChild(controller.send(insert, insert));
    yield* Effect.promise(() => started.promise);
    yield* TestClock.adjust("2 seconds");
    yield* Fiber.join(sent);
    stalled.resolve();
    expect(main.keyboard.insertText).toHaveBeenCalledOnce();
    expect(controller.replies()).toEqual([
      { type: "phoneResult", id: insert.id, revision: insert.revision, ok: false },
    ]);
    const writing = Promise.withResolvers<void>();
    controller.write.mockImplementationOnce(() => {
      writing.resolve();
      return Effect.never;
    });
    yield* Effect.forkChild(
      controller.send({
        type: "phoneSelection",
        revision: revision(),
        id: "aaaaaaaa-0000-4000-8000-000000000002",
      }),
    );
    yield* Effect.promise(() => writing.promise);
    yield* TestClock.adjust("2 seconds");
    yield* Fiber.await(controller.stream);
    expect(controller.socket.destroy).toHaveBeenCalledOnce();
    expect(controller.writes.join("")).not.toContain("selected");
  }),
);
