/** The page's padding above and below the form (`MGroupedScreen`), and an error's air over the keys. */
const FORM_TOP = 8;
const FORM_BOTTOM = 24;
const ERROR_GAP = 12;

/**
 * How far the list scrolls to show an error. All in points: the error's foot and the first thing to
 * fix from the form's top, the form's height, and the window's height, the bar's foot and the keyboard's top from the
 * list's own top edge. Null rests the list at its start.
 */
export function errorOffset(input: {
  readonly errorFoot: number;
  readonly firstTop: number;
  readonly formHeight: number;
  readonly windowHeight: number;
  readonly barFoot: number;
  readonly keysTop: number;
}): number | null {
  const offset = Math.min(
    // The error just above the middle, so the rows it is about show above it, or higher where the
    // keys come up past that,
    Math.max(
      input.errorFoot - input.windowHeight * 0.45,
      input.errorFoot + FORM_TOP + ERROR_GAP - input.keysTop,
    ),
    // and never so far down that the field itself is under the bar.
    input.firstTop - input.barFoot - 16,
    // nor past the form's end.
    FORM_TOP + input.formHeight + FORM_BOTTOM - input.keysTop,
  );
  // At rest the start sits under the bar's foot, at an offset of minus that.
  const atRest = input.errorFoot + FORM_TOP + ERROR_GAP + input.barFoot;
  if (offset > 0) return offset;
  return atRest <= input.keysTop ? null : 0;
}
