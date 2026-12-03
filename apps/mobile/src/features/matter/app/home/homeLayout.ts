import type { BottomNavMetrics } from "../navigation/bottomNavLayout";

/** Home's composer floats this far in from the screen edges, as in the reference. */
export const HOME_COMPOSER_MARGIN = 15;
const COMPOSER_OVER_NAV = 12;
const COMPOSER_OVER_KEYBOARD = 8;

/** Where the composer's bottom rests with the keyboard down: just above the nav. */
export function homeComposerRestBottom(nav: BottomNavMetrics | null, bottomInset: number): number {
  return nav ? nav.bottom + nav.height + COMPOSER_OVER_NAV : Math.max(bottomInset, 16) + 8;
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
