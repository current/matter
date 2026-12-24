import * as Base64 from "effect/encoding/Base64";
import * as Result from "effect/Result";

/** The fewest pixels an icon needs to fill a 44pt slot at 3x without looking soft. */
const SHARP_PIXELS = 96;

export function isSharpIconSize(width: number, height: number): boolean {
  return Math.min(width, height) >= SHARP_PIXELS;
}

/**
 * Whether a project's icon can fill a slot, told from its address alone: a vector always can, and
 * an inline PNG says its size in its header. Null where only the decoded image can tell.
 */
export function iconSharpness(url: string): boolean | null {
  if (url.startsWith("data:image/svg+xml") || /\.svg(?:$|[?#])/i.test(url)) return true;
  const png = "data:image/png;base64,";
  if (!url.startsWith(png)) return null;
  // Bytes 15 to 23: the header's last byte, then the width and height.
  const header = Base64.decode(url.slice(png.length + 20, png.length + 32));
  if (Result.isFailure(header) || header.success.length < 9) return null;
  const view = new DataView(header.success.buffer, header.success.byteOffset);
  return isSharpIconSize(view.getUint32(1), view.getUint32(5));
}
