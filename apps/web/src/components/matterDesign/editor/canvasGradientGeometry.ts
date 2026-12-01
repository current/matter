// Where a gradient's handles sit in a layer's box (its padding box, in layer pixels) and what a
// drag writes back. A CSS linear gradient's line always runs through the box's centre, so its
// free start and end are its first and last stops: dragging one turns the line toward it and
// keeps the stops between them in proportion.

import {
  formatNumber,
  parseCssColor,
  toCssColor,
  type Gradient,
  type GradientStop,
} from "../inspector/inspectorValues";
import type { Point } from "./canvasMeasure";

export type GradientBox = { width: number; height: number };

/** Shift snaps angles to this step (degrees). */
const GRADIENT_ANGLE_STEP = 15;

const round = (value: number) => Number(formatNumber(value, 2));
const normalizeDegrees = (value: number) => ((value % 360) + 360) % 360;
const radians = (degrees: number) => (degrees * Math.PI) / 180;
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
/** CSS angles: 0° points up, turning clockwise. */
const directionOf = (degrees: number): Point => ({
  x: Math.sin(radians(degrees)),
  y: -Math.cos(radians(degrees)),
});
const angleOf = (from: Point, to: Point) =>
  normalizeDegrees((Math.atan2(to.x - from.x, -(to.y - from.y)) * 180) / Math.PI);

export const snapAngle = (degrees: number, step = GRADIENT_ANGLE_STEP) =>
  normalizeDegrees(Math.round(degrees / step) * step);

/**
 * Snaps each axis of `point` to the box's nearer edge or its centre when within `threshold`
 * (layer pixels); `snapped` says whether either axis moved.
 */
export function snapToBox(point: Point, box: GradientBox, threshold: number) {
  const axis = (value: number, size: number) => {
    const target = [0, size / 2, size].reduce((best, line) =>
      Math.abs(line - value) < Math.abs(best - value) ? line : best,
    );
    return Math.abs(target - value) <= threshold ? target : value;
  };
  const snapped = { x: axis(point.x, box.width), y: axis(point.y, box.height) };
  return { point: snapped, snapped: snapped.x !== point.x || snapped.y !== point.y };
}

/** The CSS gradient line: through the centre at `angle`, long enough to reach the far corners. */
function linearLine(angle: number, box: GradientBox) {
  const direction = directionOf(angle);
  const length =
    Math.abs(box.width * Math.sin(radians(angle))) +
    Math.abs(box.height * Math.cos(radians(angle)));
  const center = { x: box.width / 2, y: box.height / 2 };
  return { center, direction, length };
}

/** Where a stop at `position` (%) sits on a linear gradient's line. */
export function linearPoint(angle: number, box: GradientBox, position: number): Point {
  const { center, direction, length } = linearLine(angle, box);
  const along = (position / 100 - 0.5) * length;
  return { x: center.x + direction.x * along, y: center.y + direction.y * along };
}

/** The position (%) of `point` projected onto the line, and how far it lies off it. */
export function linearProject(angle: number, box: GradientBox, point: Point) {
  const { center, direction, length } = linearLine(angle, box);
  const dx = point.x - center.x;
  const dy = point.y - center.y;
  const along = dx * direction.x + dy * direction.y;
  return {
    position: length > 0 ? (along / length + 0.5) * 100 : 50,
    offset: Math.abs(dx * direction.y - dy * direction.x),
  };
}

const sortedStops = (stops: readonly GradientStop[]) =>
  stops.toSorted((a, b) => a.position - b.position);

/**
 * Moves a linear gradient's first (`start`) or last (`end`) stop to `point`: the angle points
 * from the start to the end, both land on the new line where the points project, and every stop
 * between keeps its share of the span.
 */
export function moveLinearEnd(
  gradient: Gradient,
  box: GradientBox,
  end: "start" | "end",
  point: Point,
  options: { snapAngle?: boolean } = {},
): Gradient {
  const stops = sortedStops(gradient.stops);
  const first = stops[0]!.position;
  const last = stops.at(-1)!.position;
  const fixed = linearPoint(gradient.angle, box, end === "start" ? last : first);
  if (distance(fixed, point) < 0.5) return gradient;
  let angle = end === "start" ? angleOf(point, fixed) : angleOf(fixed, point);
  let moved = point;
  if (options.snapAngle) {
    angle = snapAngle(angle);
    // The dragged point turns about the fixed one onto the snapped angle, keeping its distance.
    const reach = distance(fixed, point);
    const direction = directionOf(angle);
    const sign = end === "start" ? -1 : 1;
    moved = { x: fixed.x + sign * direction.x * reach, y: fixed.y + sign * direction.y * reach };
  }
  const startPoint = end === "start" ? moved : fixed;
  const endPoint = end === "start" ? fixed : moved;
  const from = linearProject(angle, box, startPoint).position;
  const to = linearProject(angle, box, endPoint).position;
  const span = last - first;
  return {
    ...gradient,
    angle: round(angle),
    direction: null,
    stops: stops.map((stop) => ({
      color: stop.color,
      position: round(from + (to - from) * (span > 0 ? (stop.position - first) / span : 0)),
    })),
  };
}

