import { useState } from "react";
import { fakeTimers, render } from "../../../../test/render";
import { expect, it, vi } from "vite-plus/test";
import { MatterBotAvatar } from "./MatterBotAvatar";
import { registerAvatar } from "./matterBotAvatarDriver";

function svgSignature(canvas: HTMLElement): string {
  return Array.from(canvas.querySelectorAll("path, g[transform]"), (el) =>
    el.tagName.toLowerCase() === "path"
      ? `d:${el.getAttribute("d") ?? ""}`
      : `t:${el.getAttribute("transform") ?? ""}`,
  ).join("|");
}

function createFrameHarness() {
  let nextId = 1;
  let nowMs = 1000;
  const callbacks = new Map<number, FrameRequestCallback>();
  let totalScheduled = 0;
  vi.spyOn(performance, "now").mockImplementation(() => nowMs);
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
    totalScheduled += 1;
    const id = nextId++;
    callbacks.set(id, cb);
    return id;
  });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => {
    callbacks.delete(id);
  });
  return {
    get pending() {
      return callbacks.size;
    },
    get totalScheduled() {
      return totalScheduled;
    },
    step(frames: number, dtMs = 40) {
      for (let i = 0; i < frames; i++) {
        nowMs += dtMs;
        vi.advanceTimersByTime(dtMs);
        const batch = [...callbacks.values()];
        callbacks.clear();
        for (const cb of batch) cb(nowMs);
      }
    },
  };
}

it("parks hidden avatars and resumes an interrupted sleep and approval cycle", () => {
  using _timers = fakeTimers();
  vi.stubGlobal("requestAnimationFrame", () => 1);
  const parent = document.createElement("div");
  parent.dataset.matterBotHeader = "";
  const host = document.createElement("span");
  const canvas = document.createElement("span");
  const form = document.createElement("form");
  form.dataset.chatComposerForm = "true";
  const input = document.createElement("input");
  form.append(input);
  parent.append(host, form);
  host.append(canvas);
  document.body.append(parent);
  let intersect: (visible: boolean) => void = () => {};
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(callback: (entries: { isIntersecting: boolean }[]) => void) {
        intersect = (visible) => callback([{ isIntersecting: visible }]);
      }
      observe() {}
      disconnect() {}
    },
  );
  const face = {
    shape: 1,
    ink: "#123456",
    state: "idle",
    size: 40,
    still: false,
    isEmphasized: false,
    spinSignal: 0,
    celebrateSignal: 0,
    poke: "bounce",
  } as const;
  const driver = registerAvatar(host, canvas, "test-avatar", "sample", "spring", face);
  try {
    intersect(true);
    expect(canvas.querySelector("svg")).not.toBeNull();
    expect(host.hasAttribute("data-paused")).toBe(false);
    host.dispatchEvent(new PointerEvent("pointerenter"));
    window.dispatchEvent(new PointerEvent("pointermove", { clientX: 20, clientY: 50 }));
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new PointerEvent("pointerover", { bubbles: true }));
    form.dispatchEvent(new Event("submit", { bubbles: true }));
    host.click();
    driver.update({ ...face, spinSignal: 1, celebrateSignal: 1 });
    vi.advanceTimersByTime(2199);
    expect(host.dataset.state).toBe("happy");
    driver.update({ ...face, state: "searching", celebrateSignal: 1 });
    vi.advanceTimersByTime(1);
    expect(host.dataset.state).toBe("searching");
    driver.update({ ...face, state: "sleeping", celebrateSignal: 1 });
    expect(host.dataset.state).toBe("sleeping");
    driver.update({ ...face, celebrateSignal: 1 });
    expect(host.dataset.state).toBe("waking");
    vi.advanceTimersByTime(1600);
    expect(host.dataset.state).toBe("idle");
    driver.update({ ...face, state: "blocked", celebrateSignal: 1 });
    vi.advanceTimersByTime(119999);
    expect(host.dataset.state).toBe("blocked");
    vi.advanceTimersByTime(1);
    expect(host.dataset.state).toBe("drowsy");
    intersect(false);
    expect(host.hasAttribute("data-paused")).toBe(true);
  } finally {
    driver.dispose();
    parent.remove();
    vi.unstubAllGlobals();
  }
});

