import { panelAction } from "./panelAction";
import { describe, expect, it } from "vite-plus/test";

import {
  VOICE_ORB_PANEL_WIDTH,
  createTrailingThrottle,
  isVoiceOrbPanelAction,
  shouldShowVoiceOrbPanel,
  voiceOrbPanelActionRevealsMain,
  voiceOrbPanelBounds,
} from "../../../../matter/voice-assistant/voiceOrbPanel";

describe("shouldShowVoiceOrbPanel", () => {
  it("shows only for an open session, Matter not in front, and the orb setting", () => {
    for (const sessionOpen of [true, false]) {
      for (const mainWindowFocused of [true, false]) {
        for (const voiceOverlay of ["orb", "island"] as const) {
          expect(
            shouldShowVoiceOrbPanel({
              sessionOpen,
              mainWindowFocused,
              voiceOverlay,
              islandEnabled: true,
            }),
          ).toBe(sessionOpen && !mainWindowFocused && voiceOverlay === "orb");
        }
      }
    }
  });

  it("shows for Island only when the Island is off, so something stays over other apps", () => {
    expect(
      shouldShowVoiceOrbPanel({
        sessionOpen: true,
        mainWindowFocused: false,
        voiceOverlay: "island",
        islandEnabled: false,
      }),
    ).toBe(true);
  });
});

describe("voiceOrbPanelBounds", () => {
  const workArea = { x: 0, y: 25, width: 1512, height: 870 };

  it("centres the panel above the bottom of the work area", () => {
    const bounds = voiceOrbPanelBounds(workArea, 140);
    expect(bounds.width).toBe(VOICE_ORB_PANEL_WIDTH);
    expect(bounds.x).toBe(532);
    expect(bounds.height).toBe(140);
    // The card ends 24pt above the edge; the window keeps 20pt below it for the shadow.
    expect(bounds.y + bounds.height).toBe(25 + 870 - 4);
  });

  it("grows upward for the exception line and keeps a sane height", () => {
    const base = voiceOrbPanelBounds(workArea, 140);
    const taller = voiceOrbPanelBounds(workArea, 190);
    expect(taller.y + taller.height).toBe(base.y + base.height);
    expect(voiceOrbPanelBounds(workArea, 0).height).toBe(100);
    expect(voiceOrbPanelBounds(workArea, 10_000).height).toBe(280);
  });

  it("follows a display that is not at the origin", () => {
    const bounds = voiceOrbPanelBounds({ x: -1920, y: 0, width: 1920, height: 1080 }, 140);
    expect(bounds.x).toBe(-1920 + 736);
  });
});

describe("voice orb panel actions", () => {
  it("accepts only known actions", () => {
    expect(isVoiceOrbPanelAction("end")).toBe(true);
    expect(isVoiceOrbPanelAction("action:retry")).toBe(true);
    expect(isVoiceOrbPanelAction("action:delete-everything")).toBe(false);
    expect(isVoiceOrbPanelAction({ type: "end" })).toBe(false);
  });

  it("brings Matter forward only for what shows in its window", () => {
    expect(voiceOrbPanelActionRevealsMain("open")).toBe(true);
    expect(voiceOrbPanelActionRevealsMain("action:review-approval")).toBe(true);
    expect(voiceOrbPanelActionRevealsMain("toggle-mute")).toBe(false);
    expect(voiceOrbPanelActionRevealsMain("action:retry")).toBe(false);
  });
});

describe("createTrailingThrottle", () => {
  const harness = () => {
    let now = 0;
    const timers: Array<{ at: number; run: () => void; live: boolean }> = [];
    const sent: Array<number | null> = [];
    const throttle = createTrailingThrottle<number | null>(50, (value) => sent.push(value), {
      now: () => now,
      schedule: (run, delayMs) => {
        const timer = { at: now + delayMs, run, live: true };
        timers.push(timer);
        return () => {
          timer.live = false;
        };
      },
    });
    const advance = (ms: number) => {
      now += ms;
      for (const timer of timers) {
        if (timer.live && timer.at <= now) {
          timer.live = false;
          timer.run();
        }
      }
    };
    return { throttle, sent, advance };
  };

  it("sends at most once per interval and ends on the newest value", () => {
    const { throttle, sent, advance } = harness();
    throttle.push(1);
    expect(sent).toEqual([1]);
    for (let value = 2; value <= 5; value += 1) {
      advance(10);
      throttle.push(value);
    }
    expect(sent).toEqual([1]);
    advance(10);
    expect(sent).toEqual([1, 5]);
    advance(100);
    expect(sent).toEqual([1, 5]);
  });

  it("flushes a final value at once and drops what was pending", () => {
    const { throttle, sent, advance } = harness();
    throttle.push(1);
    advance(5);
    throttle.push(2);
    throttle.flushNow(null);
    expect(sent).toEqual([1, null]);
    advance(100);
    expect(sent).toEqual([1, null]);
  });
});

it("rejects another window and stale actions after a session changes", () => {
  const end = { epoch: "a.1", action: "end" };
  expect(panelAction(end, "a.1")).toBe("end");
  expect(panelAction(end, "b.1")).toBeNull();
  expect(panelAction(end, "a.2")).toBeNull();
  expect(panelAction("end", "a.1")).toBeNull();
  expect(panelAction({ ...end, action: "stop-speech" }, "a.1")).toBe("stop-speech");
});
