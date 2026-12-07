import { describe, expect, it } from "vite-plus/test";

import {
  avatarClipPool,
  avatarClock,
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

describe("shippedBotAvatarShapePath", () => {
  it("wraps out-of-range shapes onto the eight", () => {
    expect(shippedBotAvatarShapePath(8)).toBe(SHIPPED_BOT_AVATAR_SHAPES.hex);
    expect(shippedBotAvatarShapePath(-1)).toBe(shippedBotAvatarShapePath(7));
  });
});
