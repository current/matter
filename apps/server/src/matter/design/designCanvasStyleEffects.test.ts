import type { DesignFrame } from "@t3tools/contracts/matterDesign/designCanvas";
import { describe, expect, it } from "@effect/vitest";
import { ineffectiveDesignMotion } from "./designCanvasStyleEffects.ts";

const frame = (
  styles: Record<string, Record<string, string>>,
  keyframes: DesignFrame["keyframes"] = [
    { name: "fade", steps: [{ offsets: "0%", style: "opacity:0" }] },
  ],
): Pick<DesignFrame, "layers" | "style" | "keyframes"> => ({
  keyframes,
  layers: {
    roots: Object.keys(styles),
    nodes: Object.entries(styles).map(([id, attributes]) => ({
      id,
      type: "element" as const,
      tag: "div",
      attributes,
      children: [],
    })),
  },
});

describe("ineffectiveDesignMotion", () => {
  it("reports animations and transitions that can never play", () => {
    const lines = ineffectiveDesignMotion(
      frame({
        ok: { style: "animation:fade .3s ease-out both" },
        missing: { style: "animation:rise .3s" },
        still: { style: "animation-name:fade" },
        idle: { style: "transition:opacity .2s" },
        hovered: { style: "transition:opacity .2s", "data-hover-style": "opacity:.8" },
        off: { style: "transition:none" },
      }),
      ["ok", "missing", "still", "idle", "hovered", "off"],
    );
    expect(lines).toEqual([
      expect.stringMatching(/^layer missing .*keyframes "rise", which this frame does not have/),
      expect.stringMatching(/^layer still .*"fade" has no duration/),
      expect.stringMatching(/^layer idle .*transition has nothing to move to/),
    ]);
  });

  it("with keyframes, checks every layer and names keyframes no layer runs", () => {
    const lines = ineffectiveDesignMotion(
      frame({ a: { style: "color:red" } }, [
        { name: "fade", steps: [{ offsets: "0%", style: "opacity:0" }] },
      ]),
      [],
      { keyframes: true },
    );
    expect(lines).toEqual([expect.stringMatching(/^keyframes fade: no layer runs them/)]);
  });
});
