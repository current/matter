import type { PngPixels } from "../../../../lib/matterPng";

/** The fewest pixels per point an icon is drawn at; below that it looks blurred at 3x. */
const SHARP_PIXELS_PER_POINT = 1.2;
/** The smallest favicon is still drawn at this share of its slot, the size of a project's symbol. */
const LEAST_SHARE = 0.46;
/** A mark with no ground of its own keeps its corners inside a circle. */
const MARK_SHARE = 0.68;

export function isVectorIcon(url: string): boolean {
  return url.startsWith("data:image/svg+xml") || /\.svg(?:$|[?#])/i.test(url);
}

export interface IconGround {
  /** The icon's own edge colour, or null where the icon is a mark on nothing. */
  readonly color: string | null;
  /** Whether a mark is light, and so needs a dark ground. */
  readonly light: boolean;
}

/** How large to draw an icon of `pixels` in a slot: filling it, or as large as it stays sharp. */
export function projectIconSize(slot: number, pixels: number, ground: IconGround): number {
  const sharp = Math.max(slot * LEAST_SHARE, pixels / SHARP_PIXELS_PER_POINT);
  if (sharp >= slot) return slot;
  return Math.round(ground.color === null ? Math.min(sharp, slot * MARK_SHARE) : sharp);
}

const EDGE_INSET = 2;

type Rgb = readonly [number, number, number];

const distance = (a: Rgb, b: Rgb) =>
  Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]), Math.abs(a[2] - b[2]));

/**
 * What an icon stands on. One that carries its own ground (a filled square, tile or disc with
 * something drawn on it) continues in its edge colour; a mark cut out of nothing has none.
 */
export function iconGround({ width, height, rgba }: PngPixels): IconGround {
  const at = (x: number, y: number): Rgb | null => {
    const index = (y * width + x) * 4;
    return rgba[index + 3]! < 200 ? null : [rgba[index]!, rgba[index + 1]!, rgba[index + 2]!];
  };
  const solid: Array<Rgb> = [];
  const edge: Array<Rgb> = [];
  let left = width;
  let right = -1;
  let top = height;
  let bottom = -1;
  for (let y = 0; y < height; y++) {
    let first = -1;
    let last = -1;
    for (let x = 0; x < width; x++) {
      const color = at(x, y);
      if (color === null) continue;
      solid.push(color);
      if (first < 0) first = x;
      last = x;
    }
    if (first < 0) continue;
    // A little way in, past a soft or outlined rim.
    const inset = Math.min(EDGE_INSET, (last - first) >> 1);
    edge.push(at(first + inset, y) ?? at(first, y)!, at(last - inset, y) ?? at(last, y)!);
    left = Math.min(left, first);
    right = Math.max(right, last);
    top = Math.min(top, y);
    bottom = y;
  }
  if (solid.length === 0) return { color: null, light: false };
  const mean = (index: 0 | 1 | 2) =>
    solid.reduce((sum, color) => sum + color[index], 0) / solid.length;
  const light = 0.299 * mean(0) + 0.587 * mean(1) + 0.114 * mean(2) > 190;
  const median = (index: 0 | 1 | 2) =>
    edge.map((color) => color[index]).sort((a, b) => a - b)[edge.length >> 1]!;
  const ground: Rgb = [median(0), median(1), median(2)];
  const covered = solid.length / ((right - left + 1) * (bottom - top + 1));
  const even = edge.filter((color) => distance(color, ground) < 40).length / edge.length;
  const drawnOn = solid.some((color) => distance(color, ground) > 40);
  const carriesGround = covered > 0.97 || (covered > 0.72 && even > 0.7 && drawnOn);
  return { color: carriesGround ? `rgb(${ground.join(", ")})` : null, light };
}
