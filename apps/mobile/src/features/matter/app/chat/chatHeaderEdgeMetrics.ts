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
 * The page's colour over the chat behind a bar: whole down to the bar's foot, then gone within a
 * line. Any less shows a dark bubble as a grey block with faint words in it.
 */
export function chatHeaderTitleVeil(rgb: string, barHeight: number): string {
  const stops = [
    `rgba(${rgb}, 1) ${barHeight}px`,
    `rgba(${rgb}, 0.86) ${barHeight + 4}px`,
    `rgba(${rgb}, 0.5) ${barHeight + 8}px`,
    `rgba(${rgb}, 0.14) ${barHeight + 12}px`,
    `rgba(${rgb}, 0) ${barHeight + 16}px`,
  ];
  return `linear-gradient(to bottom, ${stops.join(", ")})`;
}
