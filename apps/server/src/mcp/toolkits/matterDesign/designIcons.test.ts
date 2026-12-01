import { describe, expect, it } from "vite-plus/test";

import { importDesignLayers } from "../../../matter/design/designCanvasLayers.ts";
import { DESIGN_ICONS_MAX_RESULTS, loadDesignIconSets, searchDesignIcons } from "./designIcons.ts";

const svgs = (text: string) =>
  [...text.matchAll(/<svg\b[\s\S]*?<\/svg>/g)].map((match) => match[0]);

describe("design_icons", () => {
  it("finds UI icons by name words, one set per call", async () => {
    const sets = await loadDesignIconSets();
    const outline = searchDesignIcons(sets, { queries: ["credit card", "bell"] });
    expect(outline).toContain("tabler:credit-card <svg");
    expect(outline).toContain("tabler:bell <svg");
    expect(outline).not.toContain("phosphor:");
    const filled = searchDesignIcons(sets, { queries: ["bank"], style: "filled" });
    expect(filled).toContain("phosphor:bank-fill <svg");
  });

  it("returns real brand marks only for an exact name, and says when a brand has none", async () => {
    const sets = await loadDesignIconSets();
    const text = searchDesignIcons(sets, {
      kind: "brand",
      queries: ["American Express", "Bank of America", "Harbor Credit Union"],
    });
    expect(text).toContain("brands:americanexpress <svg");
    expect(text).toContain("brands:bankofamerica <svg");
    expect(text).toContain('"Harbor Credit Union": no match.');
    expect(text).toContain("instead of initials in a tile");
  });

  it("caps the SVGs one call returns", async () => {
    const sets = await loadDesignIconSets();
    const queries = Array.from(
      { length: 12 },
      (_, index) => ["arrow", "chart", "user"][index % 3]!,
    );
    expect(svgs(searchDesignIcons(sets, { queries, limit: 6 }))).toHaveLength(
      DESIGN_ICONS_MAX_RESULTS,
    );
  });

  it("returns SVGs the canvas imports as written", async () => {
    const sets = await loadDesignIconSets();
    const text = [
      searchDesignIcons(sets, { queries: ["settings", "bank", "chart line"] }),
      searchDesignIcons(sets, { queries: ["wallet"], style: "duotone" }),
      searchDesignIcons(sets, { kind: "brand", queries: ["Visa", "Shopify", "Chase"] }),
    ].join("\n");
    const found = svgs(text);
    expect(found.length).toBeGreaterThan(8);
    for (const svg of found) expect(() => importDesignLayers(svg), svg).not.toThrow();
  });
});
