import { IOS_NAV_BAR_HEIGHT } from "../../../../lib/layoutMetrics";

export const TITLE_HEIGHT = 44;

export function railTitleTop(barInset: number) {
  return Math.max(14, barInset - IOS_NAV_BAR_HEIGHT);
}

/** The vertical status bar can report no top inset even with a floating title over the list. */
export function chatTopClearance(
  barInset: number,
  title:
    | { readonly kind: "rail"; readonly height: number }
    | { readonly kind: "bot"; readonly top: number; readonly height: number | null }
    | null,
) {
  if (!title) return barInset;
  const top = title.kind === "rail" ? railTitleTop(barInset) : title.top;
  // Two default text lines (22 + 16) plus the bot capsule's 8pt insets before first layout.
  return Math.max(barInset, top + Math.max(TITLE_HEIGHT, title.height ?? 54));
}

const TOP_EDGE_BLUR_TAIL = 20;

export function resolveChatHeaderEdgeHeight(barHeight: number): number {
  if (!Number.isFinite(barHeight) || barHeight <= 0) return 0;
  return Math.round(barHeight + TOP_EDGE_BLUR_TAIL);
}

// The header already includes any status bar. Fade over the whole edge, even on a side rail.
export function chatHeaderEdgeFallbackGradient(rgb: string): string {
  const stops = [
    `rgba(${rgb}, 0.92) 0%`,
    `rgba(${rgb}, 0.68) 25%`,
    `rgba(${rgb}, 0.34) 52%`,
    `rgba(${rgb}, 0.10) 78%`,
    `rgba(${rgb}, 0) 100%`,
  ];
  return `linear-gradient(to bottom, ${stops.join(", ")})`;
}
