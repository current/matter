import type { DesignFrame } from "@t3tools/contracts/matterDesign/designCanvas";
import { parseDesignLinkTransition } from "@t3tools/shared/matterDesign/designCanvasPrototype";
import { describe, expect, it } from "vite-plus/test";
import {
  presentFitScale,
  presentStartFrameId,
  presentTransitionPlan,
  prototypeArrow,
} from "./canvasPrototype";

const frame = (id: string, overrides: Partial<DesignFrame> = {}): DesignFrame => ({
  id,
  title: id,
  x: 0,
  y: 0,
  width: 400,
  height: 300,
  revision: 1,
  layers: { roots: [], nodes: [] },
  ...overrides,
});

describe("present mode", () => {
  it("opens on the selection's frame, else the flow start, else the first shown frame", () => {
    const frames = [frame("a", { hidden: true }), frame("b"), frame("c", { flowStart: true })];
    expect(presentStartFrameId(frames, [{ kind: "layer", frameId: "b", layerId: "x" }])).toBe("b");
    expect(presentStartFrameId(frames, [])).toBe("c");
    expect(presentStartFrameId(frames.slice(0, 2), [])).toBe("b");
    expect(presentStartFrameId([], [])).toBeNull();
  });

  it("shows frames at their real size, scaled down only to fit", () => {
    expect(presentFitScale({ width: 400, height: 300 }, { width: 1200, height: 900 }, 32)).toBe(1);
    expect(presentFitScale({ width: 1000, height: 200 }, { width: 564, height: 900 }, 32)).toBe(
      0.5,
    );
  });

  it("plans each transition, reverses it going back, and skips motion when reduced", () => {
    const plan = (value: string, back = false, reducedMotion = false) =>
      presentTransitionPlan(parseDesignLinkTransition(value), { back, reducedMotion });
    expect(plan("instant")).toBeNull();
    expect(plan("slide left 300ms", false, true)).toBeNull();
    expect(plan("dissolve 200ms")).toEqual({
      durationMs: 200,
      arriving: [{ opacity: 0 }, { opacity: 1 }],
      leaving: null,
      leavingOnTop: false,
    });
    expect(plan("slide up 300ms")?.arriving).toEqual([
      { transform: "translateY(100%)" },
      { transform: "none" },
    ]);
    expect(plan("push left 300ms")).toMatchObject({
      arriving: [{ transform: "translateX(100%)" }, { transform: "none" }],
      leaving: [{ transform: "none" }, { transform: "translateX(-100%)" }],
    });
    // Back from a push: the frame being left slides out right, the one before comes back in.
    expect(plan("push left 300ms", true)).toEqual({
      durationMs: 300,
      arriving: [{ transform: "translateX(-100%)" }, { transform: "none" }],
      leaving: [{ transform: "none" }, { transform: "translateX(100%)" }],
      leavingOnTop: true,
    });
  });
});

describe("link arrows", () => {
  const layer = { x: 100, y: 100, width: 50, height: 20 };
  it("leaves the side facing the target and ends on its facing edge", () => {
    expect(prototypeArrow(layer, { x: 500, y: 0, width: 400, height: 300 })).toMatchObject({
      start: { x: 150, y: 110 },
      end: { x: 500, y: 110 },
      angle: 0,
    });
    expect(prototypeArrow(layer, { x: -500, y: 300, width: 400, height: 300 })).toMatchObject({
      start: { x: 100, y: 110 },
      end: { x: -100, y: 312 },
      angle: 180,
    });
    expect(prototypeArrow(layer, { x: 0, y: 400, width: 400, height: 300 })).toMatchObject({
      start: { x: 125, y: 120 },
      end: { x: 125, y: 400 },
      angle: 90,
    });
  });

  it("leaves from the edge of the layer's own frame, level with the layer", () => {
    const own = { x: 0, y: 0, width: 400, height: 300 };
    expect(prototypeArrow(layer, { x: 500, y: 0, width: 400, height: 300 }, own)).toMatchObject({
      start: { x: 400, y: 110 },
      end: { x: 500, y: 110 },
      angle: 0,
    });
    expect(prototypeArrow(layer, { x: -500, y: 0, width: 400, height: 300 }, own)).toMatchObject({
      start: { x: 0, y: 110 },
      end: { x: -100, y: 110 },
      angle: 180,
    });
    expect(prototypeArrow(layer, { x: 0, y: 400, width: 400, height: 300 }, own)).toMatchObject({
      start: { x: 125, y: 300 },
      end: { x: 125, y: 400 },
      angle: 90,
    });
  });

  it("loops out to the right edge of a target it overlaps", () => {
    const own = { x: 0, y: 0, width: 400, height: 300 };
    expect(prototypeArrow(layer, own, own)).toMatchObject({
      start: { x: 150, y: 110 },
      end: { x: 400, y: 110 },
      angle: 180,
    });
  });
});
