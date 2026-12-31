/* oxlint-disable t3code/no-wall-clock-in-tests, t3code/no-frame-waits-in-browser-tests, t3code/no-real-time-wait-in-tests, t3code/no-test-timeout-or-unreasoned-skip -- a benchmark, skipped unless VITE_MATTER_DESIGN_BENCH=1: it measures frame times, so it reads the clock, waits on frames and runs longer than a test. */
import "../../../index.css";
import "../../../../../../matter/design.css";
import "../../../../../../matter/design-editor.css";

import { CANVAS_DEFAULT_VIEWPORT } from "@t3tools/contracts/matterDesign/canvasLibrary";
import { page } from "vite-plus/test/browser";
import { describe, expect, it, vi } from "vite-plus/test";

const native = vi.hoisted(() => ({
  canvas: {
    editLayers: vi.fn(),
    layout: vi.fn(),
    restoreFrames: vi.fn(),
    get: vi.fn(),
    getAsset: vi.fn(),
    setChatSelection: vi.fn(),
    // The text inspector's font picker reads the catalog once a text layer is selected.
    fontCatalog: vi.fn(async () => ({ families: [], available: false })),
  },
  contextMenu: { show: vi.fn() },
  dialogs: { confirm: vi.fn() },
}));
vi.mock("~/localApi", () => ({ ensureLocalApi: () => native, readLocalApi: () => native }));

import { flushCanvasCameras } from "./canvasCamera";
import {
  mountCanvas,
  mounted,
  pointer,
  resetCanvasStores,
  serveCanvas,
  workOf,
} from "./canvasEditorTestHarness";
import { stressFrames } from "./canvasStressWork";

// The editor on a 48-frame page of ~10k layers. `VITE_MATTER_DESIGN_BENCH=1 vp test run <this
// file> --silent=false` (apps/web) prints one `canvas-perf` JSON line: per gesture, frame times
// (60 Hz headless: 16.7 is on time), each step's main-thread work and long tasks. Compare runs
// of this harness with each other (development React, software paint), not with a real window.
const BENCH = import.meta.env.VITE_MATTER_DESIGN_BENCH === "1";

const raf = () => new Promise<number>((resolve) => requestAnimationFrame(resolve));
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const round = (value: number) => Math.round(value * 10) / 10;

function summarize(values: readonly number[]) {
  const sorted = values.toSorted((a, b) => a - b);
  const at = (p: number) =>
    sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * p))] ?? 0;
  return {
    p50: round(at(0.5)),
    p95: round(at(0.95)),
    max: round(sorted.at(-1) ?? 0),
    over17: sorted.filter((value) => value > 17).length,
    n: sorted.length,
  };
}

/**
 * Runs one input and waits for the frame it causes, recording the main thread's work: the input's
 * own handler, then that frame from its animation frame callback to the first task after it
 * (style, layout, paint and commit).
 */
const costs: number[] = [];
async function step(input: () => void) {
  const start = performance.now();
  input();
  const handled = performance.now() - start;
  const rendered = await new Promise<number>((resolve) =>
    requestAnimationFrame(() => {
      const frame = performance.now();
      const channel = new MessageChannel();
      channel.port1.onmessage = () => resolve(performance.now() - frame);
      channel.port2.postMessage(0);
    }),
  );
  costs.push(handled + rendered);
}

/** Frame times, step work and long tasks while `run` runs, then through `settleMs`. */
async function record(run: () => Promise<void>, settleMs = 400) {
  costs.length = 0;
  const deltas: number[] = [];
  let last: number | null = null;
  let on = true;
  const loop = (time: number) => {
    if (last !== null) deltas.push(time - last);
    last = time;
    if (on) requestAnimationFrame(loop);
  };
  const long: number[] = [];
  const settleLong: number[] = [];
  let settling = false;
  const observer = new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) (settling ? settleLong : long).push(entry.duration);
  });
  observer.observe({ type: "longtask" });
  await raf();
  requestAnimationFrame(loop);
  await run();
  const end = deltas.length;
  const work = summarize(costs);
  settling = true;
  await sleep(settleMs);
  await raf();
  on = false;
  observer.disconnect();
  return {
    ...summarize(deltas.slice(0, end)),
    workP50: work.p50,
    workP95: work.p95,
    workMax: work.max,
    longTasks: long.length,
    longTaskMax: round(Math.max(0, ...long)),
    settleMax: round(Math.max(0, ...deltas.slice(end))),
    settleLongTaskMax: round(Math.max(0, ...settleLong)),
  };
}

