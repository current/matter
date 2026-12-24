import { pngDimensions } from "../design/pngHeader.ts";

/** Enough of any icon file to read its size. */
export const ICON_HEADER_BYTES = 4096;

export interface IconPixels {
  readonly width: number;
  readonly height: number;
  readonly vector: boolean;
}

const ascii = (bytes: Uint8Array, start: number, length: number) =>
  String.fromCharCode(...bytes.subarray(start, start + length));

/** An icon's own size from the first bytes of its file, or null where they don't say. */
export function iconPixels(bytes: Uint8Array): IconPixels | null {
  const png = pngDimensions(bytes);
  if (png !== null) return { ...png, vector: false };
  return icoPixels(bytes) ?? webpPixels(bytes) ?? svgPixels(bytes);
}

/** The largest image of an .ico, whose directory writes 256 as 0. */
function icoPixels(bytes: Uint8Array): IconPixels | null {
  if (bytes.length < 22 || bytes[0] !== 0 || bytes[1] !== 0 || bytes[2] !== 1 || bytes[3] !== 0) {
    return null;
  }
  const count = bytes[4]! | (bytes[5]! << 8);
  let best = { width: 0, height: 0, vector: false };
  for (let index = 0; index < count && 6 + index * 16 + 2 <= bytes.length; index++) {
    const width = bytes[6 + index * 16] || 256;
    const height = bytes[7 + index * 16] || 256;
    if (width > best.width) best = { width, height, vector: false };
  }
  return best.width > 0 ? best : null;
}

function webpPixels(bytes: Uint8Array): IconPixels | null {
  if (bytes.length < 30 || ascii(bytes, 0, 4) !== "RIFF" || ascii(bytes, 8, 4) !== "WEBP") {
    return null;
  }
  const u24 = (at: number) => bytes[at]! | (bytes[at + 1]! << 8) | (bytes[at + 2]! << 16);
  switch (ascii(bytes, 12, 4)) {
    case "VP8X":
      return { width: u24(24) + 1, height: u24(27) + 1, vector: false };
    case "VP8L": {
      const bits = u24(21) | (bytes[24]! << 24);
      return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1, vector: false };
    }
    case "VP8 ":
      return {
        width: u24(26) & 0x3fff,
        height: (bytes[28]! | (bytes[29]! << 8)) & 0x3fff,
        vector: false,
      };
    default:
      return null;
  }
}

function svgPixels(bytes: Uint8Array): IconPixels | null {
  const tag = /<svg\b[^>]*>/i.exec(new TextDecoder().decode(bytes))?.[0];
  if (tag === undefined) return null;
  const box = /\bviewBox\s*=\s*["']\s*[-\d.e]+[\s,]+[-\d.e]+[\s,]+([\d.e]+)[\s,]+([\d.e]+)/i.exec(
    tag,
  );
  const width = Number(box?.[1] ?? /\swidth\s*=\s*["']\s*([\d.]+)/i.exec(tag)?.[1]);
  const height = Number(box?.[2] ?? /\sheight\s*=\s*["']\s*([\d.]+)/i.exec(tag)?.[1]);
  return width > 0 && height > 0 ? { width, height, vector: true } : null;
}
