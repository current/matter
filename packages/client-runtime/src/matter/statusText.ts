/**
 * How a live status phrase changes in place ("Reading a.ts" to "Reading b.mjs"): words both
 * phrases share hold and glide, and one front sweeps the changed words in reading order. Web and
 * iOS draw it themselves; the matching and the numbers live here so both move alike.
 */

type Bezier = readonly [number, number, number, number];

export const STATUS_TEXT_MOTION = {
  /** The front that wipes the old words away and reveals the new ones behind a glint. */
  sweep: {
    minMs: 600,
    maxMs: 950,
    baseMs: 460,
    msPerPx: 4.2,
    easing: [0.3, 0.1, 0.6, 1] as Bezier,
    /** The soft edge between the old word and the new one. */
    edgePx: 28,
    /** The bright band that trails the front, soft edge included. */
    glintPx: 64,
    /** The front starts this far before the changed span and ends this far past it. */
    leadPx: 4,
    tailPx: 66,
  },
  /** A held word making room for a longer phrase moves at once. */
  open: { ms: 480, easing: [0.23, 1, 0.32, 1] as Bezier },
  /** A held word closing up waits until the front has cleared the old word. */
  close: { ms: 520, easing: [0.45, 0, 0.15, 1] as Bezier, delayOfSweep: 0.5 },
  /**
   * A live phrase stays this long once its change has ended. Phrases that come and go meanwhile are
   * never shown; one that is no longer live (done, failed, needs you) waits for nothing.
   */
  holdMs: 2000,
  /** Rows that change together start this far apart, in waves no longer than `spanMs`. */
  stagger: { stepMs: 70, spanMs: 490 },
  /** Reduced motion: the phrases cross-fade and nothing sweeps or glides. */
  reducedFadeMs: 120,
  /** A held word that moves less than this stays put. */
  minGlidePx: 0.5,
} as const;

// Hebrew through Arabic Extended-A, and their presentation forms.
const RIGHT_TO_LEFT = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufeff]/;

/**
 * The units a phrase changes by: its space-separated words. A phrase with no spaces (Japanese,
 * Chinese) or with right-to-left text is one unit, so it changes as a whole.
 */
export function statusTextWords(text: string): ReadonlyArray<string> {
  return RIGHT_TO_LEFT.test(text) ? [text] : text.trim().split(/\s+/);
}

/** One piece of a phrase change, as index ranges into the old and new words. */
export interface StatusTextPart {
  /** `held`: the same word in both phrases. `changed`: old words that give way to new ones. */
  readonly kind: "held" | "changed";
  readonly oldStart: number;
  readonly oldEnd: number;
  readonly newStart: number;
  readonly newEnd: number;
}

/**
 * The parts of a change, in reading order: the longest run of shared words holds, and each gap
 * between them is one changed part (either side of which may be empty).
 */
export function planStatusTextChange(
  oldWords: ReadonlyArray<string>,
  newWords: ReadonlyArray<string>,
): ReadonlyArray<StatusTextPart> {
  const rows = oldWords.length;
  const columns = newWords.length;
  const shared = Array.from({ length: rows + 1 }, () => new Array<number>(columns + 1).fill(0));
  for (let i = rows - 1; i >= 0; i--) {
    for (let j = columns - 1; j >= 0; j--) {
      shared[i]![j] =
        oldWords[i] === newWords[j]
          ? shared[i + 1]![j + 1]! + 1
          : Math.max(shared[i + 1]![j]!, shared[i]![j + 1]!);
    }
  }
  const parts: StatusTextPart[] = [];
  let oldAt = 0;
  let newAt = 0;
  const change = (oldEnd: number, newEnd: number) => {
    if (oldEnd > oldAt || newEnd > newAt) {
      parts.push({ kind: "changed", oldStart: oldAt, oldEnd, newStart: newAt, newEnd });
    }
  };
  for (let i = 0, j = 0; i < rows && j < columns;) {
    if (oldWords[i] === newWords[j]) {
      change(i, j);
      parts.push({ kind: "held", oldStart: i, oldEnd: i + 1, newStart: j, newEnd: j + 1 });
      oldAt = ++i;
      newAt = ++j;
    } else if (shared[i + 1]![j]! >= shared[i]![j + 1]!) i++;
    else j++;
  }
  change(rows, columns);
  return parts;
}

/**
 * The same change with everything from part `index` on as one changed part: where a phrase is cut
 * off (an ellipsis), the words from the cut on change together.
 */
export function mergeStatusTextTail(
  parts: ReadonlyArray<StatusTextPart>,
  index: number,
): ReadonlyArray<StatusTextPart> {
  const first = parts[index];
  const last = parts.at(-1);
  if (!first || !last) return parts;
  return [
    ...parts.slice(0, index),
    {
      kind: "changed",
      oldStart: first.oldStart,
      oldEnd: last.oldEnd,
      newStart: first.newStart,
      newEnd: last.newEnd,
    },
  ];
}

/** The words of a part as text, with the space that follows them unless they end the phrase. */
export function statusTextPartText(
  words: ReadonlyArray<string>,
  start: number,
  end: number,
): string {
  if (end <= start) return "";
  return words.slice(start, end).join(" ") + (end < words.length ? " " : "");
}

/** How long the front takes to cross a changed span of this width. */
export function statusSweepMs(spanPx: number): number {
  const { minMs, maxMs, baseMs, msPerPx } = STATUS_TEXT_MOTION.sweep;
  return Math.max(minMs, Math.min(maxMs, baseMs + Math.max(0, spanPx) * msPerPx));
}

let lastStart = -Infinity;

/** How long a change that is ready at `nowMs` waits, so that neighbouring rows never sweep in step. */
export function statusTextStaggerMs(nowMs: number): number {
  const { stepMs, spanMs } = STATUS_TEXT_MOTION.stagger;
  const wait = Math.max(0, lastStart + stepMs - nowMs);
  const delayMs = wait > spanMs ? 0 : wait;
  lastStart = nowMs + delayMs;
  return delayMs;
}

export interface StatusTextGlide {
  readonly ms: number;
  readonly delayMs: number;
  readonly easing: Bezier;
}

/**
 * How a held word (or whatever follows the phrase) glides `movePx` to its new place; null when it
 * stays. `anchor` is the edge the phrase keeps: moving away from it makes room, toward it closes up.
 */
export function statusTextGlide(
  movePx: number,
  sweepMs: number,
  anchor: "start" | "end" = "start",
): StatusTextGlide | null {
  if (Math.abs(movePx) < STATUS_TEXT_MOTION.minGlidePx) return null;
  const { open, close } = STATUS_TEXT_MOTION;
  const opens = anchor === "start" ? movePx > 0 : movePx < 0;
  return opens
    ? { ms: open.ms, delayMs: 0, easing: open.easing }
    : { ms: close.ms, delayMs: sweepMs * close.delayOfSweep, easing: close.easing };
}
