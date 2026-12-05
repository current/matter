import { describe, expect, it } from "vite-plus/test";

import { matterDevUserDataDir } from "./DesktopUserData.matter.ts";

describe("matterDevUserDataDir", () => {
  const env = { T3CODE_DESKTOP_USER_DATA_DIR: "/work/.t3/electron-profile" };

  it("gives a dev window the profile T3CODE_DESKTOP_USER_DATA_DIR names", () => {
    expect(matterDevUserDataDir(true, env)).toBe("/work/.t3/electron-profile");
  });

  it("is ignored by packaged builds", () => {
    expect(matterDevUserDataDir(false, env)).toBeUndefined();
  });

  it("falls back to the shared dev profile when unset or blank", () => {
    expect(matterDevUserDataDir(true, {})).toBeUndefined();
    expect(matterDevUserDataDir(true, { T3CODE_DESKTOP_USER_DATA_DIR: "  " })).toBeUndefined();
  });
});
