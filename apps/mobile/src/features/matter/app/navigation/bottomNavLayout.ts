import { layoutMarginForWidth } from "../ui/metrics";

/**
 * The floating nav's geometry, measured from the Dockside reference: a 269 × 63pt capsule whose
 * selection pill (95.7 × 53) sits 5pt inside it, icons 82.7pt apart, the capsule 19pt above the
 * bottom edge. Larger text grows the icons up to 1.5× and the capsule with them.
 */
export interface BottomNavMetrics {
  readonly count: number;
  readonly width: number;
  readonly height: number;
  readonly inset: number;
  readonly pillWidth: number;
  readonly pillHeight: number;
  /** Distance between neighbouring slots' centres. */
  readonly spacing: number;
  readonly iconSize: number;
  /** The capsule's distance from the bottom of the screen. */
  readonly bottom: number;
  /** How much of the screen's bottom the nav takes, for content to end above. */
  readonly reserved: number;
}

const ICON = 27;
const INSET = 5;
const PILL_HEIGHT = 53;
const PILL_OVER_SPACING = 13;
const CONTENT_GAP = 8;

export function bottomNavMetrics(input: {
  readonly count: number;
  readonly fontScale: number;
  readonly availableWidth: number;
  readonly bottomInset: number;
}): BottomNavMetrics {
  const count = Math.max(1, input.count);
  const scale = Math.min(1.5, Math.max(1, input.fontScale));
  const iconSize = Math.floor(ICON * scale);
  const pillHeight = Math.round((PILL_HEIGHT + (iconSize - ICON) * 1.4) * 2) / 2;
  const height = pillHeight + INSET * 2;
  // Four slots tighten a little so the capsule stays clear of the screen edges.
  const baseSpacing = (count > 3 ? 80 : 82.7) * (1 + (scale - 1) * 0.5);
  const widthFor = (spacing: number) =>
    INSET * 2 + spacing + PILL_OVER_SPACING + (count - 1) * spacing;
  // At its widest the capsule shares the composer's edges: the screen's layout margins.
  const maxWidth = input.availableWidth - layoutMarginForWidth(input.availableWidth) * 2;
  const spacing =
    widthFor(baseSpacing) <= maxWidth
      ? baseSpacing
      : (maxWidth - INSET * 2 - PILL_OVER_SPACING) / count;
  const bottom = Math.max(16, input.bottomInset - 15);
  return {
    count,
    width: widthFor(spacing),
    height,
    inset: INSET,
    pillWidth: spacing + PILL_OVER_SPACING,
    pillHeight,
    spacing,
    iconSize,
    bottom,
    reserved: bottom + height + CONTENT_GAP,
  };
}

/** Where the slots start inside the capsule; each slot is `spacing` wide. */
export function bottomNavSlotStart(metrics: BottomNavMetrics): number {
  return (metrics.width - metrics.count * metrics.spacing) / 2;
}

/** The pill's left edge inside the capsule, centred on a slot. */
export function bottomNavPillOffset(metrics: BottomNavMetrics, index: number): number {
  return (
    bottomNavSlotStart(metrics) +
    index * metrics.spacing +
    (metrics.spacing - metrics.pillWidth) / 2
  );
}
