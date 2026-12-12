// @effect-diagnostics nodeBuiltinImport:off -- Run the standalone viewer against a synthetic canvas and socket.
import * as NodeVM from "node:vm";
import { matterBotComputerViewerUrl } from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";
import { computerViewerHtml } from "./botComputerHttp.ts";

function viewer(input: boolean) {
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
      },
    ),
  );
  const nodes = new Map<string, Element>();
  class Element extends EventTarget {
    id = "";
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
    replaceChildren() {}
    setAttribute() {}
    scrollBy() {}
  }
  const get = (id: string) => nodes.get(id) ?? new Element(id);
  const sent: unknown[] = [];
  const socket = new EventTarget();
  const streams: URL[] = [];
  let ack = Promise.withResolvers<void>();
  const script = computerViewerHtml(true)
    .split('<script type="module">')[1]!
    .split("</script>")[0]!;
  NodeVM.runInNewContext(script, {
    EventTarget,
    Event,
    URL,
    URLSearchParams,
    location,
    document: Object.assign(new EventTarget(), {
      getElementById: get,
      createElement: (tag: string) => new Element(tag),
    }),
    window: new EventTarget(),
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
  const show = async (active: number) => {
    message(
      JSON.stringify({ type: "tabs", active, tabs: [{ id: active, host: "example.invalid" }] }),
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
  return { get, sent, socket, stream: streams[0]!, show, touch };
}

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
