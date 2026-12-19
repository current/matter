import { describe, expect, it } from "vite-plus/test";

import { shortenSubagentTitle } from "./matterSubagentShortTitle";

describe("shortenSubagentTitle", () => {
  it("keeps short titles untouched", () => {
    expect(shortenSubagentTitle("Launch post")).toBe("Launch post");
    expect(shortenSubagentTitle("Agent one")).toBe("Agent one");
    expect(shortenSubagentTitle("Audit adapters")).toBe("Audit adapters");
    expect(shortenSubagentTitle("Full test suite")).toBe("Full test suite");
    expect(shortenSubagentTitle("Fix auth")).toBe("Fix auth");
  });

  it("strips parentheticals, bracketed tags, and trailing hashes", () => {
    expect(shortenSubagentTitle("Fix all 4 Duo audit findings (340163fee0)")).toBe(
      "Duo audit findings",
    );
    expect(shortenSubagentTitle("[WIP] Duo audit - 340163fee0")).toBe("Duo audit");
    expect(shortenSubagentTitle("Subagent: Raycast shimmer (part 1)")).toBe("Raycast shimmer");
  });

  it("condenses verbose action prefixes, qualifiers, and trailing clauses", () => {
    expect(shortenSubagentTitle("Fix all 4 Duo audit findings")).toBe("Duo audit findings");
    expect(shortenSubagentTitle("Raycast-grade shimmer and live status")).toBe("Raycast shimmer");
    expect(shortenSubagentTitle("Independent live audit of Settings")).toBe("Settings audit");
    expect(shortenSubagentTitle("Independent live audit of Settings page")).toBe(
      "Settings page audit",
    );
    expect(shortenSubagentTitle("Implement Hugeicons lock across sidebar")).toBe("Hugeicons lock");
    expect(shortenSubagentTitle("Delegate test run for mobile app")).toBe("Test run");
    expect(shortenSubagentTitle("Check all TypeScript errors in packages/contracts")).toBe(
      "TypeScript errors",
    );
  });

  it("preserves mixed-case identifiers when stripping leading words", () => {
    expect(shortenSubagentTitle("Update i18n translations for Spanish and French")).toBe(
      "i18n translations",
    );
    expect(shortenSubagentTitle("Fix macOS window blur radius in desktop")).toBe(
      "macOS window blur",
    );
  });

  it("prefers descriptive left labels before colons and drops generic task labels", () => {
    expect(shortenSubagentTitle("Raycast shimmer: upgrade CSS keyframes and live status")).toBe(
      "Raycast shimmer",
    );
    expect(shortenSubagentTitle("Task 2: Fix sidebar connectors")).toBe("Sidebar connectors");
  });

  it("handles empty, parenthetical-only, and single long-word titles safely", () => {
    expect(shortenSubagentTitle("   ")).toBe("");
    expect(shortenSubagentTitle("(untitled)")).toBe("(untitled)");
    expect(shortenSubagentTitle("Supercalifragilisticexpialidocious")).toBe(
      "Supercalifragilisticexpialidocious",
    );
  });
});
