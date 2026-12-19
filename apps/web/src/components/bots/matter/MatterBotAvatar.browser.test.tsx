import { fakeTimers } from "../../../../test/render";
import { expect, it, vi } from "vite-plus/test";
import { registerAvatar } from "./matterBotAvatarDriver";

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
