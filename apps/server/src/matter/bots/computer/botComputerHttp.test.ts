// @effect-diagnostics nodeBuiltinImport:off -- Run the standalone viewer against a synthetic canvas and socket.
import * as NodeVM from "node:vm";
import { isMatterComputerText, matterBotComputerViewerUrl } from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";
import { computerViewerHtml } from "./botComputerHttp.ts";

function viewer(input: boolean, phone = false, portable = true) {
  const location = new URL(
    matterBotComputerViewerUrl(
      "https://viewer.invalid",
      "bot",
      "ticket",
      input,
      "Keyboard",
      "Return",
      {
        fit: "Fit",
        actual: "Actual size",
        pan: "Pan",
        trackpad: "Trackpad",
        centerPointer: "Center pointer",
        gestures: "Touch gestures",
        ...(phone ? { phoneText: "1" as const } : {}),
      },
    ),
  );
  const nodes = new Map<string, Element>();
  class Element extends EventTarget {
    id = "";
    textContent = "";
    children: Element[] = [];
    declare onpaste: (event: { readonly clipboardData: never }) => void;
    style = {};
    form = {};
    hidden = true;
    clientWidth = 320;
    clientHeight = 200;
    parentElement?: Element;
    declare onclick?: () => void;
    declare ontouchstart: (event: unknown) => void;
    declare ontouchmove: (event: unknown) => void;
    declare ontouchend: (event: unknown) => void;
    constructor(id: string) {
      super();
      this.id = id;
      nodes.set(id, this);
    }
    append(...children: Element[]) {
      for (const child of children) {
        nodes.set(child.id, child);
        child.parentElement = this;
      }
    }
    getBoundingClientRect() {
      return { left: 0, top: 0, width: 320, height: 200 };
    }
    getContext() {
      return { drawImage() {}, clearRect() {} };
    }
    querySelector(id: string) {
      return get(id);
    }
    querySelectorAll() {
      return [];
    }
    replaceChildren(...children: Element[]) {
      this.children = children;
    }
    setAttribute() {}
    scrollBy() {}
  }
  const get = (id: string) => nodes.get(id) ?? new Element(id);
  const sent: unknown[] = [];
  const socket = new EventTarget();
  const streams: URL[] = [];
  let ack = Promise.withResolvers<void>();
  const native: unknown[] = [];
  const win = new EventTarget();
  const document = Object.assign(new EventTarget(), {
    getElementById: get,
    createElement: (tag: string) => new Element(tag),
    hidden: false,
  });
  if (phone)
    Object.assign(win, {
      top: win,
      ReactNativeWebView: {
        postMessage(data: string) {
          if (data.startsWith("{")) native.push(JSON.parse(data));
        },
      },
    });
  const script = computerViewerHtml(portable)
    .split('<script type="module">')[1]!
    .split("</script>")[0]!
    .replace('import RFB from "./core/rfb.js";', "");
  NodeVM.runInNewContext(script, {
    EventTarget,
    Event,
    URL,
    URLSearchParams,
    location,
    document,
    window: win,
    RFB: class {
      constructor(root: Element, url: string) {
        streams.push(new URL(url));
        const scroll = new Element("scroll");
        scroll.append(new Element("canvas"));
        root.append(scroll);
      }
      addEventListener = socket.addEventListener.bind(socket);
      sendKey(key: number) {
        sent.push(key);
      }
    },
    history: { replaceState() {} },
    parent: { postMessage() {} },
    requestAnimationFrame() {},
    ResizeObserver: class {
      observe() {}
    },
    Option: Element,
    Image: class {
      async decode() {}
    },
    WebSocket: class {
      constructor(url: string) {
        streams.push(new URL(url));
      }
      readyState = 1;
      addEventListener = socket.addEventListener.bind(socket);
      send(data: string) {
        if (data === '{"type":"ack"}') ack.resolve();
        else sent.push(JSON.parse(data));
      }
    },
  });
  const message = (data: string | Blob) =>
    socket.dispatchEvent(Object.assign(new Event("message"), { data }));
  const show = async (active: number, revision?: number) => {
    message(
      JSON.stringify({
        type: "tabs",
        active,
        revision,
        tabs: [{ id: active, host: "example.invalid" }],
      }),
    );
    ack = Promise.withResolvers<void>();
    message(new Blob([]));
    await ack.promise;
  };
  const touch = (...xs: number[]) => ({
    touches: xs.map((clientX) => ({ clientX, clientY: 40 })),
    changedTouches: [{ clientX: 10, clientY: 40 }],
    timeStamp: 0,
    preventDefault() {},
  });
  const post = (data: unknown) =>
    win.dispatchEvent(new MessageEvent("message", { data: JSON.stringify(data) }));
  return { get, sent, socket, stream: streams[0]!, show, touch, native, post, document, message };
}

it("labels only attributed tabs and clears the chat on disconnect", () => {
  const { get, message, socket, sent } = viewer(false);
  const active = { id: 5, host: "field.test", origin: 0 };
  const show = (tabs: object[]) => message(JSON.stringify({ type: "tabs", active: 5, tabs }));
  show([active]);
  expect(get("origin").textContent).toBe("Main");
  expect(get("origin").hidden).toBe(false);
  show([active, { ...active, id: 6, origin: 1 }, { id: 7, host: "field.test" }]);
  expect(get("origin").hidden).toBe(true);
  expect(get("tabs").children.map((option) => option.id)).toEqual([
    "Main · field.test",
    "Chat 1 · field.test",
    "field.test",
  ]);
  show([{ id: 5, host: "field.test" }]);
  expect(get("origin").hidden).toBe(true);
  show([active]);
  socket.dispatchEvent(new Event("close"));
  expect(get("origin").textContent).toBe("");
  expect(get("tabs").children).toEqual([]);
  expect(sent).toEqual([]);
});

