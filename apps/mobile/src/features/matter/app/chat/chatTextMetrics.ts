/** Whether a character is drawn about an em wide: CJK, kana, Hangul, fullwidth forms and emoji. */
function isWide(code: number): boolean {
  return (
    (code >= 0x1100 && code <= 0x115f) ||
    (code >= 0x2e80 && code <= 0xa4cf) ||
    (code >= 0xac00 && code <= 0xd7a3) ||
    (code >= 0xf900 && code <= 0xfaff) ||
    (code >= 0xfe30 && code <= 0xfe4f) ||
    (code >= 0xff00 && code <= 0xff60) ||
    (code >= 0xffe0 && code <= 0xffe6) ||
    (code >= 0x1f300 && code <= 0x1faff) ||
    (code >= 0x20000 && code <= 0x3fffd)
  );
}

/** A narrow character's average width in ems. */
const NARROW_EM = 0.5;

/**
 * Whether text wrapped at `width` runs taller than `limit`, estimated from its characters' widths
 * so a message's lift is chosen before layout. It stops reading once it knows.
 */
export function textExceedsHeight(
  text: string,
  metrics: {
    readonly width: number;
    readonly fontSize: number;
    readonly lineHeight: number;
    readonly limit: number;
  },
): boolean {
  const lineEms = Math.max(1, metrics.width / metrics.fontSize);
  const maxLines = Math.floor(metrics.limit / metrics.lineHeight);
  let lines = 0;
  let ems = 0;
  for (const char of text) {
    if (char === "\n") {
      lines += Math.max(1, Math.ceil(ems / lineEms));
      ems = 0;
    } else {
      ems += isWide(char.codePointAt(0) ?? 0) ? 1 : NARROW_EM;
    }
    if (lines + Math.ceil(ems / lineEms) > maxLines) return true;
  }
  return lines + Math.max(1, Math.ceil(ems / lineEms)) > maxLines;
}
