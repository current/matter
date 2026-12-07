import { describe, expect, it } from "vite-plus/test";

import {
  MATTER_BOT_AVATAR_REST_MS,
  matterBotAvatarFrame,
  matterBotAvatarRuns,
  matterBotAvatarState,
  matterBotAvatarTraits,
} from "./motion.ts";
import { MATTER_BOT_AVATAR_SHAPE_KEYS, matterBotAvatarShapePath } from "./shapes.ts";
import { MATTER_BOT_AVATAR_COLORS, matterBotEyeTone } from "./colors.ts";

const traits = matterBotAvatarTraits("6f1c2a52-6a77-4c1e-9e0c-0d0c6f4b7d10");

describe("bot avatar spec", () => {
  it("has 8 shapes and 11 colours", () => {
    expect(MATTER_BOT_AVATAR_SHAPE_KEYS).toHaveLength(8);
    expect(MATTER_BOT_AVATAR_COLORS).toHaveLength(11);
    expect(matterBotAvatarShapePath(9)).toBe(matterBotAvatarShapePath(1));
  });

  it("keeps eyes readable on pale bodies", () => {
    expect(matterBotEyeTone("#FFFFFF")).toBe("dark");
    expect(matterBotEyeTone("#2A92FE")).toBe("page");
  });

  it("maps activity to faces", () => {
    expect(matterBotAvatarState("needs-you")).toBe("waiting");
    expect(matterBotAvatarState("waiting")).toBe("thinking");
    expect(matterBotAvatarState("failed")).toBe("error");
  });

  it("is deterministic, so copies of one bot draw the same frame", () => {
    const a = matterBotAvatarFrame({ state: "working", traits, timeMs: 1_234_567 });
    const b = matterBotAvatarFrame({
      state: "working",
      traits: matterBotAvatarTraits("6f1c2a52-6a77-4c1e-9e0c-0d0c6f4b7d10"),
      timeMs: 1_234_567,
    });
    expect(a).toEqual(b);
  });

  it("draws a still face with the state's lids and no motion", () => {
    const still = matterBotAvatarFrame({ state: "error", traits, timeMs: 5, still: true });
    expect(still.eyeScaleY).toBeCloseTo(0.68);
    expect(still.bodyY).toBe(0);
  });

  it("hops: the body rises mid-hop and lands home", () => {
    const mid = matterBotAvatarFrame({ state: "idle", traits, timeMs: 0, hop: 0.4 });
    expect(mid.bodyY).toBeLessThan(-30);
    const done = matterBotAvatarFrame({ state: "idle", traits, timeMs: 0, hop: 1 });
    expect(done.bodyY).toBe(0);
  });

  it("looks toward the pointer while idle", () => {
    const right = matterBotAvatarFrame({ state: "idle", traits, timeMs: 0, look: { x: 1, y: 0 } });
    expect(right.eyeX).toBeGreaterThan(0);
  });

  it("rests an idle face after a while and keeps small avatars still", () => {
    const base = {
      state: "idle" as const,
      size: 40,
      onScreen: true,
      reducedMotion: false,
      wokeAtMs: 0,
      hopping: false,
    };
    expect(matterBotAvatarRuns({ ...base, nowMs: 1000 })).toBe(true);
    expect(matterBotAvatarRuns({ ...base, nowMs: MATTER_BOT_AVATAR_REST_MS + 1 })).toBe(false);
    expect(matterBotAvatarRuns({ ...base, state: "working", nowMs: 1e9 })).toBe(true);
    expect(matterBotAvatarRuns({ ...base, size: 18, state: "working", nowMs: 0 })).toBe(false);
    expect(matterBotAvatarRuns({ ...base, reducedMotion: true, state: "working", nowMs: 0 })).toBe(
      false,
    );
  });
});
