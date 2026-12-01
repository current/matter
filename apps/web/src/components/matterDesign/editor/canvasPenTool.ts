// The pen tool's geometry: SVG path data parsed into editable anchors with Bézier handles (every
// command, arcs and quadratics converted to cubics), serialised back at two decimals, plus hit
// testing, splitting, deleting and smoothing points. Pure: callers map coordinates themselves.

export type PenPoint = { x: number; y: number };
/** One anchor. A null handle sits on its anchor (a corner, or a straight segment on that side). */
export type PenNode = { anchor: PenPoint; in: PenPoint | null; out: PenPoint | null };
export type PenSubpath = { nodes: PenNode[]; closed: boolean };
export type PenPath = PenSubpath[];
export type PenNodeRef = { subpath: number; index: number };
export type PenHandleSide = "in" | "out";
export type PenBounds = { x: number; y: number; width: number; height: number };
export type PenHit =
  | { kind: "anchor"; ref: PenNodeRef }
  | { kind: "handle"; ref: PenNodeRef; side: PenHandleSide }
  /** `ref` is the segment's first node; the segment runs to the next one (or back to the first). */
  | { kind: "segment"; ref: PenNodeRef; t: number; point: PenPoint };

const EPSILON = 1e-6;
const DECIMALS = 2;

const same = (a: PenPoint, b: PenPoint) =>
  Math.abs(a.x - b.x) < EPSILON && Math.abs(a.y - b.y) < EPSILON;
const lerp = (a: PenPoint, b: PenPoint, t: number): PenPoint => ({
  x: a.x + (b.x - a.x) * t,
  y: a.y + (b.y - a.y) * t,
});
const distance = (a: PenPoint, b: PenPoint) => Math.hypot(a.x - b.x, a.y - b.y);
/** A handle on its anchor is no handle. */
const handle = (point: PenPoint, anchor: PenPoint) => (same(point, anchor) ? null : point);

export const penNodeKey = (ref: PenNodeRef) => `${ref.subpath}:${ref.index}`;

