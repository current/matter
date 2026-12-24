import {
  mergeStatusTextTail,
  planStatusTextChange,
  STATUS_TEXT_MOTION,
  statusSweepMs,
  statusTextGlide,
  statusTextPartText,
  statusTextWords,
  type StatusTextGlide,
  type StatusTextPart,
} from "@t3tools/client-runtime/matter/status-text";

/** Words drawn at a fixed place in the line. `width` is set only where they end in an ellipsis. */
export interface StatusTextRun {
  readonly text: string;
  readonly left: number;
  readonly width: number | null;
}

export interface StatusTextChange {
  readonly held: ReadonlyArray<
    StatusTextRun & { readonly movePx: number; readonly glide: StatusTextGlide | null }
  >;
  readonly was: ReadonlyArray<StatusTextRun>;
  readonly now: ReadonlyArray<StatusTextRun>;
  /** The front's travel along the line, and how long it takes. */
  readonly from: number;
  readonly to: number;
  readonly sweepMs: number;
  /** How wide each phrase stands, cut to the line. */
  readonly phrases: { readonly was: number; readonly now: number };
  /** When the sweep and every glide have ended. */
  readonly totalMs: number;
}

/** What `layoutStatusTextChange` needs measured, in one flat list of single-line texts. */
export function statusTextMeasures(from: string, to: string): ReadonlyArray<string> {
  return ["…", "n n", "nn", ...prefixes(statusTextWords(from)), ...prefixes(statusTextWords(to))];
}

// Whole prefixes, not lone words: each text's size rounds to a pixel, and lone words would add
// those roundings up along the line.
function prefixes(words: ReadonlyArray<string>) {
  return words.map((_, index) => words.slice(0, index + 1).join(" "));
}

/**
 * Where every word of a change stands, in a line `lineWidth` wide. `widths` answers
 * `statusTextMeasures(from, to)` in order.
 */
export function layoutStatusTextChange(
  from: string,
  to: string,
  widths: ReadonlyArray<number>,
  lineWidth: number,
): StatusTextChange {
  const oldWords = statusTextWords(from);
  const newWords = statusTextWords(to);
  const ellipsis = widths[0]!;
  const space = widths[1]! - widths[2]!;
  const oldRights = widths.slice(3, 3 + oldWords.length);
  const newRights = widths.slice(3 + oldWords.length);
  const leftOf = (rights: ReadonlyArray<number>, index: number) =>
    index === 0 ? 0 : rights[index - 1]! + space;
  // The first word the line has no whole room for, once the ellipsis has taken its own.
  const cutOf = (rights: ReadonlyArray<number>) =>
    rights.at(-1)! > lineWidth + 0.5
      ? rights.findIndex((right) => right > lineWidth - ellipsis)
      : -1;
  const oldCut = cutOf(oldRights);
  const newCut = cutOf(newRights);

  let parts = planStatusTextChange(oldWords, newWords);
  const cut = parts.findIndex(
    (part) => (oldCut >= 0 && part.oldEnd > oldCut) || (newCut >= 0 && part.newEnd > newCut),
  );
  if (cut >= 0) parts = mergeStatusTextTail(parts, cut);

  let start = Infinity;
  let end = -Infinity;
  const run = (
    words: ReadonlyArray<string>,
    rights: ReadonlyArray<number>,
    first: number,
    last: number,
  ): StatusTextRun => {
    const left = leftOf(rights, first);
    const right = Math.min(rights[last - 1]!, lineWidth);
    start = Math.min(start, left);
    end = Math.max(end, right);
    return {
      text: statusTextPartText(words, first, last).trimEnd(),
      left,
      width: rights[last - 1]! > lineWidth + 0.5 ? Math.max(0, lineWidth - left) : null,
    };
  };
  const was: StatusTextRun[] = [];
  const now: StatusTextRun[] = [];
  const held: StatusTextPart[] = [];
  for (const part of parts) {
    if (part.kind === "held") held.push(part);
    else {
      if (part.oldEnd > part.oldStart) {
        was.push(run(oldWords, oldRights, part.oldStart, part.oldEnd));
      }
      if (part.newEnd > part.newStart) {
        now.push(run(newWords, newRights, part.newStart, part.newEnd));
      }
    }
  }
  const { leadPx, tailPx } = STATUS_TEXT_MOTION.sweep;
  const sweepMs = statusSweepMs(end - start);
  const glides = held.map((part) => {
    const left = leftOf(newRights, part.newStart);
    const movePx = left - leftOf(oldRights, part.oldStart);
    const glide = statusTextGlide(movePx, sweepMs);
    return { text: newWords[part.newStart]!, left, width: null, movePx, glide };
  });
  const phrases = {
    was: Math.min(oldRights.at(-1)!, lineWidth),
    now: Math.min(newRights.at(-1)!, lineWidth),
  };
  const trail = statusTextGlide(phrases.now - phrases.was, sweepMs);
  return {
    held: glides,
    was,
    now,
    from: start - leadPx,
    to: end + tailPx,
    sweepMs,
    phrases,
    totalMs: Math.max(
      sweepMs,
      // What follows the phrase glides as a held word does.
      trail ? trail.delayMs + trail.ms : 0,
      ...glides.map(({ glide }) => (glide ? glide.delayMs + glide.ms : 0)),
    ),
  };
}
