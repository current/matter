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
  const host = document.createElement("span");
  const canvas = document.createElement("span");
  parent.append(host);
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

it("only wakes a resting avatar for its own row and cancels pending gaze on leave", () => {
  using _timers = fakeTimers();
  const frames = createFrameHarness();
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
    row.dispatchEvent(new PointerEvent("pointerleave"));
    frames.step(55);
    expect(frames.pending).toBe(0);
    const restSvg = svgSignature(canvas);
    expect(restSvg.length).toBeGreaterThan(20);
    const scheduled = frames.totalScheduled;
    window.dispatchEvent(new PointerEvent("pointermove", { clientX: 400, clientY: 10 }));
    frames.step(200);
    expect(frames.totalScheduled).toBe(scheduled);
    expect(svgSignature(canvas)).toBe(restSvg);

    row.dispatchEvent(new PointerEvent("pointerenter"));
    expect(host.hasAttribute("data-attentive")).toBe(true);
    frames.step(35);
    expect(frames.pending).toBe(0);
    const centered = svgSignature(canvas);
    expect(centered).not.toBe(restSvg);

    row.dispatchEvent(new PointerEvent("pointermove", { clientX: 140, clientY: 10 }));
    frames.step(12);
    const right = svgSignature(canvas);
    expect(right).not.toBe(centered);
    host.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, clientX: 2, clientY: 20 }));
    frames.step(12);
    expect(svgSignature(canvas)).not.toBe(right);

    row.dispatchEvent(new PointerEvent("pointermove", { clientX: 140, clientY: 10 }));
    row.dispatchEvent(new PointerEvent("pointerleave"));
    expect(host.hasAttribute("data-attentive")).toBe(false);
    frames.step(50);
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
    row.dispatchEvent(new PointerEvent("pointermove", { clientX: 100, clientY: 20 }));
    expect(host.hasAttribute("data-attentive")).toBe(false);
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
