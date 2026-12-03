const COMPOSER_OVER_KEYBOARD = 8;

/**
 * Where the composer's bottom rests with the keyboard down. Sleeve's sits 26pt up on a 34pt safe
 * area, clear of the home indicator without leaving a band under it.
 */
export function homeComposerRestBottom(bottomInset: number): number {
  return Math.max(16, bottomInset - 8);
}

/** How far the composer rises so it rides the keyboard instead of hiding under it. */
export function homeComposerLift(keyboardHeight: number, restBottom: number): number {
  "worklet";
  return Math.max(0, keyboardHeight + COMPOSER_OVER_KEYBOARD - restBottom);
}

/**
 * The display's corner radius, so the page's leading corners match the screen as it slides.
 * UIKit keeps it private; the safe area's top identifies the hardware family closely enough.
 */
export function displayCornerRadius(topInset: number, isPad: boolean): number {
  if (isPad) return 18;
  if (topInset >= 62) return 62;
  if (topInset >= 59) return 55;
  if (topInset >= 47) return 47;
  if (topInset >= 44) return 39;
  return 0;
}
