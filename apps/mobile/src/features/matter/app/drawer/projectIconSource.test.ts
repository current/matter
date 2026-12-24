import * as NodeFS from "node:fs";

import { zlibSync } from "fflate";
import { describe, expect, it } from "vite-plus/test";

import { decodePng, eightBitPng } from "../../../../lib/matterPng";
import { iconGround, isVectorIcon, projectIconSize } from "./projectIconSource";

type Paint = (x: number, y: number) => readonly [number, number, number, number];

/** A 16-pixel PNG whose rows are stored as the difference from the pixel to their left. */
function png(paint: Paint): Uint8Array {
  const rows: Array<number> = [];
  for (let y = 0; y < 16; y++) {
    rows.push(1);
    for (let x = 0; x < 16; x++) {
      const before = x > 0 ? paint(x - 1, y) : [0, 0, 0, 0];
      rows.push(...paint(x, y).map((value, index) => (value - before[index]!) & 255));
    }
  }
  const data = zlibSync(Uint8Array.from(rows));
  const bytes = Buffer.alloc(33 + 12 + data.length);
  bytes.writeUInt32BE(0x89504e47, 0);
  bytes.writeUInt32BE(0x0d0a1a0a, 4);
  bytes.writeUInt32BE(13, 8);
  bytes.write("IHDR", 12, "ascii");
  bytes.writeUInt32BE(16, 16);
  bytes.writeUInt32BE(16, 20);
  bytes.set([8, 6, 0, 0, 0], 24);
  bytes.writeUInt32BE(data.length, 33);
  bytes.write("IDAT", 37, "ascii");
  bytes.set(data, 41);
  return bytes;
}
const ground = (paint: Paint) => iconGround(decodePng(png(paint))!);
const CLEAR = [0, 0, 0, 0] as const;
const within = (value: number, from: number, to: number) => value >= from && value < to;

describe("iconGround", () => {
  it("continues an icon's own ground, through clear corners and margins", () => {
    const tile: Paint = (x, y) => {
      const edge = Math.min(x, y, 15 - x, 15 - y);
      if (edge < 1 || (Math.min(x, 15 - x) < 3 && Math.min(y, 15 - y) < 3)) return CLEAR;
      return within(x, 6, 10) && within(y, 5, 11) ? [255, 255, 255, 255] : [220, 80, 40, 255];
    };
    expect(ground(tile).color).toBe("rgb(220, 80, 40)");
  });

  it("gives a mark on nothing no ground, or it would vanish into its own colour", () => {
    const letter =
      (value: number): Paint =>
      (x, y) =>
        within(x, 2, 6) || within(x, 10, 14) || within(y, 6, 10)
          ? [value, value, value, 255]
          : CLEAR;
    expect(ground(letter(10))).toEqual({ color: null, light: false });
    expect(ground(letter(250))).toEqual({ color: null, light: true });
    // A disc with nothing drawn on it is a mark too.
    const disc: Paint = (x, y) => (Math.hypot(x - 7.5, y - 7.5) < 8 ? [10, 10, 10, 255] : CLEAR);
    expect(ground(disc).color).toBeNull();
  });
});

describe("projectIconSize", () => {
  it("fills the slot once sharp, and never shrinks a small icon to a speck", () => {
    const own = { color: "rgb(0, 0, 0)", light: false };
    const mark = { color: null, light: false };
    expect(projectIconSize(44, 144, own)).toBe(44);
    expect(projectIconSize(44, 48, own)).toBe(40);
    expect(projectIconSize(44, 48, mark)).toBe(30);
    expect(projectIconSize(44, 32, own)).toBe(27);
    expect(projectIconSize(44, 16, own)).toBe(20);
    expect(projectIconSize(25, 32, own)).toBe(25);
  });
});

it("knows a vector by its address", () => {
  expect(isVectorIcon("data:image/svg+xml;base64,PHN2Zy8+")).toBe(true);
  expect(isVectorIcon("https://host/api/assets/token/icon.svg?v=1")).toBe(true);
  expect(isVectorIcon("https://host/api/assets/token/icon.png")).toBe(false);
});

it("halves a 16-bit icon without changing its picture", () => {
  const source = NodeFS.readFileSync(
    new URL("../../../../../../../assets/nightly/nightly-web-favicon-32x32.png", import.meta.url),
  );
  const smaller = eightBitPng(source)!;
  expect(smaller.length).toBeLessThan(source.length * 0.6);
  expect(decodePng(smaller)).toEqual(decodePng(source));
  expect(iconGround(decodePng(smaller)!).color).toMatch(/^rgb\(2\d\d, 2\d\d, 2\d\d\)$/);
  expect(eightBitPng(smaller)).toBeNull();
});
