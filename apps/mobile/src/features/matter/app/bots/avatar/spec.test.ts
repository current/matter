import { describe, expect, it } from "vite-plus/test";

import {
  AVATAR_RESTING_BLINK_SECONDS,
  avatarClipPool,
  avatarClock,
  avatarNextRestingBlink,
  avatarSchedulePose,
  avatarSharedSchedule,
  shippedBotAvatarShapePath,
  SHIPPED_BOT_AVATAR_SHAPES,
} from "./spec";

const base = {
  mode: "lazy" as const,
  onScreen: true,
  size: 40,
  state: "working" as const,
  settling: false,
  reducedMotion: false,
};

describe("avatarClock", () => {
  it("runs a working bot on screen", () => {
    expect(avatarClock(base)).toBe("running");
  });
  it("holds still under Reduce Motion, off screen and at small sizes", () => {
    expect(avatarClock({ ...base, reducedMotion: true })).toBe("still");
    expect(avatarClock({ ...base, onScreen: false })).toBe("still");
    expect(avatarClock({ ...base, size: 20 })).toBe("still");
  });
  it("stops a lazy avatar at rest once it has settled", () => {
    expect(avatarClock({ ...base, state: "idle" })).toBe("still");
    expect(avatarClock({ ...base, state: "idle", mode: "live" })).toBe("parked");
  });
});

describe("avatarSharedSchedule", () => {
  it("gives two copies of one bot the same pose at the same moment", () => {
    const pool = avatarClipPool("working", 40, "lazy");
    const now = 1_000_000.25;
    const first = avatarSharedSchedule(pool, "bot-a", now);
    const second = avatarSharedSchedule(pool, "bot-a", now);
    expect(avatarSchedulePose(first, now + 3)).toEqual(avatarSchedulePose(second, now + 3));
  });
});

describe("avatarNextRestingBlink", () => {
  it("finds the next blink window and merges adjacent double-blinks", () => {
    const segments = [
      { start: 10, duration: 5, clip: "rest" },
      { start: 15, duration: 5.5, clip: "blink" },
    ];
    expect(avatarNextRestingBlink(segments, 10)).toEqual({
      start: 12.4,
      end: 12.4 + AVATAR_RESTING_BLINK_SECONDS,
    });
    expect(avatarNextRestingBlink(segments, 13)).toEqual({
      start: 17,
      end: 17.36 + AVATAR_RESTING_BLINK_SECONDS,
    });
    expect(avatarNextRestingBlink(segments, 20)).toBeNull();
  });
});

describe("shippedBotAvatarShapePath", () => {
  it("wraps out-of-range shapes onto the eight", () => {
    expect(shippedBotAvatarShapePath(8)).toBe(SHIPPED_BOT_AVATAR_SHAPES.hex);
    expect(shippedBotAvatarShapePath(-1)).toBe(shippedBotAvatarShapePath(7));
  });
});