const NUMBER = /[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/y;
const COMMAND = /[MmZzLlHhVvCcSsQqTtAa]/;

function scanner(data: string) {
  let at = 0;
  const skip = () => {
    while (at < data.length && /[\s,]/.test(data[at]!)) at++;
  };
  return {
    command: () => {
      skip();
      return at < data.length && COMMAND.test(data[at]!) ? data[at++]! : null;
    },
    hasNumber: () => {
      skip();
      return at < data.length && /[0-9.+-]/.test(data[at]!);
    },
    number: () => {
      skip();
      NUMBER.lastIndex = at;
      const match = NUMBER.exec(data);
      if (!match) throw new Error("Expected a number.");
      at = NUMBER.lastIndex;
      return Number(match[0]);
    },
    /** Arc flags may be written without separators ("a5 5 0 016 6"). */
    flag: () => {
      skip();
      const value = data[at];
      if (value !== "0" && value !== "1") throw new Error("Expected an arc flag.");
      at++;
      return value === "1";
    },
  };
}

/** An elliptical arc as cubic segments (control, control, end), per SVG's arc implementation notes. */
function arcToCubics(
  from: PenPoint,
  radiusX: number,
  radiusY: number,
  rotation: number,
  large: boolean,
  sweep: boolean,
  to: PenPoint,
): [PenPoint, PenPoint, PenPoint][] | null {
  let rx = Math.abs(radiusX);
  let ry = Math.abs(radiusY);
  if (rx < EPSILON || ry < EPSILON) return null;
  const phi = (rotation * Math.PI) / 180;
  const cos = Math.cos(phi);
  const sin = Math.sin(phi);
  const hx = (from.x - to.x) / 2;
  const hy = (from.y - to.y) / 2;
  const x1 = cos * hx + sin * hy;
  const y1 = -sin * hx + cos * hy;
  const lambda = (x1 * x1) / (rx * rx) + (y1 * y1) / (ry * ry);
  if (lambda > 1) {
    rx *= Math.sqrt(lambda);
    ry *= Math.sqrt(lambda);
  }
  const numerator = rx * rx * ry * ry - rx * rx * y1 * y1 - ry * ry * x1 * x1;
  const denominator = rx * rx * y1 * y1 + ry * ry * x1 * x1;
  const coefficient = (large === sweep ? -1 : 1) * Math.sqrt(Math.max(0, numerator / denominator));
  const cxp = (coefficient * rx * y1) / ry;
  const cyp = (-coefficient * ry * x1) / rx;
  const cx = cos * cxp - sin * cyp + (from.x + to.x) / 2;
  const cy = sin * cxp + cos * cyp + (from.y + to.y) / 2;
  const angle = (ux: number, uy: number, vx: number, vy: number) =>
    Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
  const start = angle(1, 0, (x1 - cxp) / rx, (y1 - cyp) / ry);
  let sweepAngle = angle((x1 - cxp) / rx, (y1 - cyp) / ry, (-x1 - cxp) / rx, (-y1 - cyp) / ry);
  if (!sweep && sweepAngle > 0) sweepAngle -= 2 * Math.PI;
  if (sweep && sweepAngle < 0) sweepAngle += 2 * Math.PI;
  const count = Math.max(1, Math.ceil(Math.abs(sweepAngle) / (Math.PI / 2) - EPSILON));
  const step = sweepAngle / count;
  const k = (4 / 3) * Math.tan(step / 4);
  const map = (ux: number, uy: number): PenPoint => ({
    x: cx + rx * ux * cos - ry * uy * sin,
    y: cy + rx * ux * sin + ry * uy * cos,
  });
  const segments: [PenPoint, PenPoint, PenPoint][] = [];
  for (let index = 0; index < count; index++) {
    const a = start + index * step;
    const b = a + step;
    segments.push([
      map(Math.cos(a) - k * Math.sin(a), Math.sin(a) + k * Math.cos(a)),
      map(Math.cos(b) + k * Math.sin(b), Math.sin(b) - k * Math.cos(b)),
      index === count - 1 ? to : map(Math.cos(b), Math.sin(b)),
    ]);
  }
  return segments;
}

/**
 * SVG path data as anchors and handles: absolute and relative commands, implicit repeats,
 * H/V/S/T, quadratics and arcs as cubics, and several subpaths. Parsing stops at the first error
 * and keeps what came before it, as browsers render a path up to its first error.
 */
export function parsePathData(data: string): PenPath {
  const read = scanner(data);
  const path: PenPath = [];
  let subpath: PenSubpath | null = null;
  let command: string | null = null;
  let current: PenPoint = { x: 0, y: 0 };
  let start: PenPoint = { x: 0, y: 0 };
  // The previous segment's last control point, for S (after C/S) and T (after Q/T).
  let cubicControl: PenPoint | null = null;
  let quadControl: PenPoint | null = null;
  const open = () => {
    if (subpath) return subpath;
    subpath = { nodes: [{ anchor: current, in: null, out: null }], closed: false };
    path.push(subpath);
    return subpath;
  };
  const lineTo = (to: PenPoint) => {
    open().nodes.push({ anchor: to, in: null, out: null });
    current = to;
  };
  const cubicTo = (c1: PenPoint, c2: PenPoint, to: PenPoint) => {
    const nodes = open().nodes;
    const last = nodes.at(-1)!;
    last.out = handle(c1, last.anchor);
    nodes.push({ anchor: to, in: handle(c2, to), out: null });
    current = to;
  };
  try {
    for (;;) {
      const explicit = read.command();
      if (explicit) command = explicit;
      else if (command === null || /[Zz]/.test(command) || !read.hasNumber()) break;
      const name: string = command;
      const relative = name === name.toLowerCase();
      const point = (): PenPoint => {
        const x = read.number();
        const y = read.number();
        return relative ? { x: current.x + x, y: current.y + y } : { x, y };
      };
      let nextCubic: PenPoint | null = null;
      let nextQuad: PenPoint | null = null;
      switch (name.toUpperCase()) {
        case "M": {
          current = point();
          start = current;
          subpath = null;
          open();
          // Pairs after a moveto are linetos.
          command = relative ? "l" : "L";
          break;
        }
        case "Z": {
          const closing = subpath as PenSubpath | null;
          if (closing) {
            const nodes = closing.nodes;
            const first = nodes[0]!;
            const last = nodes.at(-1)!;
            // An explicit segment back to the start: its end is the first anchor.
            if (nodes.length > 1 && same(first.anchor, last.anchor)) {
              first.in = last.in;
              nodes.pop();
            }
            closing.closed = true;
          }
          subpath = null;
          current = start;
          break;
        }
        case "L":
          lineTo(point());
          break;
        case "H": {
          const x = read.number();
          lineTo({ x: relative ? current.x + x : x, y: current.y });
          break;
        }
        case "V": {
          const y = read.number();
          lineTo({ x: current.x, y: relative ? current.y + y : y });
          break;
        }
        case "C": {
          const c1 = point();
          const c2 = point();
          const to = point();
          cubicTo(c1, c2, to);
          nextCubic = c2;
          break;
        }
        case "S": {
          const c1 = cubicControl ? lerp(cubicControl, current, 2) : current;
          const c2 = point();
          const to = point();
          cubicTo(c1, c2, to);
          nextCubic = c2;
          break;
        }
        case "Q":
        case "T": {
          const from = current;
          const control: PenPoint =
            name.toUpperCase() === "Q"
              ? point()
              : quadControl
                ? lerp(quadControl, current, 2)
                : current;
          const to = point();
          cubicTo(lerp(from, control, 2 / 3), lerp(to, control, 2 / 3), to);
          nextQuad = control;
          break;
        }
        case "A": {
          const rx = read.number();
          const ry = read.number();
          const rotation = read.number();
          const large = read.flag();
          const sweep = read.flag();
          const to = point();
          const from = current;
          if (same(from, to)) break;
          const segments = arcToCubics(from, rx, ry, rotation, large, sweep, to);
          if (!segments) lineTo(to);
          else for (const [c1, c2, end] of segments) cubicTo(c1, c2, end);
          break;
        }
      }
      cubicControl = nextCubic;
      quadControl = nextQuad;
    }
  } catch {
    // Malformed data: keep the path up to the error.
  }
  return path;
}

const round = (value: number) => {
  const rounded = Number(value.toFixed(DECIMALS));
  return Object.is(rounded, -0) ? 0 : rounded;
};
const roundPoint = (point: PenPoint): PenPoint => ({ x: round(point.x), y: round(point.y) });
const formatPoint = (point: PenPoint) => `${round(point.x)} ${round(point.y)}`;

/** The path with every coordinate at the precision it is saved with. */
export const roundPath = (path: PenPath): PenPath => mapPath(path, roundPoint);

const segmentData = (from: PenNode, to: PenNode) =>
  !from.out && !to.in
    ? `L${formatPoint(to.anchor)}`
    : `C${formatPoint(from.out ?? from.anchor)} ${formatPoint(to.in ?? to.anchor)} ${formatPoint(to.anchor)}`;

/** Path data with absolute M, L, C and Z only, two decimals. */
export function serializePathData(path: PenPath): string {
  const parts: string[] = [];
  for (const { nodes, closed } of path) {
    if (nodes.length === 0) continue;
    parts.push(`M${formatPoint(nodes[0]!.anchor)}`);
    for (let index = 1; index < nodes.length; index++)
      parts.push(segmentData(nodes[index - 1]!, nodes[index]!));
    if (!closed) continue;
    const last = nodes.at(-1)!;
    const first = nodes[0]!;
    // A curved closing segment is drawn out; a straight one is Z's own line.
    if (nodes.length > 1 && (last.out || first.in)) parts.push(segmentData(last, first));
    parts.push("Z");
  }
  return parts.join(" ");
}

export function mapPath(path: PenPath, map: (point: PenPoint) => PenPoint): PenPath {
  return path.map(({ nodes, closed }) => ({
    closed,
    nodes: nodes.map((node) => ({
      anchor: map(node.anchor),
      in: node.in && map(node.in),
      out: node.out && map(node.out),
    })),
  }));
}

export const translatePath = (path: PenPath, dx: number, dy: number) =>
  mapPath(path, (point) => ({ x: point.x + dx, y: point.y + dy }));

const segmentCount = (subpath: PenSubpath) =>
  subpath.closed ? (subpath.nodes.length > 1 ? subpath.nodes.length : 0) : subpath.nodes.length - 1;

/** A segment's four control points, from node `index` to the next one. */
export function segmentPoints(
  subpath: PenSubpath,
  index: number,
): [PenPoint, PenPoint, PenPoint, PenPoint] {
  const from = subpath.nodes[index]!;
  const to = subpath.nodes[(index + 1) % subpath.nodes.length]!;
  return [from.anchor, from.out ?? from.anchor, to.in ?? to.anchor, to.anchor];
}

export function cubicAt(
  [p0, p1, p2, p3]: readonly [PenPoint, PenPoint, PenPoint, PenPoint],
  t: number,
): PenPoint {
  const u = 1 - t;
  const a = u * u * u;
  const b = 3 * u * u * t;
  const c = 3 * u * t * t;
  const d = t * t * t;
  return {
    x: a * p0.x + b * p1.x + c * p2.x + d * p3.x,
    y: a * p0.y + b * p1.y + c * p2.y + d * p3.y,
  };
}

/** Where a cubic's coordinate turns (its derivative's roots in 0…1), for exact bounds. */
function extremaOf(p0: number, p1: number, p2: number, p3: number): number[] {
  const a = -p0 + 3 * p1 - 3 * p2 + p3;
  const b = 2 * (p0 - 2 * p1 + p2);
  const c = p1 - p0;
  const roots: number[] = [];
  if (Math.abs(a) < EPSILON) {
    if (Math.abs(b) > EPSILON) roots.push(-c / b);
  } else {
    const discriminant = b * b - 4 * a * c;
    if (discriminant >= 0) {
      const root = Math.sqrt(discriminant);
      roots.push((-b + root) / (2 * a), (-b - root) / (2 * a));
    }
  }
  return roots.filter((t) => t > 0 && t < 1);
}

/** The exact box around the drawn path (handles outside the curve are not part of it). */
export function pathBounds(path: PenPath): PenBounds | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const include = (point: PenPoint) => {
    minX = Math.min(minX, point.x);
    minY = Math.min(minY, point.y);
    maxX = Math.max(maxX, point.x);
    maxY = Math.max(maxY, point.y);
  };
  for (const subpath of path) {
    for (const node of subpath.nodes) include(node.anchor);
    for (let index = 0; index < segmentCount(subpath); index++) {
      const points = segmentPoints(subpath, index);
      const ts = [
        ...extremaOf(points[0].x, points[1].x, points[2].x, points[3].x),
        ...extremaOf(points[0].y, points[1].y, points[2].y, points[3].y),
      ];
      for (const t of ts) include(cubicAt(points, t));
    }
  }
  return Number.isFinite(minX)
    ? { x: minX, y: minY, width: maxX - minX, height: maxY - minY }
    : null;
}