type Length = { value: number; unit: "px" | "%" };

const parseLength = (token: string): Length | null => {
  const match = /^(-?(?:\d+\.?\d*|\.\d+))(px|%)?$/i.exec(token);
  if (!match) return null;
  const value = Number(match[1]);
  if (!match[2] && value !== 0) return null;
  return { value, unit: match[2]?.toLowerCase() === "%" ? "%" : "px" };
};
const resolveLength = (length: Length, size: number) =>
  length.unit === "%" ? (length.value / 100) * size : length.value;

const KEYWORD_X: Record<string, number> = { left: 0, center: 50, right: 100 };
const KEYWORD_Y: Record<string, number> = { top: 0, center: 50, bottom: 100 };

/** A CSS `<position>` of one or two values (keywords, % or px); null for the 3–4 value forms. */
export function parsePosition(text: string, box: GradientBox): Point | null {
  const tokens = text.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return { x: box.width / 2, y: box.height / 2 };
  if (tokens.length > 2) return null;
  let [a, b = "center"] = tokens as [string, string?];
  // Keywords may come vertical first ("top left"); lengths are always x then y.
  if (a in KEYWORD_Y && a !== "center" && (b in KEYWORD_X || b === "center")) [a, b] = [b, a];
  if (tokens.length === 1 && a in KEYWORD_Y && a !== "center") [a, b] = ["center", a];
  const axis = (token: string, keywords: Record<string, number>, size: number) => {
    if (token in keywords) return (keywords[token]! / 100) * size;
    const length = parseLength(token);
    return length ? resolveLength(length, size) : null;
  };
  const x = axis(a, KEYWORD_X, box.width);
  const y = axis(b, KEYWORD_Y, box.height);
  return x === null || y === null ? null : { x, y };
}

const percentOf = (value: number, size: number) =>
  `${formatNumber(size > 0 ? (value / size) * 100 : 50)}%`;
const formatPosition = (point: Point, box: GradientBox) =>
  `${percentOf(point.x, box.width)} ${percentOf(point.y, box.height)}`;

export type RadialShape = {
  circle: boolean;
  center: Point;
  /** Radii in layer pixels; equal for a circle. */
  radius: { x: number; y: number };
  /** The size as written (an extent keyword or lengths), kept when only the centre moves. */
  size: string;
};

const EXTENTS = new Set(["closest-side", "farthest-side", "closest-corner", "farthest-corner"]);

function extentRadius(
  extent: string,
  circle: boolean,
  center: Point,
  box: GradientBox,
): { x: number; y: number } {
  const sidesX = [Math.abs(center.x), Math.abs(box.width - center.x)];
  const sidesY = [Math.abs(center.y), Math.abs(box.height - center.y)];
  const farthest = extent.startsWith("farthest");
  const pick = (values: number[]) => (farthest ? Math.max(...values) : Math.min(...values));
  if (circle) {
    if (extent.endsWith("side")) {
      const radius = pick([...sidesX, ...sidesY]);
      return { x: radius, y: radius };
    }
    const corners = sidesX.flatMap((x) => sidesY.map((y) => Math.hypot(x, y)));
    const radius = pick(corners);
    return { x: radius, y: radius };
  }
  const side = { x: pick(sidesX), y: pick(sidesY) };
  // A corner extent keeps the side ellipse's proportions and passes through the corner.
  return extent.endsWith("side") ? side : { x: side.x * Math.SQRT2, y: side.y * Math.SQRT2 };
}

