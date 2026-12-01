import { describe, expect, it } from "vite-plus/test";

import { isAppModalPage } from "../sidebar/mainAppLocation";
import { isMatterDesignPage } from "./matterDesignRoutes";

describe("Matter Design routes", () => {
  it("open the library and the full editor as pages in the card", () => {
    for (const path of ["/design", "/design/work-1"]) {
      expect(isMatterDesignPage(path)).toBe(true);
      expect(isAppModalPage(path)).toBe(true);
    }
    expect(isMatterDesignPage("/designs")).toBe(false);
    expect(isMatterDesignPage("/settings/addons")).toBe(false);
  });
});