/** The point of a cubic nearest `target`: its parameter and distance. */
function nearestOnSegment(
  points: readonly [PenPoint, PenPoint, PenPoint, PenPoint],
  target: PenPoint,
): { t: number; point: PenPoint; distance: number } {
  const SAMPLES = 32;
  let best = 0;
  let bestDistance = Infinity;
  for (let step = 0; step <= SAMPLES; step++) {
    const d = distance(cubicAt(points, step / SAMPLES), target);
    if (d < bestDistance) {
      bestDistance = d;
      best = step / SAMPLES;
    }
  }
  // Narrow in around the best sample.
  for (let span = 1 / SAMPLES; span > 1e-5; span /= 2) {
    for (const t of [best - span, best + span]) {
      if (t < 0 || t > 1) continue;
      const d = distance(cubicAt(points, t), target);
      if (d < bestDistance) {
        bestDistance = d;
        best = t;
      }
    }
  }
  return { t: best, point: cubicAt(points, best), distance: bestDistance };
}

/**
 * What a press at `point` lands on: the nearest anchor or shown handle within `tolerance`
 * (anchors win a tie), else the nearest segment within it. Coordinates are the caller's: pass the
 * path already in screen space for a tolerance in screen pixels.
 */
export function hitTestPath(
  path: PenPath,
  point: PenPoint,
  tolerance: number,
  handleShown: (ref: PenNodeRef) => boolean = () => false,
): PenHit | null {
  let best: PenHit | null = null;
  let bestDistance = tolerance;
  for (const [s, subpath] of path.entries())
    for (const [index, node] of subpath.nodes.entries()) {
      const ref = { subpath: s, index };
      const anchor = distance(node.anchor, point);
      if (anchor < bestDistance || (anchor === bestDistance && best?.kind !== "anchor")) {
        best = { kind: "anchor", ref };
        bestDistance = anchor;
      }
      if (!handleShown(ref)) continue;
      for (const side of ["in", "out"] as const) {
        const at = node[side];
        if (!at || distance(at, point) >= bestDistance) continue;
        best = { kind: "handle", ref, side };
        bestDistance = distance(at, point);
      }
    }
  if (best) return best;
  for (const [s, subpath] of path.entries())
    for (let index = 0; index < segmentCount(subpath); index++) {
      const nearest = nearestOnSegment(segmentPoints(subpath, index), point);
      if (nearest.distance > bestDistance) continue;
      best = { kind: "segment", ref: { subpath: s, index }, t: nearest.t, point: nearest.point };
      bestDistance = nearest.distance;
    }
  return best;
}

