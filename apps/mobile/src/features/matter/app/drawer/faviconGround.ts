import { unzlibSync } from "fflate";
import { useEffect, useSyncExternalStore } from "react";

const SAMPLE = 16;
const CHANNELS: Readonly<Record<number, number>> = { 0: 1, 2: 3, 4: 2, 6: 4 };

/** An 8-bit, non-interlaced PNG as RGBA, or null for any other kind. */
export function decodePng(
  bytes: Uint8Array,
): { width: number; height: number; rgba: Uint8Array } | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let width = 0;
  let height = 0;
  let channels = 0;
  const chunks: Uint8Array[] = [];
  for (let at = 8; at + 8 <= bytes.length;) {
    const length = view.getUint32(at);
    const type = String.fromCharCode(...bytes.subarray(at + 4, at + 8));
    const data = bytes.subarray(at + 8, at + 8 + length);
    if (type === "IHDR") {
      width = view.getUint32(at + 8);
      height = view.getUint32(at + 12);
      channels = CHANNELS[data[9]!] ?? 0;
      if (data[8] !== 8 || data[12] !== 0 || channels === 0) return null;
    } else if (type === "IDAT") chunks.push(data);
    else if (type === "IEND") break;
    at += 12 + length;
  }
  if (width === 0 || chunks.length === 0) return null;
  const joined = new Uint8Array(chunks.reduce((sum, chunk) => sum + chunk.length, 0));
  chunks.reduce((offset, chunk) => (joined.set(chunk, offset), offset + chunk.length), 0);
  const raw = unzlibSync(joined);
  const stride = width * channels;
  const pixels = new Uint8Array(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)]!;
    const row = y * stride;
    for (let x = 0; x < stride; x++) {
      const value = raw[y * (stride + 1) + 1 + x]!;
      const a = x >= channels ? pixels[row + x - channels]! : 0;
      const b = y > 0 ? pixels[row - stride + x]! : 0;
      const c = x >= channels && y > 0 ? pixels[row - stride + x - channels]! : 0;
      const predictor =
        filter === 1
          ? a
          : filter === 2
            ? b
            : filter === 3
              ? (a + b) >> 1
              : filter === 4
                ? paeth(a, b, c)
                : 0;
      pixels[row + x] = (value + predictor) & 0xff;
    }
  }
  const rgba = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    const p = pixels.subarray(i * channels, i * channels + channels);
    const grey = channels < 3;
    rgba[i * 4] = p[0]!;
    rgba[i * 4 + 1] = grey ? p[0]! : p[1]!;
    rgba[i * 4 + 2] = grey ? p[0]! : p[2]!;
    rgba[i * 4 + 3] = channels === 2 ? p[1]! : channels === 4 ? p[3]! : 255;
  }
  return { width, height, rgba };
}

function paeth(a: number, b: number, c: number) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

/**
 * Whether an image's sides are light and opaque: a favicon drawn on a white square, which a dark
 * sidebar can't take. The middle half of each side counts, two pixels deep, and points just inside
 * each corner, which a rounded square covers and a circle doesn't.
 */
export function hasLightOpaqueBorder(image: {
  width: number;
  height: number;
  rgba: Uint8Array;
}): boolean {
  const { width, height, rgba } = image;
  const points: Array<[number, number]> = [];
  for (let depth = 0; depth < 2; depth++) {
    for (let x = Math.floor(width / 4); x < Math.ceil((width * 3) / 4); x++) {
      points.push([x, depth], [x, height - 1 - depth]);
    }
    for (let y = Math.floor(height / 4); y < Math.ceil((height * 3) / 4); y++) {
      points.push([depth, y], [width - 1 - depth, y]);
    }
  }
  const isLight = ([x, y]: [number, number]) => {
    const i = (y * width + x) * 4;
    const luminance = 0.2126 * rgba[i]! + 0.7152 * rgba[i + 1]! + 0.0722 * rgba[i + 2]!;
    return rgba[i + 3]! >= 224 && luminance >= 204;
  };
  const corners = [
    [1, 2],
    [2, 1],
  ].flatMap(([x, y]): Array<[number, number]> => [
    [x!, y!],
    [width - 1 - x!, y!],
    [x!, height - 1 - y!],
    [width - 1 - x!, height - 1 - y!],
  ]);
  return (
    points.length > 0 &&
    points.filter(isLight).length / points.length >= 0.75 &&
    corners.filter(isLight).length >= 6
  );
}

async function sampleLightSquare(url: string): Promise<boolean> {
  const [{ Image }, { ImageManipulator, SaveFormat }] = await Promise.all([
    import("expo-image"),
    import("expo-image-manipulator"),
  ]);
  const decoded = await Image.loadAsync(url, { maxWidth: SAMPLE * 4, maxHeight: SAMPLE * 4 });
  try {
    const small = await ImageManipulator.manipulate(decoded)
      .resize({ width: SAMPLE, height: SAMPLE })
      .renderAsync();
    try {
      const saved = await small.saveAsync({ format: SaveFormat.PNG, base64: true });
      void import("expo-file-system")
        .then(({ File }) => new File(saved.uri).delete())
        .catch(() => {});
      if (!saved.base64) return false;
      const png = decodePng(Uint8Array.from(atob(saved.base64), (char) => char.charCodeAt(0)));
      return png !== null && hasLightOpaqueBorder(png);
    } finally {
      small.release();
    }
  } finally {
    decoded.release();
  }
}

const grounds = new Map<string, boolean>();
const pending = new Set<string>();
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Whether the favicon at `url` sits on a light opaque square, sampled once per URL; false until known. */
export function useLightSquareFavicon(url: string | null): boolean {
  const known = useSyncExternalStore(subscribe, () => (url === null ? false : grounds.get(url)));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- samples the favicon's pixels through the native image loader, once per URL
  useEffect(() => {
    if (url === null || grounds.has(url) || pending.has(url)) return;
    pending.add(url);
    sampleLightSquare(url)
      .catch(() => false)
      .then((light) => {
        pending.delete(url);
        grounds.set(url, light);
        for (const listener of listeners) listener();
      });
  }, [url]);
  return known ?? false;
}
