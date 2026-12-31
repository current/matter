import { isMatterComputerText, MATTER_COMPUTER_TEXT } from "@t3tools/contracts/matterNativeBots";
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

function tabTitle(raw: string) {
  const text = raw
    .slice(0, 512)
    .replace(/\p{Cf}/gu, "")
    .replace(/[\s\p{Cc}]+/gu, " ")
    .trim();
  // A document without a useful title can echo its address or a sign-in challenge.
  if (
    /[/?#\\@=]|%[\da-f]{2}/i.test(text) ||
    /\b(?:otp|pin|passcode|password|token|verification code|security code|sign-in code)\b|\d{5,}|\b\d{3}[- ]\d{3}\b/i.test(
      text,
    )
  )
    return "";
  const chars = Array.from(text);
  return chars.length > 48 ? chars.slice(0, 47).join("") + "…" : text;
}

// Only the allowlist is interpolated. Neither page data nor input is executable source.
const selectionExpression = `(() => {
  if (location.protocol !== "https:" && location.protocol !== "http:") return null;
  let field = document.activeElement;
  while (field?.shadowRoot?.activeElement) field = field.shadowRoot.activeElement;
  let text;
  if (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) {
    if (field instanceof HTMLInputElement && !["text", "search", "url", "tel"].includes(field.type)) return null;
    const start = field.selectionStart, end = field.selectionEnd;
    if (start == null || end == null || end <= start || end - start > 1024) return null;
    text = field.value.slice(start, end);
  } else {
    if (["IFRAME", "FRAME", "OBJECT", "EMBED", "SELECT"].includes(field?.tagName)) return null;
    const selection = document.getSelection();
    if (!selection || selection.isCollapsed || !selection.rangeCount) return null;
    text = selection.toString();
  }
  return text.length <= 1024 && ${MATTER_COMPUTER_TEXT}.test(text) ? text : null;
})()`;

async function readSelection(page: Page, current: () => boolean, signal: AbortSignal) {
  const session = await page.context().newCDPSession(page);
  const detach = () => void session.detach().catch(() => undefined);
  if (signal.aborted) {
    detach();
    return false;
  }
  signal.addEventListener("abort", detach, { once: true });
  try {
    if (!current()) return false;
    const { frameTree } = await session.send("Page.getFrameTree");
    if (!current() || !isWebUrl(frameTree.frame.url)) return false;
    const { executionContextId } = await session.send("Page.createIsolatedWorld", {
      frameId: frameTree.frame.id,
      worldName: "matter-phone-selection",
    });
    if (!current()) return false;
    const { result, exceptionDetails } = await session.send("Runtime.evaluate", {
      expression: selectionExpression,
      contextId: executionContextId,
      returnByValue: true,
      timeout: 500,
    });
    return !exceptionDetails && current() && isMatterComputerText(result.value)
      ? result.value
      : false;
  } finally {
    signal.removeEventListener("abort", detach);
    if (!signal.aborted) detach();
  }
}

interface Tab {
  readonly id: number;
  readonly openedAt: number;
  selectedAt: number;
  opener?: number;
  origin?: number;
}

export type BotPointer =
  | { phase: "clear" }
  | { active: number; revision: number; phase: "move" | "click"; x: number; y: number };

/** One view of the bot's active page. Background pages never stream, even with several viewers. */
export function botBrowser(context: BrowserContext) {
  const pages = new Map<Page, Tab>();
  const topics = new Map<string, number>();
  const titles = new Map<Page, { text: string }>();
  const listeners = new Set<(pointer?: BotPointer) => void>();
  let sequence = 0;
  let generation = 0;
  let control: "bot" | symbol | undefined;
  // A replacement browser can restore the same tab ids as its predecessor.
  let revision = 1 + (crypto.getRandomValues(new Uint32Array(1))[0] ?? 0);
  let selected: Page | undefined;
  let recording: { page: Page } | undefined;
  let frame: Uint8Array | undefined;
  let header = "";
  let syncing = false;
  let closed = false;
  let pointer: { page: Page; revision: number; x: number; y: number } | undefined;
  const notify = (point?: BotPointer) => {
    for (const listener of listeners) listener(point);
  };
  // A locator can resolve after the user has taken control or a different document has loaded.
  const cursor = (page: Page) => {
    const tab = pages.get(page);
    const cast = recording;
    if (!tab || control !== "bot" || selected !== page) return;
    const streaming = cast?.page === page;
    const lease = generation;
    const pageRevision = revision;
    return (x: number, y: number, phase: "move" | "click") => {
      if (
        lease !== generation ||
        revision !== pageRevision ||
        selected !== page ||
        closed ||
        page.isClosed() ||
        !(x >= 0 && x < botViewport.width && y >= 0 && y < botViewport.height)
      )
        return;
      // The thumbnail shows where the bot last pointed even when nobody streams.
      pointer = { page, revision, x, y };
      if (!streaming || recording !== cast || !frame) return;
      notify({ active: tab.id, revision, phase, x, y });
    };
  };
  const readTitle = async (page: Page) => {
    const entry = { text: titles.get(page)?.text ?? "" };
    titles.set(page, entry);
    let text = "";
    try {
      text = tabTitle(await page.title());
    } catch {
      // Navigation can destroy the document before Playwright reads its title.
    }
    // Even a same-URL reload or a new viewer lease invalidates the previous read.
    if (titles.get(page) !== entry || page.isClosed() || text === entry.text) return;
    entry.text = text;
    announce();
  };
  const announce = () => {
    if (!listeners.size || closed) {
      titles.clear();
      header = "";
      notify();
      return;
    }
    const hosts = new Set<string>();
    const duplicates = new Set<string>();
    const tabs = Array.from(pages, ([page, { id, origin }]) => {
      const host = URL.parse(page.url())?.hostname ?? "";
      if (hosts.has(host)) duplicates.add(host);
      hosts.add(host);
      return { page, id, host, origin };
    });
    header = JSON.stringify({
      type: "tabs",
      revision,
      active: selected && pages.get(selected)?.id,
      tabs: tabs.map(({ page, id, host, origin }) => {
        if (!host || !duplicates.has(host) || !isWebUrl(page.url()) || page.isClosed()) {
          titles.delete(page);
          return { id, host, origin };
        }
        if (!titles.has(page)) void readTitle(page);
        return { id, host, origin, title: titles.get(page)?.text || undefined };
      }),
    });
    notify();
  };
  const bindOrigin = (
    page: Page,
    origin: { readonly kind: "main" } | { readonly kind: "topic"; readonly threadId: string },
  ) => {
    const tab = pages.get(page);
    if (closed || !tab || page.isClosed() || tab.origin !== undefined || tab.opener !== undefined)
      return;
    if (origin.kind === "main") tab.origin = 0;
    else {
      tab.origin = topics.get(origin.threadId) ?? topics.size + 1;
      topics.set(origin.threadId, tab.origin);
    }
    announce();
  };
  const wanted = () => (listeners.size && !closed && !selected?.isClosed() ? selected : undefined);
  const shutdown = () => {
    closed = true;
    pages.clear();
    topics.clear();
    selected = undefined;
    frame = undefined;
    announce();
  };
  const capture = async () => {
    if (syncing) return;
    syncing = true;
    try {
      while (recording?.page !== wanted()) {
        const previous = recording?.page;
        recording = undefined;
        if (previous && !previous.isClosed())
          await previous.screencast.stop().catch(() => undefined);
        const page = wanted();
        if (!page) break;
        const session = { page };
        recording = session;
        try {
          await page.screencast.start({
            quality: 78,
            fps: 15,
            size: botViewport,
            onFrame: ({ data }) => {
              if (wanted() !== page || recording !== session) return;
              frame = data;
              notify();
            },
          });
        } catch {
          if (wanted() !== page || page.isClosed()) continue;
          recording = undefined;
          // A failed capture must end the viewer rather than leave the last frame interactive.
          shutdown();
        }
      }
    } finally {
      syncing = false;
    }
  };
  const handoff = () => {
    pointer = undefined;
    control = undefined;
    generation++;
    notify({ phase: "clear" });
  };
  const select = (page: Page | undefined, owner: typeof control) => {
    const tab = page && pages.get(page);
    if (closed || (page && (!tab || page.isClosed()))) return;
    if (selected !== page || owner !== control) generation++;
    control = owner;
    if (tab) tab.selectedAt = generation;
    if (selected !== page) {
      revision++;
      frame = undefined;
    }
    selected = page;
    announce();
    void capture();
  };
  const focus = (page: Page | undefined) => select(page, "bot");
  const fallback = (tab: Tab) => {
    let last: Page | undefined;
    let same: Page | undefined;
    let latest = -1;
    for (const [page, candidate] of pages) {
      if (page.isClosed()) continue;
      if (candidate.id === tab.opener) return page;
      if (
        tab.origin !== undefined &&
        candidate.origin === tab.origin &&
        candidate.selectedAt >= latest
      ) {
        same = page;
        latest = candidate.selectedAt;
      }
      last = page;
    }
    return same ?? last;
  };
  const register = (page: Page) => {
    if (closed || page.isClosed() || pages.has(page)) return;
    const tab: Tab = { id: ++sequence, openedAt: generation, selectedAt: 0 };
    pages.set(page, tab);
    // Playwright reports the context page first, then identifies its opener via popup.
    page.on("popup", (popup) => {
      const child = pages.get(popup);
      if (!child || !pages.has(page) || page.isClosed() || popup.isClosed()) return;
      child.opener = tab.id;
      if (!control || page !== selected || child.openedAt !== generation) return;
      if (control === "bot" && tab.origin !== undefined) child.origin ??= tab.origin;
      select(popup, control);
    });
    page.on("framenavigated", (frame) => {
      if (!pages.has(page) || frame !== page.mainFrame()) return;
      if (selected === page) revision++;
      titles.delete(page);
      announce();
    });
    const refresh = () => {
      if (titles.has(page)) void readTitle(page);
    };
    page.on("domcontentloaded", refresh);
    page.on("load", refresh);
    const remove = () => {
      if (!pages.delete(page)) return;
      titles.delete(page);
      if (selected === page) select(fallback(tab), control);
      else announce();
    };
    page.once("close", remove);
    page.once("crash", remove);
    announce();
  };
  context.on("page", register);
  context.once("close", shutdown);
  for (const page of context.pages()) register(page);
  focus([...pages.keys()].at(-1));
  const subscribe = (listener: (point?: BotPointer) => void) => {
    listeners.add(listener);
    if (listeners.size === 1) announce();
    else listener();
    void capture();
    return () => {
      listeners.delete(listener);
      if (!listeners.size) {
        frame = undefined;
        announce();
        void capture();
      }
    };
  };
  // A pointer belongs to one viewer. A lost stream or a popup must not leave it down.
  const controls = (connected: () => boolean = () => true) => {
    // All streams of the controller share a lease. An old stream cannot regain it on a later takeover.
    if (typeof control !== "symbol") {
      control = Symbol();
      generation++;
    }
    const lease = control;
    let pressed: Page | undefined;
    const release = async () => {
      const page = pressed;
      pressed = undefined;
      if (page && !page.isClosed()) await page.mouse.up().catch(() => undefined);
    };
    const input = async (event: Record<string, unknown>) => {
      const started = generation;
      const current = () => !closed && control === lease && started === generation && connected();
      if (!current()) return;
      const page = selected;
      if (pressed && (page !== pressed || event.type !== "point")) await release();
      if (!current()) return;
      if (event.type === "new") {
        if (pages.size < 64) {
          const created = await context.newPage();
          if (current()) select(created, lease);
        }
        return;
      }
      if (event.type === "select" || event.type === "close") {
        for (const [candidate, { id }] of pages) {
          if (id !== event.id) continue;
          if (event.type === "close") await candidate.close();
          else {
            await candidate.bringToFront();
            if (current()) select(candidate, lease);
          }
          return;
        }
        return;
      }
      // A tab may have been replaced by a popup between the last frame and a keypress.
      if (!page || event.id !== pages.get(page)?.id || page.isClosed()) return;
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
          if (!current()) return release();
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
    const phoneTarget = (expected: number) => {
      const page = wanted();
      return page &&
        control === lease &&
        revision === expected &&
        connected() &&
        isWebUrl(page.url())
        ? page
        : undefined;
    };
    const phoneText = async (
      type: "phoneSelection" | "phoneInsert",
      expected: number,
      value: unknown,
      signal: AbortSignal,
    ) => {
      const page = phoneTarget(expected);
      if (!page || signal.aborted) return false;
      const current = () => !signal.aborted && phoneTarget(expected) === page;
      if (type === "phoneSelection") {
        return value === undefined && readSelection(page, current, signal);
      }
      if (!isMatterComputerText(value)) return false;
      await page.keyboard.insertText(value);
      return current();
    };
    return { input, release, phoneText, phoneTarget };
  };
  return {
    bindOrigin,
    cursor,
    handoff,
    focus,
    subscribe,
    controls,
    snapshot: () => ({ frame, header, closed }),
    current: () => (closed || selected?.isClosed() ? undefined : selected),
    /** The bot's last pointer on the selected page, until a handoff or a new document. */
    pointer: () =>
      pointer && !closed && pointer.page === selected && pointer.revision === revision
        ? { x: pointer.x, y: pointer.y }
        : null,
  };
}
export type BotBrowser = ReturnType<typeof botBrowser>;