/** The shortest distance from `point` to the drawn path. */
export function distanceToPath(path: PenPath, point: PenPoint): number {
  let best = Infinity;
  for (const subpath of path) {
    for (const node of subpath.nodes) best = Math.min(best, distance(node.anchor, point));
    for (let index = 0; index < segmentCount(subpath); index++)
      best = Math.min(best, nearestOnSegment(segmentPoints(subpath, index), point).distance);
  }
  return best;
}

const cloneNode = (node: PenNode): PenNode => ({
  anchor: { ...node.anchor },
  in: node.in && { ...node.in },
  out: node.out && { ...node.out },
});
const clonePath = (path: PenPath): PenPath =>
  path.map(({ nodes, closed }) => ({ closed, nodes: nodes.map(cloneNode) }));

/** Adds an anchor on a segment at `t`, keeping its shape (de Casteljau). */
export function splitSegment(
  path: PenPath,
  ref: PenNodeRef,
  t: number,
): { path: PenPath; inserted: PenNodeRef } {
  const next = clonePath(path);
  const subpath = next[ref.subpath]!;
  const from = subpath.nodes[ref.index]!;
  const to = subpath.nodes[(ref.index + 1) % subpath.nodes.length]!;
  const inserted = { subpath: ref.subpath, index: ref.index + 1 };
  if (!from.out && !to.in) {
    subpath.nodes.splice(inserted.index, 0, {
      anchor: lerp(from.anchor, to.anchor, t),
      in: null,
      out: null,
    });
    return { path: next, inserted };
  }
  const [p0, p1, p2, p3] = segmentPoints(subpath, ref.index);
  const q0 = lerp(p0, p1, t);
  const q1 = lerp(p1, p2, t);
  const q2 = lerp(p2, p3, t);
  const r0 = lerp(q0, q1, t);
  const r1 = lerp(q1, q2, t);
  const middle = lerp(r0, r1, t);
  from.out = handle(q0, p0);
  to.in = handle(q2, p3);
  subpath.nodes.splice(inserted.index, 0, {
    anchor: middle,
    in: handle(r0, middle),
    out: handle(r1, middle),
  });
  return { path: next, inserted };
}

