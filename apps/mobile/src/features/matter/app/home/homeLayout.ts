// ComposerCard's gap above the keys.
const KEYBOARD_GAP = 8;

// Room between the composer and the nav beyond the nav's own gap, so the card's shadow and the
// nav's glass don't touch.
const TABS_CLEARANCE = 6;

/** The dock spans the visible page plus the margin it borrows from the Duo's vertical bar. */
export function composerDockFrame(visible: number | undefined, left: number, right: number) {
  "worklet";
  return {
    left: -left,
    right: -right,
    // "auto", never undefined: Reanimated leaves the last width on the view, so a fold kept it.
    width: visible === undefined ? ("auto" as const) : Math.max(0, visible + left + right),
  };
}

/** How far the composer rises off the bottom edge to rest above the Tab Bar's nav. */
export function homeComposerTabsLift(navReserved: number, restPadding: number): number {
  if (navReserved <= 0) return 0;
  return Math.max(0, navReserved + TABS_CLEARANCE - restPadding);
}

/**
 * How far the composer's top rises from its rest as the keyboard comes up: the dock rides the
 * keyboard less the safe area, the card's padding grows to its keyboard gap, and a lift onto the
 * nav gives way as the nav sinks.
 */
export function homeComposerRise(
  keyboardHeight: number,
  progress: number,
  restPadding: number,
  tabsLift: number,
): number {
  "worklet";
  return Math.max(0, keyboardHeight + (KEYBOARD_GAP - restPadding - tabsLift) * progress);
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
