import type { BrowserContext, Page } from "playwright-core";

export const botViewport = { width: 1280, height: 800 };

const isWebUrl = (address: string) => {
  const url = URL.parse(address);
  return (
    !!url &&
    (url.protocol === "http:" || url.protocol === "https:") &&
    !url.username &&
    !url.password
  );
};
const keys = new Set([
  "Enter",
  "Escape",
  "Backspace",
  "Tab",
  "Delete",
  "Home",
  "End",
  "PageUp",
  "PageDown",
  "ArrowUp",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
  "Shift+Tab",
  "Shift+Enter",
  "ControlOrMeta+A",
  "ControlOrMeta+Z",
  "ControlOrMeta+Shift+Z",
]);

/** One view of the bot's active page. Background pages never stream, even with several viewers. */
export function botBrowser(context: BrowserContext) {
  const pages = new Map<Page, number>();
  const listeners = new Set<() => void>();
  let sequence = 0;
  let selected: Page | undefined;
  let recording: Page | undefined;
  let frame: Uint8Array | undefined;
  let header = "";
  let syncing = false;
  let closed = false;
  const notify = () => {
    for (const listener of listeners) listener();
  };
  const announce = () => {
    header = JSON.stringify({
      type: "tabs",
      active: selected && pages.get(selected),
      tabs: Array.from(pages, ([page, id]) => ({
        id,
        host: URL.parse(page.url())?.hostname ?? "",
      })),
    });
    notify();
  };
  const wanted = () => (listeners.size && !closed && !selected?.isClosed() ? selected : undefined);
  const capture = async () => {
    if (syncing) return;
    syncing = true;
    try {
      while (recording !== wanted()) {
        const previous = recording;
        recording = undefined;
        if (previous && !previous.isClosed())
          await previous.screencast.stop().catch(() => undefined);
        const page = wanted();
        if (!page) break;
        recording = page;
        try {
          await page.screencast.start({
            quality: 78,
            fps: 15,
            size: botViewport,
            onFrame: ({ data }) => {
              if (wanted() !== page || recording !== page) return;
              frame = data;
              notify();
            },
          });
        } catch {
          if (wanted() !== page || page.isClosed()) continue;
          recording = undefined;
          // A failed capture must end the viewer rather than leave the last frame interactive.
          closed = true;
          notify();
        }
      }
    } finally {
      syncing = false;
    }
  };
  const focus = (page: Page | undefined) => {
    if (page && (!pages.has(page) || page.isClosed())) return;
    if (selected !== page) frame = undefined;
    selected = page;
    announce();
    void capture();
  };
  const register = (page: Page) => {
    if (page.isClosed() || pages.has(page)) return;
    pages.set(page, ++sequence);
    page.on("framenavigated", (frame) => {
      if (frame === page.mainFrame()) announce();
    });
    page.once("close", () => {
      pages.delete(page);
      if (selected === page) focus([...pages.keys()].at(-1));
      else announce();
    });
    focus(page);
  };
  context.on("page", register);
  context.once("close", () => {
    closed = true;
    frame = undefined;
    notify();
  });
  for (const page of context.pages()) register(page);
  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    listener();
    void capture();
    return () => {
      listeners.delete(listener);
      if (!listeners.size) {
        frame = undefined;
        void capture();
      }
    };
  };
  // A pointer belongs to one viewer. A lost stream or a popup must not leave it down.
  const controls = () => {
    let pressed: Page | undefined;
    const release = async () => {
      const page = pressed;
      pressed = undefined;
      if (page && !page.isClosed()) await page.mouse.up().catch(() => undefined);
    };
    const input = async (event: Record<string, unknown>) => {
      if (closed) return;
      const page = selected;
      if (pressed && (page !== pressed || event.type !== "point")) await release();
      if (event.type === "new") {
        if (pages.size < 64) await context.newPage();
        return;
      }
      if (event.type === "select" || event.type === "close") {
        for (const [candidate, id] of pages) {
          if (id !== event.id) continue;
          if (event.type === "close") await candidate.close();
          else {
            await candidate.bringToFront();
            focus(candidate);
          }
          return;
        }
        return;
      }
      // A tab may have been replaced by a popup between the last frame and a keypress.
      if (!page || event.id !== pages.get(page) || page.isClosed()) return;
      switch (event.type) {
        case "go":
          if (
            typeof event.address === "string" &&
            event.address.length <= 4096 &&
            isWebUrl(event.address)
          )
            await page.goto(event.address, { waitUntil: "commit", timeout: 12000 });
          return;
        case "reload":
          await page.reload({ waitUntil: "commit", timeout: 12000 });
          return;
        case "back":
          await page.goBack({ waitUntil: "commit", timeout: 12000 });
          return;
        case "forward":
          await page.goForward({ waitUntil: "commit", timeout: 12000 });
          return;
        case "text":
          if (typeof event.value === "string" && event.value.length <= 8192)
            await page.keyboard.insertText(event.value);
          return;
        case "key":
          if (typeof event.key === "string" && keys.has(event.key))
            await page.keyboard.press(event.key);
          return;
        case "point": {
          const { x, y } = event;
          if (
            typeof x !== "number" ||
            typeof y !== "number" ||
            !Number.isFinite(x) ||
            !Number.isFinite(y) ||
            x < 0 ||
            y < 0 ||
            x >= botViewport.width ||
            y >= botViewport.height
          )
            return;
          await page.mouse.move(x, y);
          if (event.button === "down" && !pressed) {
            pressed = page;
            await page.mouse.down();
          }
          if (event.button === "up") await release();
          if (event.button === "tap") await page.mouse.click(x, y);
          if (event.button === "right" && !pressed)
            await page.mouse.click(x, y, { button: "right" });
          if (event.button === "wheel") {
            const { dx, dy } = event;
            if (
              typeof dx === "number" &&
              typeof dy === "number" &&
              Math.abs(dx) <= 4000 &&
              Math.abs(dy) <= 4000
            )
              await page.mouse.wheel(dx, dy);
          }
        }
      }
    };
    return { input, release };
  };
  return {
    focus,
    subscribe,
    controls,
    snapshot: () => ({ frame, header, closed }),
  };
}
export type BotBrowser = ReturnType<typeof botBrowser>;
