import { zlibSync } from "fflate";
import { describe, expect, it } from "vite-plus/test";

import { decodePng, hasLightOpaqueBorder } from "./faviconGround";

/** A 16×16 RGBA PNG whose rows use filters 0–3 (and 4 on the last), from a pixel function. */
function png(pixel: (x: number, y: number) => [number, number, number, number]) {
  const size = 16;
  const rows: number[] = [];
  const pixels: number[][] = [];
  for (let y = 0; y < size; y++) {
    const row = Array.from({ length: size }, (_, x) => pixel(x, y)).flat();
    pixels.push(row);
    const filter = y % 2 === 0 ? 0 : 2;
    rows.push(
      filter,
      ...row.map((value, i) => (filter === 2 ? value - pixels[y - 1]![i]! : value) & 0xff),
    );
  }
  const chunk = (type: string, data: Uint8Array) => {
    const out = new Uint8Array(12 + data.length);
    new DataView(out.buffer).setUint32(0, data.length);
    out.set(
      [...type].map((char) => char.charCodeAt(0)),
      4,
    );
    out.set(data, 8);
    return out;
  };
  const header = new Uint8Array(13);
  new DataView(header.buffer).setUint32(0, size);
  new DataView(header.buffer).setUint32(4, size);
  header.set([8, 6, 0, 0, 0], 8);
  const parts = [
    new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", header),
    chunk("IDAT", zlibSync(new Uint8Array(rows))),
    chunk("IEND", new Uint8Array()),
  ];
  const bytes = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  parts.reduce((at, part) => (bytes.set(part, at), at + part.length), 0);
  return bytes;
}

const edge = (x: number, y: number) => x <= 1 || y <= 1 || x >= 14 || y >= 14;
/** Outside a square with 5px corners, as the Matter icon's at this size. */
const corner = (x: number, y: number) =>
  Math.hypot(Math.max(0, Math.abs(x - 7.5) - 3), Math.max(0, Math.abs(y - 7.5) - 3)) > 5;

describe("favicon ground", () => {
  it("decodes filtered rows back to their pixels", () => {
    const image = decodePng(png((x, y) => [x * 15, y * 16, 7, 255]))!;
    expect(image.width).toBe(16);
    expect([...image.rgba.subarray((2 * 16 + 3) * 4, (2 * 16 + 3) * 4 + 4)]).toEqual([
      45, 32, 7, 255,
    ]);
  });

  it("finds a mark drawn on a white square", () => {
    const image = decodePng(
      png((x, y) => (edge(x, y) ? [250, 250, 250, 255] : [20, 90, 200, 255])),
    )!;
    expect(hasLightOpaqueBorder(image)).toBe(true);
  });

  it("counts a rounded square but not a circle", () => {
    const rounded = decodePng(png((x, y) => (corner(x, y) ? [0, 0, 0, 0] : [240, 240, 240, 255])))!;
    const circle = decodePng(
      png((x, y) => ((x - 7.5) ** 2 + (y - 7.5) ** 2 <= 64 ? [255, 255, 255, 255] : [0, 0, 0, 0])),
    )!;
    expect(hasLightOpaqueBorder(rounded)).toBe(true);
    expect(hasLightOpaqueBorder(circle)).toBe(false);
  });

  it("leaves transparent and dark grounds alone", () => {
    const clear = decodePng(
      png((x, y) => (edge(x, y) ? [255, 255, 255, 0] : [255, 255, 255, 255])),
    )!;
    const dark = decodePng(png(() => [30, 30, 40, 255]))!;
    expect(hasLightOpaqueBorder(clear)).toBe(false);
    expect(hasLightOpaqueBorder(dark)).toBe(false);
  });
});
