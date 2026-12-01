import { describe, expect, it } from "vite-plus/test";
import { formatGradient, parseGradient, type Gradient } from "../inspector/inspectorValues";
import {
  conicPoint,
  conicProject,
  dragGradient,
  formatRadialShape,
  insertStop,
  linearPoint,
  linearProject,
  moveLinearEnd,
  parseConicCenter,
  parsePosition,
  parseRadialShape,
  snapAngle,
  snapToBox,
} from "./canvasGradientGeometry";

const square = { width: 100, height: 100 };
const wide = { width: 100, height: 50 };
const gradient = (css: string) => parseGradient(css)!;
const close = (point: { x: number; y: number }, x: number, y: number) => {
  expect(point.x).toBeCloseTo(x, 6);
  expect(point.y).toBeCloseTo(y, 6);
};

describe("linear gradient geometry", () => {
  it("places stops on the CSS gradient line", () => {
    // 180deg runs top to bottom through the centre.
    close(linearPoint(180, wide, 0), 50, 0);
    close(linearPoint(180, wide, 100), 50, 50);
    close(linearPoint(90, wide, 0), 0, 25);
    close(linearPoint(90, wide, 25), 25, 25);
    // A diagonal line reaches the far corners.
    close(linearPoint(45, square, 0), 0, 100);
    close(linearPoint(45, square, 100), 100, 0);
  });

  it("projects points back to positions, with their distance off the line", () => {
    for (const angle of [0, 33, 90, 135, 210, 300])
      for (const position of [0, 20, 50, 100]) {
        const projected = linearProject(angle, wide, linearPoint(angle, wide, position));
        expect(projected.position).toBeCloseTo(position, 6);
        expect(projected.offset).toBeCloseTo(0, 6);
      }
    const off = linearProject(90, square, { x: 30, y: 80 });
    expect(off.position).toBeCloseTo(30, 6);
    expect(off.offset).toBeCloseTo(30, 6);
  });

  it("moves the end: stops between keep their share, written as CSS", () => {
    const moved = moveLinearEnd(
      gradient("linear-gradient(90deg, #000000 0%, #888888 50%, #ffffff 100%)"),
      square,
      "end",
      { x: 50, y: 50 },
    );
    expect(formatGradient(moved)).toBe(
      "linear-gradient(90deg, #000000 0%, #888888 25%, #ffffff 50%)",
    );
    expect(parseGradient(formatGradient(moved))).toEqual(moved);
  });

  it("moves the start: the line turns to point from it to the end", () => {
    const moved = moveLinearEnd(
      gradient("linear-gradient(to bottom, red, blue)"),
      square,
      "start",
      { x: 0, y: 50 },
    );
    // From the left middle to the bottom middle: 135° (down and right).
    expect(moved.stops.map((stop) => stop.position)).toEqual([25, 75]);
    expect(moved.angle).toBe(135);
    expect(moved.direction).toBeNull();
    expect(formatGradient(moved)).toMatch(/^linear-gradient\(135deg, red [\d.]+%, blue [\d.]+%\)$/);
    // Both ends land where the points project onto the new line.
    close(linearPoint(135, square, moved.stops[0]!.position), 25, 25);
    close(linearPoint(135, square, moved.stops[1]!.position), 75, 75);
  });

  it("Shift turns the dragged end onto a 15° step, keeping its distance", () => {
    const moved = moveLinearEnd(
      gradient("linear-gradient(90deg, red 0%, blue 100%)"),
      square,
      "end",
      { x: 100, y: 60 },
      { snapAngle: true },
    );
    expect(moved.angle).toBe(90);
    expect(moved.stops[1]!.position).toBeCloseTo(Math.hypot(100, 10), 1);
  });

  it("snaps angles and points", () => {
    expect(snapAngle(97)).toBe(90);
    expect(snapAngle(353)).toBe(0);
    expect(snapAngle(-8)).toBe(345);
    expect(snapToBox({ x: 47, y: 96 }, square, 5)).toEqual({
      point: { x: 50, y: 100 },
      snapped: true,
    });
    expect(snapToBox({ x: 20, y: 30 }, square, 5).snapped).toBe(false);
  });
});