it("wakes a settled idle avatar on pointer gaze, row hover, and click, then settles to zero rAF", () => {
  using _timers = fakeTimers();
  const frames = createFrameHarness();
  vi.spyOn(Math, "random").mockReturnValue(0.99);
  const row = document.createElement("a");
  row.dataset.matterBotRow = "";
  const host = document.createElement("span");
  const canvas = document.createElement("span");
  host.style.display = "inline-block";
  host.style.width = "26px";
  host.style.height = "26px";
  host.append(canvas);
  row.append(host);
  document.body.append(row);
  let intersect: (visible: boolean) => void = () => {};
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(callback: (entries: { isIntersecting: boolean }[]) => void) {
        intersect = (visible) => callback([{ isIntersecting: visible }]);
      }
      observe() {}
      disconnect() {}
    },
  );
  const face = {
    shape: 2,
    ink: "#224466",
    state: "idle",
    size: 26,
    still: false,
    isEmphasized: false,
    spinSignal: 0,
    celebrateSignal: 0,
    poke: "bounce",
  } as const;
  const driver = registerAvatar(host, canvas, "sidebar-avatar", "bot-1", "smooth", face);
  try {
    intersect(true);
    // Idle avatar settles with zero rAF burn when untouched for >2s.
    frames.step(55, 40);
    expect(frames.pending).toBe(0);
    const restSvg = svgSignature(canvas);
    expect(restSvg.length).toBeGreaterThan(20);

    // Pointer movement wakes the settled idle avatar and turns its 3D gaze toward the cursor.
    window.dispatchEvent(new PointerEvent("pointermove", { clientX: 400, clientY: 10 }));
    expect(frames.pending).toBeGreaterThan(0);
    frames.step(12, 40);
    const gazeRightSvg = svgSignature(canvas);
    expect(gazeRightSvg).not.toBe(restSvg);

    // Moving the pointer to the opposite side updates gaze smoothly.
    window.dispatchEvent(new PointerEvent("pointermove", { clientX: -300, clientY: 360 }));
    frames.step(12, 40);
    const gazeLeftSvg = svgSignature(canvas);
    expect(gazeLeftSvg).not.toBe(gazeRightSvg);
    expect(gazeLeftSvg).not.toBe(restSvg);

    // Leaving the pointer untouched for >2s relaxes gaze back to rest with zero pending rAF.
    frames.step(90, 40);
    expect(frames.pending).toBe(0);
    expect(svgSignature(canvas)).toBe(restSvg);

    // Hovering anywhere on the enclosing [data-matter-bot-row] perks (surprised) and bounces the bot.
    row.dispatchEvent(new PointerEvent("pointerenter"));
    expect(frames.pending).toBeGreaterThan(0);
    frames.step(5, 40);
    const hoveredBounceSvg = svgSignature(canvas);
    expect(hoveredBounceSvg).not.toBe(restSvg);
    // After the bounce settles, the hovered bot stays surprised with zero idle rAF burn.
    frames.step(30, 40);
    expect(frames.pending).toBe(0);
    const hoveredHeldSvg = svgSignature(canvas);
    expect(hoveredHeldSvg).not.toBe(restSvg);

    // Leaving the row smoothly relaxes back to neutral and zero rAF.
    row.dispatchEvent(new PointerEvent("pointerleave"));
    expect(frames.pending).toBeGreaterThan(0);
    frames.step(25, 40);
    expect(frames.pending).toBe(0);
    expect(svgSignature(canvas)).toBe(restSvg);

    // Clicking the row pokes the settled idle avatar and then returns to zero rAF.
    row.click();
    expect(frames.pending).toBeGreaterThan(0);
    frames.step(5, 40);
    expect(svgSignature(canvas)).not.toBe(restSvg);
    frames.step(30, 40);
    expect(frames.pending).toBe(0);
    expect(svgSignature(canvas)).toBe(restSvg);
  } finally {
    driver.dispose();
    row.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});

it("keeps avatars static under prefers-reduced-motion: reduce", () => {
  using _timers = fakeTimers();
  const frames = createFrameHarness();
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query === "(prefers-reduced-motion: reduce)",
    media: query,
    addEventListener() {},
    removeEventListener() {},
  }));
  const row = document.createElement("a");
  row.dataset.matterBotRow = "";
  const host = document.createElement("span");
  const canvas = document.createElement("span");
  host.append(canvas);
  row.append(host);
  document.body.append(row);
  let intersect: (visible: boolean) => void = () => {};
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(callback: (entries: { isIntersecting: boolean }[]) => void) {
        intersect = (visible) => callback([{ isIntersecting: visible }]);
      }
      observe() {}
      disconnect() {}
    },
  );
  const driver = registerAvatar(host, canvas, "reduced-avatar", "bot-reduced", "smooth", {
    shape: 3,
    ink: "#335577",
    state: "idle",
    size: 26,
    still: false,
    isEmphasized: false,
    spinSignal: 0,
    celebrateSignal: 0,
    poke: "bounce",
  });
  try {
    intersect(true);
    expect(host.hasAttribute("data-paused")).toBe(true);
    const staticSvg = svgSignature(canvas);
    window.dispatchEvent(new PointerEvent("pointermove", { clientX: 300, clientY: 40 }));
    row.dispatchEvent(new PointerEvent("pointerenter"));
    row.click();
    frames.step(40, 40);
    expect(frames.totalScheduled).toBe(0);
    expect(svgSignature(canvas)).toBe(staticSvg);
  } finally {
    driver.dispose();
    row.remove();
    vi.unstubAllGlobals();
  }
});

it("preserves the live SVG across unrelated parent re-renders", async () => {
  function Harness() {
    const [tick, setTick] = useState(0);
    return (
      <div>
        <button type="button" onClick={() => setTick((n) => n + 1)}>
          bump-{tick}
        </button>
        <MatterBotAvatar
          avatar={{ kind: "mascot", shape: 4, color: "violet" }}
          identity="bot-stable"
          size={26}
        />
      </div>
    );
  }
  await using screen = await render(<Harness />);
  const svgBefore = screen.container.querySelector("svg");
  expect(svgBefore).not.toBeNull();
  const button = screen.container.querySelector("button");
  button?.click();
  await vi.waitFor(() => expect(button?.textContent).toBe("bump-1"));
  expect(screen.container.querySelector("svg")).toBe(svgBefore);
});
