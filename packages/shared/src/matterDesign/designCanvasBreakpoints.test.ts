import { describe, expect, it } from "vite-plus/test";

import {
  DESIGN_BREAKPOINT_PRESETS,
  designBreakpointOverridesAt,
  designBreakpointStyleAttribute,
  designBreakpointsProblem,
  designBreakpointWidthOfAttribute,
  designFrameHeightAt,
  designFrameStylesAt,
  designLayerStylesAt,
  designStyleText,
  sortDesignBreakpoints,
} from "./designCanvasBreakpoints.ts";

const attributes = {
  style: "display:flex;gap:24px;padding:48px",
  "data-bp-style-768": "gap:16px;padding:32px",
  "data-bp-style-390": "flex-direction:column;padding:20px",
};

describe("design breakpoints", () => {
  it("reads override widths only from well-formed attributes", () => {
    expect(designBreakpointWidthOfAttribute(designBreakpointStyleAttribute(768))).toBe(768);
    expect(designBreakpointWidthOfAttribute("data-bp-style-0768")).toBeNull();
    expect(designBreakpointWidthOfAttribute("data-bp-style-tablet")).toBeNull();
    expect(designBreakpointWidthOfAttribute("data-hover-style")).toBeNull();
  });

  it("cascades desktop-first: narrower overrides win, wider ones still apply", () => {
    expect(designStyleText(designLayerStylesAt(attributes, 1440))).toBe(
      "display:flex;gap:24px;padding:48px",
    );
    expect(designStyleText(designLayerStylesAt(attributes, 768))).toBe(
      "display:flex;gap:16px;padding:32px",
    );
    expect(designStyleText(designLayerStylesAt(attributes, 390))).toBe(
      "display:flex;gap:16px;padding:20px;flex-direction:column",
    );
    expect(designBreakpointOverridesAt(attributes, 500).map((o) => o.width)).toEqual([768]);
  });

  it("applies the frame root's breakpoint styles and heights", () => {
    const frame = {
      width: 1440,
      height: 2000,
      style: "padding:64px",
      breakpoints: [
        { name: "Phone", width: 390, style: "padding:16px", height: 3100 },
        { name: "Tablet", width: 768, style: "padding:32px" },
      ],
    };
    expect(designStyleText(designFrameStylesAt(frame, 390))).toBe("padding:16px");
    expect(designStyleText(designFrameStylesAt(frame, 768))).toBe("padding:32px");
    expect(designFrameHeightAt(frame, 390)).toBe(3100);
    expect(designFrameHeightAt(frame, 768)).toBe(2000);
  });

  it("offers valid presets for a desktop frame, widest first", () => {
    expect(designBreakpointsProblem(1440, DESIGN_BREAKPOINT_PRESETS)).toBeNull();
    expect(sortDesignBreakpoints(DESIGN_BREAKPOINT_PRESETS)).toEqual(DESIGN_BREAKPOINT_PRESETS);
  });

  it("refuses breakpoints at or past the frame width, and duplicates", () => {
    expect(designBreakpointsProblem(1440, [{ name: "Tablet", width: 768 }])).toBeNull();
    expect(designBreakpointsProblem(768, [{ name: "Tablet", width: 768 }])).toMatch(/narrower/);
    expect(
      designBreakpointsProblem(1440, [
        { name: "A", width: 768 },
        { name: "B", width: 768 },
      ]),
    ).toMatch(/share/);
    expect(
      designBreakpointsProblem(1440, [
        { name: "Tablet", width: 768 },
        { name: "tablet", width: 600 },
      ]),
    ).toMatch(/named/);
  });
});
