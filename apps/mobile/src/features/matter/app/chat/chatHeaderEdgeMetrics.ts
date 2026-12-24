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
  // The 40pt capsule shares the bar with 44pt controls.
  return Math.max(barInset, top + Math.max(TITLE_HEIGHT, title.height ?? TITLE_HEIGHT));
}

const TOP_EDGE_BLUR_TAIL = 20;

export function resolveChatHeaderEdgeHeight(barHeight: number): number {
  if (!Number.isFinite(barHeight) || barHeight <= 0) return 0;
  return Math.round(barHeight + TOP_EDGE_BLUR_TAIL);
}

// The header already includes any status bar. Fade over the whole edge, even on a side rail.
export function chatHeaderEdgeFallbackGradient(rgb: string, appearance: "light" | "dark"): string {
  const light = appearance === "light";
  const stops = [
    `rgba(${rgb}, ${light ? 0.76 : 0.92}) 0%`,
    `rgba(${rgb}, ${light ? 0.55 : 0.68}) 25%`,
    `rgba(${rgb}, ${light ? 0.27 : 0.34}) 52%`,
    `rgba(${rgb}, ${light ? 0.08 : 0.1}) 78%`,
    `rgba(${rgb}, 0) 100%`,
  ];
  return `linear-gradient(to bottom, ${stops.join(", ")})`;
}

/**
 * The page's colour over the words behind a bar's own title and subtitle, which no glass separates
 * from the chat. It holds to the foot of the subtitle and is gone where the edge ends. `whole` hides
 * the words by itself, where no blur lies under it.
 */
export function chatHeaderTitleVeil(rgb: string, barHeight: number, whole = false): string {
  const stops = [
    `rgba(${rgb}, ${whole ? 1 : 0.95}) 0px`,
    `rgba(${rgb}, ${whole ? 1 : 0.93}) ${barHeight - 12}px`,
    `rgba(${rgb}, 0.7) ${barHeight - 3}px`,
    `rgba(${rgb}, 0.22) ${barHeight + 8}px`,
    `rgba(${rgb}, 0) ${barHeight + TOP_EDGE_BLUR_TAIL}px`,
  ];
  return `linear-gradient(to bottom, ${stops.join(", ")})`;
}