/** A radial gradient's shape, size and centre in layer pixels; null for forms it can't place. */
export function parseRadialShape(shape: string, box: GradientBox): RadialShape | null {
  const [before, ...after] = shape
    .trim()
    .toLowerCase()
    .split(/\bat\b/);
  if (after.length > 1) return null;
  const center = parsePosition(after[0] ?? "", box);
  if (!center) return null;
  const tokens = (before ?? "").split(/\s+/).filter(Boolean);
  let ending: "circle" | "ellipse" | null = null;
  const sizeTokens: string[] = [];
  for (const token of tokens) {
    if (token === "circle" || token === "ellipse") {
      if (ending) return null;
      ending = token;
    } else sizeTokens.push(token);
  }
  const size = sizeTokens.join(" ");
  if (sizeTokens.length === 0 || (sizeTokens.length === 1 && EXTENTS.has(sizeTokens[0]!))) {
    const circle = ending === "circle";
    return {
      circle,
      center,
      radius: extentRadius(sizeTokens[0] ?? "farthest-corner", circle, center, box),
      size,
    };
  }
  const lengths = sizeTokens.map(parseLength);
  if (lengths.some((length) => length === null)) return null;
  if (lengths.length === 1 && ending !== "ellipse" && lengths[0]!.unit === "px")
    return { circle: true, center, radius: { x: lengths[0]!.value, y: lengths[0]!.value }, size };
  if (lengths.length === 2 && ending !== "circle")
    return {
      circle: false,
      center,
      radius: {
        x: resolveLength(lengths[0]!, box.width),
        y: resolveLength(lengths[1]!, box.height),
      },
      size,
    };
  return null;
}

/** Writes a radial shape back: the size as written unless `radius` changed it. */
export function formatRadialShape(shape: RadialShape, box: GradientBox, sizeChanged: boolean) {
  const size = !sizeChanged
    ? [shape.circle ? "circle" : "", shape.size].filter(Boolean).join(" ")
    : shape.circle
      ? `circle ${formatNumber(shape.radius.x)}px`
      : `ellipse ${percentOf(shape.radius.x, box.width)} ${percentOf(shape.radius.y, box.height)}`;
  return `${size ? `${size} ` : ""}at ${formatPosition(shape.center, box)}`;
}

/** The radial handles: the centre, and the radius at 100% along the ray to the right. */
export const radialRadiusPoint = (shape: RadialShape): Point => ({
  x: shape.center.x + shape.radius.x,
  y: shape.center.y,
});
export const radialPoint = (shape: RadialShape, position: number): Point => ({
  x: shape.center.x + (shape.radius.x * position) / 100,
  y: shape.center.y,
});
export function radialProject(shape: RadialShape, point: Point) {
  return {
    position: shape.radius.x > 0 ? ((point.x - shape.center.x) / shape.radius.x) * 100 : 0,
    offset: Math.abs(point.y - shape.center.y),
  };
}

/** Moves the radius handle to `point`: a circle takes the distance, an ellipse scales evenly. */
function moveRadialRadius(shape: RadialShape, point: Point): RadialShape {
  const reach = Math.max(1, distance(shape.center, point));
  if (shape.circle) return { ...shape, radius: { x: reach, y: reach } };
  const scale = shape.radius.x > 0 ? reach / shape.radius.x : 1;
  return {
    ...shape,
    radius: { x: reach, y: Math.max(1, shape.radius.y * scale) },
  };
}

/** The conic centre from its shape (`at <position>`); null for forms it can't place. */
export function parseConicCenter(shape: string, box: GradientBox): Point | null {
  const text = shape.trim().toLowerCase();
  if (!text) return { x: box.width / 2, y: box.height / 2 };
  const match = /^at\s+(.+)$/.exec(text);
  return match ? parsePosition(match[1]!, box) : null;
}

/** The ring the conic stops sit on, in layer pixels. */
export const conicRadius = (box: GradientBox) => Math.min(box.width, box.height) * 0.35;

export const conicPoint = (center: Point, radius: number, degrees: number): Point => {
  const direction = directionOf(degrees);
  return { x: center.x + direction.x * radius, y: center.y + direction.y * radius };
};

/** The position (%) of `point` around the ring from the start angle, and how far off the ring. */
export function conicProject(center: Point, radius: number, startAngle: number, point: Point) {
  return {
    position: (normalizeDegrees(angleOf(center, point) - startAngle) / 360) * 100,
    offset: Math.abs(distance(center, point) - radius),
  };
}

const conicAngle = (center: Point, point: Point) => angleOf(center, point);

/** `stops` with stop `index` moved to `position` (clamped to `min`–`max`), sorted. */
function moveStop(
  stops: readonly GradientStop[],
  index: number,
  position: number,
  min = 0,
  max = 100,
): GradientStop[] {
  return sortedStops(
    stops.map((stop, at) =>
      at === index ? { ...stop, position: round(Math.min(max, Math.max(min, position))) } : stop,
    ),
  );
}

