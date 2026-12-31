import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { PointerEvent } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const mounts: string[] = [];
const releases: string[] = [];

vi.mock("~/rpc/atomRegistry", () => ({
  appAtomRegistry: {
    mount: (atom: { key: string }) => {
      mounts.push(atom.key);
      return () => releases.push(atom.key);
    },
  },
}));
vi.mock("~/state/threads", () => ({
  environmentThreadStateAtom: (environmentId: string, threadId: string) => ({
    key: `${environmentId}/${threadId}`,
  }),
}));

const { warmThreadOnPress } = await import("./matterThreadPressPrefetch");

const ref = { environmentId: EnvironmentId.make("env"), threadId: ThreadId.make("thread") };
const press = (init: Partial<PointerEvent> = {}) =>
  warmThreadOnPress(
    { button: 0, ctrlKey: false, pointerType: "mouse", ...init } as PointerEvent,
    ref,
  );
const lift = (type: "pointerup" | "pointercancel" = "pointerup") =>
  window.dispatchEvent(new Event(type));

describe("warmThreadOnPress", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("window", new EventTarget());
    mounts.length = 0;
    releases.length = 0;
  });
  afterEach(() => {
    vi.runAllTimers();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("subscribes once on a primary press and lets go a second after the press ends", () => {
    press();
    expect(mounts).toEqual(["env/thread"]);
    lift();
    vi.advanceTimersByTime(999);
    expect(releases).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(releases).toEqual(["env/thread"]);
  });

  it("reuses the hold for a second press before it is released", () => {
    press();
    lift();
    vi.advanceTimersByTime(500);
    press();
    vi.advanceTimersByTime(5_000);
    expect(mounts).toEqual(["env/thread"]);
    expect(releases).toEqual([]);
    lift("pointercancel");
    vi.advanceTimersByTime(1_000);
    expect(releases).toEqual(["env/thread"]);
  });

  it("ignores presses that do not open the thread: secondary buttons, Ctrl-click and touch", () => {
    press({ button: 2 });
    press({ ctrlKey: true });
    press({ pointerType: "touch" });
    expect(mounts).toEqual([]);
  });
});
