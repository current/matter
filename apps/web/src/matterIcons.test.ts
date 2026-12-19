import { icons } from "@iconify-json/hugeicons";
// oxlint-disable-next-line no-restricted-imports -- Check every mapped export, including pull request glyphs.
import * as Lucide from "lucide-react";
import { expect, it } from "vite-plus/test";

import { HUGEICONS } from "../../../matter/icons/hugeicons";

it("maps real Lucide exports to drawable icons on the Hugeicons grid", () => {
  for (const [name, glyph] of Object.entries(HUGEICONS)) {
    expect(name in Lucide, name).toBe(true);
    if (typeof glyph !== "string") {
      expect(glyph.body, name).toBeTruthy();
      continue;
    }
    const icon = icons.icons[glyph];
    expect(icon?.body, name).toBeTruthy();
    expect(icon?.width ?? icons.width, name).toBe(24);
    expect(icon?.height ?? icons.height, name).toBe(24);
  }
});
