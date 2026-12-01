import { describe, expect, it } from "vite-plus/test";
import {
  constrainAngle,
  cubicAt,
  deleteNodes,
  hitTestPath,
  isSmoothNode,
  moveHandle,
  parsePathData,
  pathBounds,
  penLayerHtml,
  segmentPoints,
  serializePathData,
  splitSegment,
  toggleSmooth,
  type PenPath,
  type PenPoint,
} from "./canvasPenTool";

const roundTrip = (data: string) => serializePathData(parsePathData(data));
/** Points along every segment, to compare two paths' drawn shape. */
function samples(path: PenPath): PenPoint[] {
  return path.flatMap((subpath) =>
    subpath.nodes.flatMap((_, index) =>
      index < subpath.nodes.length - (subpath.closed ? 0 : 1)
        ? [0, 0.25, 0.5, 0.75, 1].map((t) => cubicAt(segmentPoints(subpath, index), t))
        : [],
    ),
  );
}
const expectClose = (actual: PenPoint[], expected: PenPoint[], digits = 1) => {
  expect(actual).toHaveLength(expected.length);
  actual.forEach((point, at) => {
    expect(point.x).toBeCloseTo(expected[at]!.x, digits);
    expect(point.y).toBeCloseTo(expected[at]!.y, digits);
  });
};

describe("path data parsing and serialising", () => {
  it("keeps canonical data exactly", () => {
    for (const data of [
      "M10 20 L30 40 L50 20",
      "M0 0 C10 0 20 10 20 20 L0 20 Z",
      "M0 0 L10 0 L10 10 Z M20 20 L30 20 L30 30 Z",
      "M1.25 -3.5 C2 2 3.33 4 5 6",
      "M0 0 L10 0 L10 10 C5 15 0 5 0 0 Z",
    ])
      expect(roundTrip(data)).toBe(data);
  });

  it("reads relative commands, H/V and implicit repeats", () => {
    expect(roundTrip("m10 10 h20 v20 h-20 z")).toBe("M10 10 L30 10 L30 30 L10 30 Z");
    expect(roundTrip("M0,0 10,10 20,0")).toBe("M0 0 L10 10 L20 0");
    expect(roundTrip("m5 5 10 0 0 10")).toBe("M5 5 L15 5 L15 15");
    expect(roundTrip("M0 0H10V10H0V0Z")).toBe("M0 0 L10 0 L10 10 L0 10 Z");
    expect(roundTrip("M0 0l1e1-5.5.5.5")).toBe("M0 0 L10 -5.5 L10.5 -5");
  });

  it("reflects the last control point for S and T", () => {
    expect(roundTrip("M0 0 C0 10 10 10 10 0 S20 -10 20 0")).toBe(
      "M0 0 C0 10 10 10 10 0 C10 -10 20 -10 20 0",
    );
    // T after Q reflects the quadratic control point: Q0 0 → (10,10) 20 0, then T → (30,-10).
    const reflected = parsePathData("M0 0 Q10 10 20 0 T40 0");
    const explicit = parsePathData("M0 0 Q10 10 20 0 Q30 -10 40 0");
    expect(serializePathData(reflected)).toBe(serializePathData(explicit));
    // S without a previous cubic uses the current point.
    expect(roundTrip("M0 0 S10 10 20 0")).toBe("M0 0 C0 0 10 10 20 0");
  });

  it("converts quadratics to the same curve as cubics", () => {
    const path = parsePathData("M0 0 Q50 100 100 0");
    expect(serializePathData(path)).toBe("M0 0 C33.33 66.67 66.67 66.67 100 0");
    // The quadratic's midpoint at t = 0.5 is (50, 50).
    const middle = cubicAt(segmentPoints(path[0]!, 0), 0.5);
    expect(middle.x).toBeCloseTo(50, 6);
    expect(middle.y).toBeCloseTo(50, 6);
  });

  it("converts arcs to cubics on the same circle", () => {
    // A semicircle of radius 50 around (50, 0), drawn below the axis (sweep 0 from the left).
    const path = parsePathData("M0 0 A50 50 0 0 0 100 0");
    expect(path[0]!.nodes.at(-1)!.anchor).toEqual({ x: 100, y: 0 });
    for (const point of samples(path)) expect(Math.hypot(point.x - 50, point.y)).toBeCloseTo(50, 1);
    // Flags written without separators, relative endpoint, and a full circle as two arcs.
    const circle = parsePathData("M10 50 a40 40 0 1 1 80 0a40 40 0 1 1-80 0z");
    expect(circle[0]!.closed).toBe(true);
    for (const point of samples(circle))
      expect(Math.hypot(point.x - 50, point.y - 50)).toBeCloseTo(40, 1);
    const bounds = pathBounds(circle)!;
    expect(bounds.x).toBeCloseTo(10, 1);
    expect(bounds.width).toBeCloseTo(80, 1);
    expect(bounds.height).toBeCloseTo(80, 1);
  });

  it("scales up radii too small for the endpoints and draws a line for a zero radius", () => {
    const path = parsePathData("M0 0 A1 1 0 0 1 100 0");
    for (const point of samples(path)) expect(Math.hypot(point.x - 50, point.y)).toBeCloseTo(50, 1);
    expect(roundTrip("M0 0 A0 10 0 0 1 10 10")).toBe("M0 0 L10 10");
  });

  it("keeps several subpaths, and a draw after Z starts at the closed subpath's start", () => {
    const path = parsePathData("M0 0 L10 0 L10 10 Z L0 10 M50 50 L60 60");
    expect(path).toHaveLength(3);
    expect(path[0]!.closed).toBe(true);
    expect(path[1]!.nodes.map((node) => node.anchor)).toEqual([
      { x: 0, y: 0 },
      { x: 0, y: 10 },
    ]);
    expect(serializePathData(path)).toBe("M0 0 L10 0 L10 10 Z M0 0 L0 10 M50 50 L60 60");
  });

  it("folds an explicit closing segment into the first anchor", () => {
    const path = parsePathData("M0 0 C10 0 20 10 20 20 C10 20 0 10 0 0 Z");
    expect(path[0]!.nodes).toHaveLength(2);
    expect(path[0]!.nodes[0]!.in).toEqual({ x: 0, y: 10 });
    expect(serializePathData(path)).toBe("M0 0 C10 0 20 10 20 20 C10 20 0 10 0 0 Z");
  });

  it("rounds to two decimals and stops at malformed data", () => {
    expect(roundTrip("M0.123456 1.98765 L-0.004 2")).toBe("M0.12 1.99 L0 2");
    expect(roundTrip("M0 0 L10 10 L20 x30 L40 40")).toBe("M0 0 L10 10");
    expect(roundTrip("")).toBe("");
  });

  it("round-trips real icon data to the same shape", () => {
    // Lucide's "heart": relative cubics, S, arcs and Z.
    const heart =
      "M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z";
    const once = parsePathData(heart);
    const twice = parsePathData(serializePathData(once));
    expectClose(samples(twice), samples(once));
    expect(serializePathData(twice)).toBe(serializePathData(once));
  });
});

