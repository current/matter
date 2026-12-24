import { unzlibSync, zlibSync } from "fflate";

export interface PngPixels {
  readonly width: number;
  readonly height: number;
  /** Red, green, blue and alpha, a byte each. */
  readonly rgba: Uint8Array;
}

const CHANNELS: Readonly<Record<number, number>> = { 0: 1, 2: 3, 4: 2, 6: 4 };

function* chunks(
  bytes: Uint8Array,
): Generator<{ readonly type: string; readonly at: number; readonly end: number }> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let at = 8; at + 12 <= bytes.length;) {
    const end = at + 12 + view.getUint32(at);
    if (end > bytes.length) return;
    yield { type: String.fromCharCode(...bytes.subarray(at + 4, at + 8)), at, end };
    at = end;
  }
}

function join(parts: ReadonlyArray<Uint8Array>): Uint8Array {
  const joined = new Uint8Array(parts.reduce((length, part) => length + part.length, 0));
  let at = 0;
  for (const part of parts) {
    joined.set(part, at);
    at += part.length;
  }
  return joined;
}

/** The pixels of a small PNG as iOS writes one (no palette, not interlaced), or null. */
export function decodePng(bytes: Uint8Array): PngPixels | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 33 || view.getUint32(0) !== 0x89504e47) return null;
  const width = view.getUint32(16);
  const height = view.getUint32(20);
  const depth = bytes[24]!;
  const channels = CHANNELS[bytes[25]!];
  if (channels === undefined || (depth !== 8 && depth !== 16) || bytes[28] !== 0) return null;
  const step = channels * (depth / 8);
  const stride = width * step;
  const raw = unzlibSync(
    join(
      [...chunks(bytes)]
        .filter(({ type }) => type === "IDAT")
        .map(({ at, end }) => bytes.subarray(at + 8, end - 4)),
    ),
  );
  if (raw.length < (stride + 1) * height) return null;
  const lines = new Uint8Array(stride * height);
  const rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)]!;
    for (let x = 0; x < stride; x++) {
      const left = x >= step ? lines[y * stride + x - step]! : 0;
      const up = y > 0 ? lines[(y - 1) * stride + x]! : 0;
      const corner = x >= step && y > 0 ? lines[(y - 1) * stride + x - step]! : 0;
      let guess = 0;
      if (filter === 1) guess = left;
      else if (filter === 2) guess = up;
      else if (filter === 3) guess = (left + up) >> 1;
      else if (filter === 4) {
        const toLeft = Math.abs(up - corner);
        const toUp = Math.abs(left - corner);
        const toCorner = Math.abs(left + up - 2 * corner);
        guess = toLeft <= toUp && toLeft <= toCorner ? left : toUp <= toCorner ? up : corner;
      }
      lines[y * stride + x] = raw[y * (stride + 1) + 1 + x]! + guess;
    }
    for (let x = 0; x < width; x++) {
      const at = y * stride + x * step;
      const sample = depth / 8;
      const gray = channels < 3;
      const to = (y * width + x) * 4;
      rgba[to] = lines[at]!;
      rgba[to + 1] = lines[gray ? at : at + sample]!;
      rgba[to + 2] = lines[gray ? at : at + 2 * sample]!;
      rgba[to + 3] = channels % 2 === 0 ? lines[at + (channels - 1) * sample]! : 255;
    }
  }
  return { width, height, rgba };
}

const CRC = Uint32Array.from({ length: 256 }, (_, index) => {
  let value = index;
  for (let bit = 0; bit < 8; bit++) value = value & 1 ? (value >>> 1) ^ 0xedb88320 : value >>> 1;
  return value;
});

function chunk(type: string, data: Uint8Array): Uint8Array {
  const bytes = new Uint8Array(12 + data.length);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, data.length);
  for (let index = 0; index < 4; index++) bytes[4 + index] = type.charCodeAt(index);
  bytes.set(data, 8);
  let crc = 0xffffffff;
  for (const byte of bytes.subarray(4, 8 + data.length))
    crc = CRC[(crc ^ byte) & 255]! ^ (crc >>> 8);
  view.setUint32(8 + data.length, (crc ^ 0xffffffff) >>> 0);
  return bytes;
}

/**
 * A 16-bit PNG at 8 bits a channel, its colour profile kept: under half the bytes, for the same
 * picture on a phone. Null for any other PNG.
 */
export function eightBitPng(bytes: Uint8Array): Uint8Array | null {
  if (bytes[24] !== 16) return null;
  const pixels = decodePng(bytes);
  if (pixels === null) return null;
  const { width, height, rgba } = pixels;
  const stride = width * 4;
  const rows = new Uint8Array((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    // Each row as its difference from the one above, which suits the soft gradients of an icon.
    rows[y * (stride + 1)] = 2;
    for (let x = 0; x < stride; x++) {
      const above = y > 0 ? rgba[(y - 1) * stride + x]! : 0;
      rows[y * (stride + 1) + 1 + x] = rgba[y * stride + x]! - above;
    }
  }
  const header = Uint8Array.from(bytes.subarray(16, 29));
  header.set([8, 6], 8);
  const profile = [...chunks(bytes)]
    .filter(({ type }) => type === "iCCP" || type === "sRGB")
    .map(({ at, end }) => bytes.subarray(at, end));
  return join([
    bytes.subarray(0, 8),
    chunk("IHDR", header),
    ...profile,
    chunk("IDAT", zlibSync(rows, { level: 9 })),
    chunk("IEND", new Uint8Array()),
  ]);
}