/** Removes anchors; a subpath left with fewer than two goes too. */
export function deleteNodes(path: PenPath, refs: readonly PenNodeRef[]): PenPath {
  const gone = new Set(refs.map(penNodeKey));
  return clonePath(path).flatMap((subpath, s) => {
    const nodes = subpath.nodes.filter((_, index) => !gone.has(penNodeKey({ subpath: s, index })));
    if (nodes.length === subpath.nodes.length) return [subpath];
    return nodes.length < 2 ? [] : [{ nodes, closed: subpath.closed }];
  });
}

/** Moves anchors (with their handles) by a delta. */
export function moveNodes(
  path: PenPath,
  refs: readonly PenNodeRef[],
  dx: number,
  dy: number,
): PenPath {
  const moved = new Set(refs.map(penNodeKey));
  const shift = (point: PenPoint) => ({ x: point.x + dx, y: point.y + dy });
  return path.map((subpath, s) => ({
    closed: subpath.closed,
    nodes: subpath.nodes.map((node, index) =>
      moved.has(penNodeKey({ subpath: s, index }))
        ? {
            anchor: shift(node.anchor),
            in: node.in && shift(node.in),
            out: node.out && shift(node.out),
          }
        : node,
    ),
  }));
}

/** Both handles present and pointing opposite ways (within a degree or so). */
export function isSmoothNode(node: PenNode): boolean {
  if (!node.in || !node.out) return false;
  const ax = node.in.x - node.anchor.x;
  const ay = node.in.y - node.anchor.y;
  const bx = node.out.x - node.anchor.x;
  const by = node.out.y - node.anchor.y;
  const lengths = Math.hypot(ax, ay) * Math.hypot(bx, by);
  return lengths > EPSILON && ax * bx + ay * by < 0 && Math.abs(ax * by - ay * bx) / lengths < 0.02;
}

/**
 * Puts one handle at `point`. On a smooth anchor the other handle turns with it, keeping its
 * length, unless `independent` (Alt) breaks the pair.
 */
