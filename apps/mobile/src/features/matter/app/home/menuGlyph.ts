/**
 * The menu glyph's strokes in a 20pt box, as an SVG path at drawer progress `t` (0 closed, 1
 * open). Closed it is three left-aligned lines; open it is "|←". The top line swings down into
 * the bar, bowing on the way like the reference; the two lower lines meet in the arrow's shaft
 * and its head grows from the tip. Every point moves with `t`, so the glyph follows a drag.
 */
export const MENU_GLYPH_BOX = 20;

type Point = readonly [number, number];

const LINE_Y = [3, 10, 17] as const;
const LEFT = 1.5;
const LONG = 18.5;
const SHORT = 11;

const BAR_X = 2;
const BAR_TOP = 2.5;
const BAR_BOTTOM = 17.5;
const TIP_X = 8.5;
const SHAFT_END = 19;
const HEAD = 4.5;
/** The bar bows furthest from straight halfway through. */
const BOW = 4;

function mix(a: number, b: number, t: number) {
  "worklet";
  return a + (b - a) * t;
}

function mixPoint(a: Point, b: Point, t: number): Point {
  "worklet";
  return [mix(a[0], b[0], t), mix(a[1], b[1], t)];
}

function n(value: number) {
  "worklet";
  return Math.round(value * 100) / 100;
}

function line(a: Point, b: Point) {
  "worklet";
  return `M${n(a[0])} ${n(a[1])}L${n(b[0])} ${n(b[1])}`;
}

export function menuGlyphPath(progress: number): string {
  "worklet";
  const t = Math.min(1, Math.max(0, progress));

  // Top line → bar: its right end climbs to the bar's top, its left end drops to the bottom.
  const start = mixPoint([LEFT, LINE_Y[0]], [BAR_X, BAR_BOTTOM], t);
  const end = mixPoint([LONG, LINE_Y[0]], [BAR_X, BAR_TOP], t);
  const dx = end[0] - start[0];
  const dy = end[1] - start[1];
  const length = Math.hypot(dx, dy) || 1;
  const bow = BOW * Math.sin(Math.PI * t);
  const control: Point = [
    (start[0] + end[0]) / 2 + (dy / length) * bow,
    (start[1] + end[1]) / 2 - (dx / length) * bow,
  ];
  const bar = `M${n(start[0])} ${n(start[1])}Q${n(control[0])} ${n(control[1])} ${n(end[0])} ${n(end[1])}`;

  const tip = mixPoint([LEFT, LINE_Y[1]], [TIP_X, LINE_Y[1]], t);
  const shaft = line(tip, mixPoint([LONG, LINE_Y[1]], [SHAFT_END, LINE_Y[1]], t));
  const lower = line(
    mixPoint([LEFT, LINE_Y[2]], [TIP_X, LINE_Y[1]], t),
    mixPoint([SHORT, LINE_Y[2]], [TIP_X + HEAD * 1.5, LINE_Y[1]], t),
  );

  // The head grows over the second half, once the bar has mostly turned.
  const grow = Math.min(1, Math.max(0, (t - 0.35) / 0.65));
  const arm = HEAD * grow * grow * (3 - 2 * grow);
  const head =
    arm > 0.05
      ? `${line([tip[0] + arm, tip[1] - arm], tip)}L${n(tip[0] + arm)} ${n(tip[1] + arm)}`
      : "";
  return `${bar}${shaft}${lower}${head}`;
}
