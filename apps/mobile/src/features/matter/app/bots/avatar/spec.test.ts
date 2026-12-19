import { expect, it } from "vite-plus/test";
import { SHIPPED_BOT_AVATAR_SHAPE_KEYS, shippedBotAvatarShapePath, botColorHex } from "./spec";
it("provides native outline paths and adaptive legacy ink", () => {
  for (const i of SHIPPED_BOT_AVATAR_SHAPE_KEYS.keys())
    expect(shippedBotAvatarShapePath(i)).toMatch(/^M.+Z$/);
  expect(botColorHex("white", true)).toBe("#FFFFFF");
  expect(botColorHex("white")).toBe("#000000");
});