describe("hit testing", () => {
  const path = parsePathData("M0 0 C0 50 100 50 100 0 L100 100");

  it("finds anchors first, then shown handles, then segments", () => {
    expect(hitTestPath(path, { x: 2, y: 1 }, 6)).toEqual({
      kind: "anchor",
      ref: { subpath: 0, index: 0 },
    });
    // The first anchor's out handle (0, 50) is hit only while handles show.
    expect(hitTestPath(path, { x: 1, y: 49 }, 6)).toBeNull();
    expect(hitTestPath(path, { x: 1, y: 49 }, 6, () => true)).toEqual({
      kind: "handle",
      ref: { subpath: 0, index: 0 },
      side: "out",
    });
    const segment = hitTestPath(path, { x: 50, y: 39 }, 6);
    expect(segment).toMatchObject({ kind: "segment", ref: { subpath: 0, index: 0 } });
    if (segment?.kind !== "segment") throw new Error("expected a segment");
    expect(segment.t).toBeCloseTo(0.5, 2);
    expect(segment.point.y).toBeCloseTo(37.5, 2);
    expect(hitTestPath(path, { x: 99, y: 60 }, 6)).toMatchObject({
      kind: "segment",
      ref: { subpath: 0, index: 1 },
    });
    expect(hitTestPath(path, { x: 50, y: 80 }, 6)).toBeNull();
  });

  it("reaches a closed subpath's closing segment", () => {
    const square = parsePathData("M0 0 L10 0 L10 10 L0 10 Z");
    expect(hitTestPath(square, { x: 0.5, y: 5 }, 2)).toMatchObject({
      kind: "segment",
      ref: { subpath: 0, index: 3 },
    });
  });
});