/** Long tasks while `run` runs. */
async function longTasks<A>(run: () => Promise<A>) {
  const durations: number[] = [];
  const observer = new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) durations.push(entry.duration);
  });
  observer.observe({ type: "longtask" });
  const result = await run();
  observer.disconnect();
  return {
    result,
    longTaskMax: round(Math.max(0, ...durations)),
    longTaskTotal: round(durations.reduce((sum, value) => sum + value, 0)),
  };
}

function nodeCount() {
  let count = 0;
  const walk = (root: Node) => {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
    for (let node: Node | null = walker.currentNode; node; node = walker.nextNode()) {
      count++;
      if (node instanceof Element && node.shadowRoot) walk(node.shadowRoot);
    }
  };
  walk(document.documentElement);
  return count;
}

/** React render time (ms) per profiled part since `before` (a copy of `mounted.renderMs`). */
const reactSince = (before: Readonly<Record<string, number>>) =>
  Object.fromEntries(
    Object.entries(mounted.renderMs).map(([id, total]) => [id, round(total - (before[id] ?? 0))]),
  );

const heapMb = () => {
  const memory = (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory;
  return memory ? round(memory.usedJSHeapSize / 1_048_576) : null;
};

const hosts = () => [...document.querySelectorAll<HTMLElement>("[data-canvas-frame-id]")];
const filled = (host: HTMLElement) =>
  host.shadowRoot?.querySelector("[data-matter-layer-id]") != null;
const onScreen = (root: HTMLElement) => {
  const box = root.getBoundingClientRect();
  return hosts().filter((host) => {
    const rect = host.getBoundingClientRect();
    return (
      rect.right > box.left &&
      rect.left < box.right &&
      rect.bottom > box.top &&
      rect.top < box.bottom
    );
  });
};
const waitFor = async (check: () => boolean, timeout = 30_000) => {
  const start = performance.now();
  while (!check()) {
    if (performance.now() - start > timeout) throw new Error("timed out");
    await raf();
  }
};

describe.skipIf(!BENCH)("canvas performance (VITE_MATTER_DESIGN_BENCH=1)", () => {
  it(
    "opens, pans, zooms, selects and drags a 48-frame page of ~10k layers",
    { timeout: 600_000 },
    async () => {
      resetCanvasStores();
      const previous = { width: window.innerWidth, height: window.innerHeight };
      await page.viewport(1280, 860);
      await using _viewport = {
        [Symbol.asyncDispose]: async () => {
          flushCanvasCameras();
          await page.viewport(previous.width, previous.height);
        },
      };
      const frames = stressFrames();
      // The page's default camera: the first open fits every frame, as in the app.
      const work = workOf(frames, { viewport: CANVAS_DEFAULT_VIEWPORT });
      serveCanvas(native, work);
      const layers = frames.reduce((total, frame) => total + frame.layers.nodes.length, 0);
      /** Mounts the editor and waits until every frame on screen shows its layers. */
      const open = async () => {
        const start = performance.now();
        const { result, ...tasks } = await longTasks(async () => {
          // Outside act(), as the app mounts: deferred panel renders run in React's own tasks.
          const opened = await mountCanvas(work, {
            toolbar: true,
            layers: true,
            inspector: true,
            size: { width: 760, height: 760 },
            act: false,
          });
          await waitFor(() => {
            const shown = onScreen(opened.root);
            return hosts().length === frames.length && shown.length > 0 && shown.every(filled);
          });
          await raf();
          await raf();
          return opened;
        });
        return {
          opened: result,
          stats: {
            ms: round(performance.now() - start),
            ...tasks,
            liveFrames: hosts().filter(filled).length,
            reactMs: reactSince({}),
          },
        };
      };

      const first = await open();
      const { root } = first.opened;
      await sleep(500);

      const centre = () => {
        const box = root.getBoundingClientRect();
        return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
      };
      const wheel = (init: WheelEventInit) =>
        root.dispatchEvent(
          new WheelEvent("wheel", {
            bubbles: true,
            cancelable: true,
            clientX: centre().x,
            clientY: centre().y,
            ...init,
          }),
        );
      const key = (code: string, keyName: string, init: KeyboardEventInit = {}) => {
        root.focus({ preventScroll: true });
        for (const type of ["keydown", "keyup"])
          root.dispatchEvent(
            new KeyboardEvent(type, {
              code,
              key: keyName,
              bubbles: true,
              cancelable: true,
              ...init,
            }),
          );
      };
      const steps = async (count: number, each: (at: number) => void) => {
        for (let at = 0; at < count; at++) await step(() => each(at));
      };
      const panLoop = () =>
        record(() =>
          steps(240, (at) =>
            wheel(at < 120 ? { deltaX: 14, deltaY: 6 } : { deltaX: -14, deltaY: -6 }),
          ),
        );
      const pinchLoop = () =>
        record(() => steps(120, (at) => wheel({ deltaY: at < 60 ? -1.5 : 1.5, ctrlKey: true })));
      const fitAll = async () => {
        key("Digit1", "!", { shiftKey: true });
        await sleep(500);
      };
      const actualSize = async () => {
        key("Digit0", ")", { shiftKey: true });
        await sleep(500);
      };
      const stats = () => ({
        nodes: nodeCount(),
        liveFrames: hosts().filter(filled).length,
        heapMb: heapMb(),
      });

      await fitAll();
      const fit = { ...stats(), pan: await panLoop(), pinch: await pinchLoop() };
      await fitAll();
      await actualSize();
      const actual = { ...stats(), pan: await panLoop(), pinch: await pinchLoop() };
      await actualSize();

      // A layer near the middle of the viewport, as a click would find it.
      const box = root.getBoundingClientRect();
      const point = (() => {
        for (const host of onScreen(root))
          for (const layer of host.shadowRoot?.querySelectorAll<HTMLElement>(
            "[data-matter-layer-id]",
          ) ?? []) {
            const rect = layer.getBoundingClientRect();
            const x = rect.left + rect.width / 2;
            const y = rect.top + rect.height / 2;
            if (rect.width < 40 || rect.height < 16 || rect.width > 400) continue;
            if (x < box.left + 80 || x > box.right - 80 || y < box.top + 80 || y > box.bottom - 140)
              continue;
            return { x, y };
          }
        throw new Error("no layer in view");
      })();
      const hover = await record(async () => {
        await steps(120, (at) =>
          pointer(
            root,
            "pointermove",
            box.left + 80 + ((box.width - 160) * at) / 120,
            box.top + box.height / 2 + Math.sin(at / 6) * 140,
            { buttons: 0 },
          ),
        );
      }, 200);

      const pressed = document.elementFromPoint(point.x, point.y)!;
      const selectReact = { ...mounted.renderMs };
      const selectStart = performance.now();
      const clicked = await longTasks(async () => {
        pointer(pressed, "pointerdown", point.x, point.y);
        pointer(pressed, "pointerup", point.x, point.y);
        await waitFor(() => root.querySelector("[data-canvas-selection-outline]") !== null, 5_000);
        await raf();
        await raf();
        const ms = round(performance.now() - selectStart);
        await sleep(300);
        return ms;
      });
      const select = {
        ms: clicked.result,
        longTaskMax: clicked.longTaskMax,
        reactMs: reactSince(selectReact),
      };

      const dragReact = { ...mounted.renderMs };
      const drag = await record(async () => {
        pointer(pressed, "pointerdown", point.x, point.y);
        await raf();
        await steps(60, (at) => pointer(root, "pointermove", point.x + (at + 1) * 3, point.y));
        pointer(root, "pointerup", point.x + 180, point.y);
      }, 600);
      const dragReactMs = reactSince(dragReact);

      const commandsReact = { ...mounted.renderMs };
      const commands = await record(async () => {
        for (let at = 0; at < 6; at++) {
          key("KeyN", "n");
          await sleep(450);
        }
        await fitAll();
      }, 200);
      const commandsReactMs = reactSince(commandsReact);
      const end = stats();

      // Coming back: the page reopens where this client left its camera, at 100%.
      await actualSize();
      flushCanvasCameras();
      await first.opened.screen.unmount();
      mounted.renderMs = {};
      const reopened = await open();
      await reopened.opened.screen.unmount();

      const result = {
        frames: frames.length,
        layers,
        open: first.stats,
        fit,
        actual,
        hover,
        select,
        drag: { ...drag, reactMs: dragReactMs },
        commands: { ...commands, reactMs: commandsReactMs },
        end,
        reopen: reopened.stats,
      };
      console.log(`canvas-perf ${JSON.stringify(result)}`);
      expect(result.frames).toBe(48);
    },
  );
});