export function moveHandle(
  path: PenPath,
  ref: PenNodeRef,
  side: PenHandleSide,
  point: PenPoint,
  { independent = false }: { independent?: boolean } = {},
): PenPath {
  const next = clonePath(path);
  const node = next[ref.subpath]!.nodes[ref.index]!;
  const smooth = isSmoothNode(node);
  node[side] = handle(point, node.anchor);
  const otherSide = side === "in" ? "out" : "in";
  const other = node[otherSide];
  if (smooth && !independent && other) {
    const length = distance(other, node.anchor);
    const reach = distance(point, node.anchor);
    if (reach > EPSILON)
      node[otherSide] = {
        x: node.anchor.x - ((point.x - node.anchor.x) / reach) * length,
        y: node.anchor.y - ((point.y - node.anchor.y) / reach) * length,
      };
  }
  return next;
}

/** Alt-click: a curved anchor becomes a corner; a corner gets smooth handles along its neighbours. */
export function toggleSmooth(path: PenPath, ref: PenNodeRef): PenPath {
  const next = clonePath(path);
  const subpath = next[ref.subpath]!;
  const { nodes } = subpath;
  const node = nodes[ref.index]!;
  if (node.in || node.out) {
    node.in = null;
    node.out = null;
    return next;
  }
  const count = nodes.length;
  const previous =
    ref.index > 0 ? nodes[ref.index - 1] : subpath.closed && count > 2 ? nodes[count - 1] : null;
  const following =
    ref.index < count - 1 ? nodes[ref.index + 1] : subpath.closed && count > 2 ? nodes[0] : null;
  const from = previous?.anchor ?? node.anchor;
  const to = following?.anchor ?? node.anchor;
  const length = distance(from, to);
  if (length < EPSILON) return path;
  const direction = { x: (to.x - from.x) / length, y: (to.y - from.y) / length };
  const along = (reach: number) => ({
    x: node.anchor.x + direction.x * reach,
    y: node.anchor.y + direction.y * reach,
  });
  if (previous) node.in = handle(along(-distance(previous.anchor, node.anchor) / 3), node.anchor);
  if (following) node.out = handle(along(distance(following.anchor, node.anchor) / 3), node.anchor);
  return next;
}

/** Shift: `point` kept on the nearest 45° ray from `origin`, projected onto it. */
export function constrainAngle(origin: PenPoint, point: PenPoint): PenPoint {
  const dx = point.x - origin.x;
  const dy = point.y - origin.y;
  if (Math.hypot(dx, dy) < EPSILON) return point;
  const step = Math.PI / 4;
  const angle = Math.round(Math.atan2(dy, dx) / step) * step;
  const reach = dx * Math.cos(angle) + dy * Math.sin(angle);
  return { x: origin.x + Math.cos(angle) * reach, y: origin.y + Math.sin(angle) * reach };
}

/** A drawn path's stroke until the inspector changes it (as Figma draws a new vector). */
const PEN_DEFAULT_STROKE = "#000000";

/**
 * The size and offset of an SVG fitted to its path: a viewBox from 0,0 the size of the path's
 * bounds grown out to whole pixels (at least 1, since an empty viewBox renders nothing), and the
 * path moved into it. Whole-pixel boxes keep the layer's X, Y, W and H round, as the size badge
 * shows them; the path keeps its exact place inside.
 */
export function fitPathBox(path: PenPath): { path: PenPath; box: PenBounds } | null {
  const rounded = roundPath(path);
  const bounds = pathBounds(rounded);
  if (!bounds) return null;
  const x = Math.floor(round(bounds.x));
  const y = Math.floor(round(bounds.y));
  return {
    path: roundPath(translatePath(rounded, -x, -y)),
    box: {
      x,
      y,
      width: Math.max(1, Math.ceil(round(bounds.x + bounds.width)) - x),
      height: Math.max(1, Math.ceil(round(bounds.y + bounds.height)) - y),
    },
  };
}

/**
 * A new drawn path as the HTML of an inline SVG layer (inserted through the sanitizer, as a pasted
 * SVG is): absolutely placed at the path's bounds in `path`'s coordinates (the frame's), its
 * viewBox the same size, one `<path>`. The stroke may reach past the box, so it is not clipped.
 */
export function penLayerHtml(path: PenPath): string | null {
  const fitted = fitPathBox(path);
  if (!fitted || fitted.path.every((subpath) => subpath.nodes.length < 2)) return null;
  const { box } = fitted;
  return (
    `<svg viewBox="0 0 ${box.width} ${box.height}" style="position:absolute;left:${box.x}px;top:${box.y}px;width:${box.width}px;height:${box.height}px;overflow:visible">` +
    `<path d="${serializePathData(fitted.path)}" fill="none" stroke="${PEN_DEFAULT_STROKE}" stroke-width="1"></path></svg>`
  );
}