it("sends one precise action at the browser cursor and drops touches across a popup or handoff", async () => {
  const { get, sent, socket, show, touch } = viewer(true);
  await show(1);
  const pad = get("pad");
  expect(pad.hidden).toBe(true);
  get("trackpad").onclick!();
  get("fit").onclick!();
  pad.ontouchstart(touch(10));
  pad.ontouchmove(touch(15));
  pad.ontouchend(touch());
  pad.ontouchstart(touch(10));
  pad.ontouchend(touch());
  pad.ontouchstart(touch(10));
  pad.ontouchend({ ...touch(), timeStamp: 650 });
  pad.ontouchstart(touch(10, 30));
  pad.ontouchmove(touch(2, 22));
  pad.ontouchend(touch());
  pad.ontouchstart(touch(10));
  await show(2);
  pad.ontouchend(touch());
  pad.ontouchstart(touch(10));
  socket.dispatchEvent(new Event("close"));
  pad.ontouchend(touch());
  expect(pad.hidden).toBe(true);
  expect(sent).toEqual([
    { type: "point", id: 1, button: "move", x: 645, y: 400 },
    { type: "point", id: 1, button: "tap", x: 645, y: 400 },
    { type: "point", id: 1, button: "right", x: 645, y: 400 },
    { type: "point", id: 1, button: "wheel", x: 645, y: 400, dx: 8, dy: 0 },
  ]);
});

it("requests a watch stream and keeps control handlers inert for a spectator", async () => {
  const { get, sent, stream, show } = viewer(false);
  await show(1);
  expect(stream.searchParams.get("watch")).toBe("1");
  expect(get("trackpad").onclick).toBeUndefined();
  get("reload").onclick!();
  expect(sent).toEqual([]);
});

const phone = { id: "45cd43fc-e46e-4e1e-bcf8-9cd05039c2d9", revision: 7 };
it("returns one selection only to an eligible phone on the same page", async () => {
  const request = { type: "phoneSelection", ...phone };
  const reply = { type: "phoneResult", ...phone, ok: true, value: "Wetland 23 🌱" };
  const { stream, show, post, native, sent, message, socket } = viewer(true, true);
  expect(stream.searchParams.get("phoneText")).toBe("1");
  await show(1, 7);
  const ready = { type: "phoneReady", mode: "browser", revision: 7 };
  message(JSON.stringify(reply));
  expect(native).toEqual([ready]);
  post(request);
  post(request);
  expect(sent).toEqual([request]);
  message(JSON.stringify(reply));
  message(JSON.stringify(reply));
  expect(native).toEqual([ready, reply]);
  const other = { ...request, id: phone.id.replace("45cd", "85cd") };
  post(other);
  await show(1, 8);
  message(JSON.stringify({ ...reply, id: other.id }));
  post({ ...request, type: "phoneInsert", value: "stale" });
  expect(native).toEqual([ready, reply, { ...ready, revision: 8 }]);
  const paste = { ...request, type: "phoneInsert", revision: 8, value: "a\nb" };
  post(paste);
  expect(sent).toEqual([request, other, paste]);
  socket.dispatchEvent(new Event("close"));
  expect(native.at(-1)).toEqual({ ...ready, revision: 0 });
  post({ ...paste, id: other.id });
  expect(sent).toHaveLength(3);
});

it("leaves a spectator or legacy viewer without text transfer and never reads paste on watch", async () => {
  for (const [input, opted] of [
    [false, true],
    [true, false],
  ] as const) {
    const { native, show, stream, sent, post, get } = viewer(input, opted);
    await show(1, 7);
    post({ type: "phoneSelection", ...phone });
    expect(stream.searchParams.has("phoneText")).toBe(false);
    expect(native).toEqual([]);
    if (!input) {
      const canvas = get("canvas");
      canvas.onpaste({
        get clipboardData(): never {
          throw new Error("spectator clipboard read");
        },
      });
    }
    expect(sent).toEqual([]);
  }
});

it("rejects oversized and malformed transfers, only allowing single-line keystrokes on Linux", () => {
  expect(isMatterComputerText("🍏".repeat(512))).toBe(true);
  expect(isMatterComputerText("🍏".repeat(513))).toBe(false);
  const { socket, document, post, native, sent } = viewer(true, true, false);
  socket.dispatchEvent(new Event("connect"));
  expect(native).toEqual([{ type: "phoneReady", mode: "desktop", revision: 1 }]);
  const request = { ...phone, revision: 1, type: "phoneInsert" };
  for (const value of [
    "\t",
    "a\rb",
    "a\nb",
    "\u2029",
    "x\u202e",
    "x\0",
    "\udfff",
    "x".repeat(513),
  ]) {
    expect(isMatterComputerText(value, true)).toBe(false);
    post({ ...request, value });
  }
  const paste = new Event("paste", { cancelable: true });
  document.dispatchEvent(paste);
  expect(paste.defaultPrevented).toBe(true);
  expect(sent).toEqual([]);
  post({ ...request, id: phone.id.replace("45cd", "95cd"), value: "Aé好" });
  expect(sent).toEqual([65, 233, 0x1000000 + "好".charCodeAt(0)]);
});