describe("editing points", () => {
  it("inserts a point on a cubic without changing its shape", () => {
    const path = parsePathData("M0 0 C0 50 100 50 100 0");
    const { path: split, inserted } = splitSegment(path, { subpath: 0, index: 0 }, 0.5);
    expect(inserted).toEqual({ subpath: 0, index: 1 });
    expect(split[0]!.nodes).toHaveLength(3);
    const middle = split[0]!.nodes[1]!;
    expect(middle.anchor.x).toBeCloseTo(50, 6);
    expect(middle.anchor.y).toBeCloseTo(37.5, 6);
    expect(isSmoothNode(middle)).toBe(true);
    // Both halves trace the original curve.
    for (const t of [0.1, 0.3, 0.45]) {
      const left = cubicAt(segmentPoints(split[0]!, 0), t / 0.5);
      const right = cubicAt(segmentPoints(split[0]!, 1), (t + 0.5 - 0.5) / 0.5);
      const original = cubicAt(segmentPoints(path[0]!, 0), t);
      const originalRight = cubicAt(segmentPoints(path[0]!, 0), t + 0.5);
      expect(left.x).toBeCloseTo(original.x, 6);
      expect(left.y).toBeCloseTo(original.y, 6);
      expect(right.x).toBeCloseTo(originalRight.x, 6);
      expect(right.y).toBeCloseTo(originalRight.y, 6);
    }
    // The original path is untouched.
    expect(path[0]!.nodes).toHaveLength(2);
  });

  it("inserts a corner on a straight segment, including a closing one", () => {
    const square = parsePathData("M0 0 L10 0 L10 10 L0 10 Z");
    const { path } = splitSegment(square, { subpath: 0, index: 3 }, 0.5);
    expect(serializePathData(path)).toBe("M0 0 L10 0 L10 10 L0 10 L0 5 Z");
  });

  it("deletes points and drops a subpath left with one", () => {
    const path = parsePathData("M0 0 L10 0 L10 10 M20 20 L30 30");
    expect(
      serializePathData(
        deleteNodes(path, [
          { subpath: 0, index: 1 },
          { subpath: 1, index: 0 },
        ]),
      ),
    ).toBe("M0 0 L10 10");
  });

  it("toggles corner and smooth, and mirrors a smooth anchor's handles", () => {
    const path = parsePathData("M0 0 L50 50 L100 0");
    const smooth = toggleSmooth(path, { subpath: 0, index: 1 });
    const node = smooth[0]!.nodes[1]!;
    expect(isSmoothNode(node)).toBe(true);
    expect(node.out!.y).toBeCloseTo(50, 6);
    const moved = moveHandle(smooth, { subpath: 0, index: 1 }, "out", { x: 50, y: 80 });
    // The in handle turns to the opposite side, keeping its length.
    expect(moved[0]!.nodes[1]!.in!.x).toBeCloseTo(50, 6);
    expect(moved[0]!.nodes[1]!.in!.y).toBeLessThan(50);
    const broken = moveHandle(
      smooth,
      { subpath: 0, index: 1 },
      "out",
      { x: 50, y: 80 },
      {
        independent: true,
      },
    );
    expect(broken[0]!.nodes[1]!.in).toEqual(node.in);
    expect(serializePathData(toggleSmooth(smooth, { subpath: 0, index: 1 }))).toBe(
      "M0 0 L50 50 L100 0",
    );
  });

  it("constrains to 45° rays", () => {
    const point = constrainAngle({ x: 0, y: 0 }, { x: 10, y: 1 });
    expect(point.x).toBeCloseTo(10, 6);
    expect(point.y).toBeCloseTo(0, 6);
    const diagonal = constrainAngle({ x: 0, y: 0 }, { x: 10, y: 9 });
    expect(diagonal.x).toBeCloseTo(diagonal.y, 6);
  });
});

describe("drawn path layers", () => {
  it("fits the SVG's viewBox and position to the path's bounds", () => {
    const html = penLayerHtml(parsePathData("M40 30 L140 30 L40 90"));
    expect(html).toBe(
      '<svg viewBox="0 0 100 60" style="position:absolute;left:40px;top:30px;width:100px;height:60px;overflow:visible">' +
        '<path d="M0 0 L100 0 L0 60" fill="none" stroke="#000000" stroke-width="1"></path></svg>',
    );
    // A curve's bounds follow the curve, not its handles: this one bulges below its end.
    const curved = penLayerHtml(parsePathData("M0 0 C0 100 100 100 100 0"))!;
    expect(curved).toContain('viewBox="0 0 100 75"');
  });

  it("grows the box out to whole pixels, leaving the path where it was drawn", () => {
    const html = penLayerHtml(parsePathData("M40.6 30.25 L140.2 30.25 L40.6 90.5"))!;
    expect(html).toContain('viewBox="0 0 101 61"');
    expect(html).toContain("left:40px;top:30px;width:101px;height:61px");
    expect(html).toContain('d="M0.6 0.25 L100.2 0.25 L0.6 60.5"');
  });

  it("gives a straight line a box at least one pixel thick, and refuses a lone point", () => {
    expect(penLayerHtml(parsePathData("M0 10 L50 10"))).toContain('viewBox="0 0 50 1"');
    expect(penLayerHtml(parsePathData("M0 10"))).toBeNull();
  });
});
