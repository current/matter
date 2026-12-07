import { describe, expect, it } from "vite-plus/test";

import { roleLine } from "./botText";

describe("roleLine", () => {
  it("takes the first non-empty line without a heading mark", () => {
    expect(roleLine("\n# Researcher\nFinds things.")).toBe("Researcher");
  });
  it("is null for a blank prompt", () => {
    expect(roleLine("  \n ")).toBeNull();
  });
});