const mixChannel = (a: number, b: number, t: number) => a + (b - a) * t;

/**
 * A stop added at `position`: its colour mixes its neighbours' (sRGB, when both are plain
 * colours), or takes the nearest one's. Returns the stops and the new stop's index.
 */
export function insertStop(stops: readonly GradientStop[], position: number) {
  const ordered = sortedStops(stops);
  const at = round(position);
  const after = ordered.findIndex((stop) => stop.position > at);
  const before = after === -1 ? ordered.at(-1)! : ordered[Math.max(0, after - 1)]!;
  const next = after === -1 ? before : ordered[after]!;
  const from = parseCssColor(before.color);
  const to = parseCssColor(next.color);
  const t =
    next.position > before.position
      ? (at - before.position) / (next.position - before.position)
      : 0;
  const color =
    from && to && before !== next
      ? toCssColor({
          r: Math.round(mixChannel(from.r, to.r, t)),
          g: Math.round(mixChannel(from.g, to.g, t)),
          b: Math.round(mixChannel(from.b, to.b, t)),
          a: mixChannel(from.a, to.a, t),
        })
      : after === 0
        ? next.color
        : before.color;
  const index = after === -1 ? ordered.length : after;
  return {
    stops: [...ordered.slice(0, index), { color, position: at }, ...ordered.slice(index)],
    index,
  };
}

/** Screen pixels a stop is dragged off its line before it is removed. */
const REMOVE_DISTANCE = 24;
/** Screen pixels within which Shift snaps a point to an edge or the centre. */
const SNAP_DISTANCE = 8;

export type GradientDragTarget =
  | { kind: "end"; end: "start" | "end" }
  | { kind: "center" }
  | { kind: "radius" }
  | { kind: "angle" }
  /** An index into the dragged gradient's stops, sorted by position. */
  | { kind: "stop"; index: number };

/**
 * The gradient a drag of `target` to `point` writes, from `base` (stops sorted). `removing`: a
 * stop dragged further than 24 screen pixels off its line is left out (never below two stops).
 */
export function dragGradient(
  base: Gradient,
  target: GradientDragTarget,
  point: Point,
  { box, zoom, shift }: { box: GradientBox; zoom: number; shift: boolean },
): { draft: Gradient; removing: boolean } {
  const snap = shift ? snapToBox(point, box, SNAP_DISTANCE / zoom) : null;
  const snapped = snap?.point ?? point;
  const kept = { draft: base, removing: false };
  switch (target.kind) {
    case "end":
      return {
        draft: moveLinearEnd(base, box, target.end, snapped, {
          snapAngle: shift && !snap?.snapped,
        }),
        removing: false,
      };
    case "center": {
      if (base.type === "conic")
        return { draft: { ...base, shape: `at ${formatPosition(snapped, box)}` }, removing: false };
      const shape = parseRadialShape(base.shape, box);
      if (!shape) return kept;
      return {
        draft: { ...base, shape: formatRadialShape({ ...shape, center: snapped }, box, false) },
        removing: false,
      };
    }
    case "radius": {
      const shape = parseRadialShape(base.shape, box);
      if (!shape) return kept;
      return {
        draft: { ...base, shape: formatRadialShape(moveRadialRadius(shape, snapped), box, true) },
        removing: false,
      };
    }
    case "angle": {
      const center = parseConicCenter(base.shape, box);
      if (!center) return kept;
      const angle = conicAngle(center, point);
      return {
        draft: { ...base, angle: round(shift ? snapAngle(angle) : angle) },
        removing: false,
      };
    }
    case "stop": {
      const stops = base.stops;
      let projected: { position: number; offset: number } | null = null;
      let min = 0;
      let max = 100;
      if (base.type === "linear") {
        projected = linearProject(base.angle, box, point);
        // A linear gradient's first and last stops are its start and end handles.
        min = stops[0]!.position;
        max = stops.at(-1)!.position;
      } else if (base.type === "radial") {
        const shape = parseRadialShape(base.shape, box);
        if (shape) projected = radialProject(shape, point);
      } else {
        const center = parseConicCenter(base.shape, box);
        if (center) projected = conicProject(center, conicRadius(box), base.angle, point);
      }
      if (!projected) return kept;
      if (stops.length > 2 && projected.offset > REMOVE_DISTANCE / zoom)
        return {
          draft: { ...base, stops: stops.filter((_, at) => at !== target.index) },
          removing: true,
        };
      return {
        draft: { ...base, stops: moveStop(stops, target.index, projected.position, min, max) },
        removing: false,
      };
    }
  }
}