describe("radial and conic geometry", () => {
  it("reads CSS positions", () => {
    expect(parsePosition("", wide)).toEqual({ x: 50, y: 25 });
    expect(parsePosition("top left", wide)).toEqual({ x: 0, y: 0 });
    expect(parsePosition("bottom", wide)).toEqual({ x: 50, y: 50 });
    expect(parsePosition("right 20%", wide)).toEqual({ x: 100, y: 10 });
    expect(parsePosition("10px 30%", wide)).toEqual({ x: 10, y: 15 });
    expect(parsePosition("right 10px top 5px", wide)).toBeNull();
  });

  it("resolves radial sizes the way CSS does", () => {
    const fallback = parseRadialShape("", wide)!;
    expect(fallback.circle).toBe(false);
    expect(fallback.center).toEqual({ x: 50, y: 25 });
    expect(fallback.radius.x).toBeCloseTo(50 * Math.SQRT2, 6);
    expect(fallback.radius.y).toBeCloseTo(25 * Math.SQRT2, 6);
    expect(parseRadialShape("circle 20px at 25% 75%", wide)).toMatchObject({
      circle: true,
      center: { x: 25, y: 37.5 },
      radius: { x: 20, y: 20 },
    });
    expect(parseRadialShape("circle at top left", wide)!.radius.x).toBeCloseTo(
      Math.hypot(100, 50),
      6,
    );
    expect(parseRadialShape("closest-side at 20% 50%", wide)!.radius).toEqual({ x: 20, y: 25 });
    expect(parseRadialShape("ellipse 50% 20% at 10px 20px", wide)).toMatchObject({
      radius: { x: 50, y: 10 },
      center: { x: 10, y: 20 },
    });
    expect(parseRadialShape("circle 20%", wide)).toBeNull();
  });

  it("writes radial shapes back, keeping a written size while only the centre moves", () => {
    const keyword = parseRadialShape("circle closest-side", square)!;
    expect(formatRadialShape({ ...keyword, center: { x: 30, y: 40 } }, square, false)).toBe(
      "circle closest-side at 30% 40%",
    );
    const fallback = parseRadialShape("", square)!;
    expect(formatRadialShape(fallback, square, false)).toBe("at 50% 50%");
    expect(formatRadialShape({ ...keyword, radius: { x: 30, y: 30 } }, square, true)).toBe(
      "circle 30px at 50% 50%",
    );
    expect(
      formatRadialShape(
        { ...fallback, radius: { x: 25, y: 40 } },
        { width: 100, height: 80 },
        true,
      ),
    ).toBe("ellipse 25% 50% at 50% 62.5%");
  });

  it("places conic stops around the ring from the start angle", () => {
    expect(parseConicCenter("", square)).toEqual({ x: 50, y: 50 });
    expect(parseConicCenter("at 20% 80%", square)).toEqual({ x: 20, y: 80 });
    expect(parseConicCenter("circle", square)).toBeNull();
    const center = { x: 50, y: 50 };
    close(conicPoint(center, 10, 0), 50, 40);
    close(conicPoint(center, 10, 90), 60, 50);
    const projected = conicProject(center, 10, 90, conicPoint(center, 10, 180));
    expect(projected.position).toBeCloseTo(25, 6);
    expect(projected.offset).toBeCloseTo(0, 6);
  });
});

describe("dragging gradient handles", () => {
  const options = { box: square, zoom: 1, shift: false };
  const three = (): Gradient =>
    gradient("linear-gradient(90deg, #000000 0%, #808080 50%, #ffffff 100%)");

  it("slides a stop along the line, between the start and end", () => {
    const { draft, removing } = dragGradient(
      three(),
      { kind: "stop", index: 1 },
      { x: 70, y: 55 },
      options,
    );
    expect(removing).toBe(false);
    expect(draft.stops.map((stop) => stop.position)).toEqual([0, 70, 100]);
  });

  it("removes a stop dragged off its line, but never below two stops", () => {
    const off = dragGradient(three(), { kind: "stop", index: 1 }, { x: 50, y: 90 }, options);
    expect(off.removing).toBe(true);
    expect(formatGradient(off.draft)).toBe("linear-gradient(90deg, #000000 0%, #ffffff 100%)");
    // Zoomed in, the same layer distance is further on screen.
    expect(
      dragGradient(three(), { kind: "stop", index: 1 }, { x: 50, y: 60 }, { ...options, zoom: 4 })
        .removing,
    ).toBe(true);
    const two = gradient("linear-gradient(90deg, red 0%, blue 100%)");
    expect(dragGradient(two, { kind: "stop", index: 0 }, { x: 0, y: 99 }, options).removing).toBe(
      false,
    );
  });

  it("moves a radial centre (Shift snaps to the centre) and resizes its radius", () => {
    const radial = gradient("radial-gradient(circle 20px at 20% 20%, red, blue)");
    const centred = dragGradient(
      radial,
      { kind: "center" },
      { x: 53, y: 48 },
      {
        ...options,
        shift: true,
      },
    );
    expect(formatGradient(centred.draft)).toBe(
      "radial-gradient(circle 20px at 50% 50%, red 0%, blue 100%)",
    );
    const grown = dragGradient(radial, { kind: "radius" }, { x: 20, y: 60 }, options);
    expect(formatGradient(grown.draft)).toBe(
      "radial-gradient(circle 40px at 20% 20%, red 0%, blue 100%)",
    );
  });

  it("turns a conic start angle, snapping to 15° with Shift", () => {
    const conic = gradient("conic-gradient(from 10deg at 50% 50%, red, blue)");
    const point = conicPoint({ x: 50, y: 50 }, 30, 50);
    expect(dragGradient(conic, { kind: "angle" }, point, options).draft.angle).toBe(50);
    const snapped = dragGradient(conic, { kind: "angle" }, point, { ...options, shift: true });
    expect(formatGradient(snapped.draft)).toBe(
      "conic-gradient(from 45deg at 50% 50%, red 0%, blue 100%)",
    );
  });

  it("adds a stop on the line with its neighbours' colour mixed", () => {
    const { stops, index } = insertStop(three().stops, 25);
    expect(index).toBe(1);
    expect(stops.map((stop) => stop.position)).toEqual([0, 25, 50, 100]);
    expect(stops[1]!.color).toBe("#404040");
    // Colours it can't mix (a token) take the stop before.
    const tokens = insertStop(
      [
        { color: "var(--brand)", position: 0 },
        { color: "#ffffff", position: 100 },
      ],
      40,
    );
    expect(tokens.stops[1]).toEqual({ color: "var(--brand)", position: 40 });
  });
});
