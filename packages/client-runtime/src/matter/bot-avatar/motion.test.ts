import { expect, it } from "vite-plus/test";
import {
  avatarHash,
  avatarTree,
  avatarPalette,
  avatarStates,
  computeGroupSlots,
  createBotSim,
  createStatePlayer,
  defaultMatterBotAvatar,
  liveAvatarState,
  MATTER_BOT_AVATAR_SHAPE_KEYS as shapes,
  COLORS,
  matterBotAvatarShapeKey,
  shapeToBody,
} from "./index.ts";
it("preserves wire indexes and projects every body", () => {
  expect(shapes.slice(0, 8)).toEqual([
    "hex",
    "wedge",
    "squircle",
    "tablet",
    "pebble",
    "blob",
    "teardrop",
    "cloud",
  ]);
  expect(matterBotAvatarShapeKey(-1)).toBe("hex");
  expect(new Set(shapes.map(shapeToBody)).size).toBe(28);
  for (const i of shapes.keys())
    expect(avatarTree(i, "#123456", 64, "a").children.length).toBeGreaterThan(0);
  expect(COLORS.length).toBe(11);
  for (const c of COLORS)
    for (const dark of [true, false])
      expect(avatarPalette(c.id, dark).gradient).toBe(
        `linear-gradient(135deg, ${dark ? c.darkFrom : c.lightFrom}, ${dark ? c.darkTo : c.lightTo})`,
      );
  expect(avatarHash("hello")).toBe(0x4f9f2cab);
  for (const id of shapes) {
    expect(defaultMatterBotAvatar(id)).toEqual(defaultMatterBotAvatar(id));
    expect(defaultMatterBotAvatar(id).color).not.toBe("black");
  }
});
it("loads every clip and morph, using compact idle and timed handovers", () => {
  expect(avatarStates.length).toBe(53);
  for (const state of avatarStates) {
    const sim = createBotSim({ body: "sphere" });
    const player = createStatePlayer(sim, state, { seed: 1, isCompact: true });
    if (state === "idle") expect(player.clip).toBe("Idle_B");
    player.advance(state === "blocked" ? 120 : 1.6);
    if (state === "blocked") expect(player.state).toBe("drowsy");
    if (state === "waking") expect(player.state).toBe("idle");
  }
});
it("prioritizes sleep, stream, tool, approval, then recent outcomes", () => {
  const busy = { running: true, streaming: true, awaitingUserResponse: true };
  expect(liveAvatarState({ ...busy, isAsleep: true }, 0)).toBe("sleeping");
  expect(liveAvatarState(busy, 0)).toBe("streaming");
  for (const [tool, state] of Object.entries({
    reasoning: "thinking",
    web_search: "searching",
    web_fetch: "reading",
    read_file: "reading",
    mcp: "orbit",
    apply_patch: "writing",
    coding_agent: "coding",
    imagegen: "progress",
    exec_command: "running",
    screenshot: "computing",
    file_transfer: "controlling",
    delegate_task: "sending",
    messaging: "sending",
    user_input: "waiting",
    other: "working",
  }))
    expect(liveAvatarState({ ...busy, streaming: false, tool }, 0), tool).toBe(state);
  for (const now of [119999, 120000])
    expect(liveAvatarState({ awaitingUserResponse: true, blockedAtMs: 0 }, now)).toBe(
      now < 120000 ? "blocked" : "drowsy",
    );
  for (const outcome of ["success", "error", "cancelled"] as const) {
    expect(liveAvatarState({ settledAtMs: 0, outcome }, 7999)).toBe(
      outcome === "success" ? "finished" : outcome === "error" ? "failed" : "idle",
    );
    expect(liveAvatarState({ settledAtMs: 0, outcome }, 8000)).toBe("idle");
  }
});
it("fits the diagonal, triangle and grid", () => {
  expect(computeGroupSlots(2, 9)).toEqual([
    { x: 0, y: 0, size: 6 },
    { x: 3, y: 3, size: 6 },
  ]);
  expect(computeGroupSlots(3, 9)[0]).toEqual({ x: 2, y: 0, size: 5 });
  expect(computeGroupSlots(4, 9).map((s) => [s.x, s.y])).toEqual([
    [0, 0],
    [4, 0],
    [0, 4],
    [4, 4],
  ]);
});
