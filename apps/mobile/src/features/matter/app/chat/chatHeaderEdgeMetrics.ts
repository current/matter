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

/** Progressive feathering reach below the bar/pill bottom, matching Grok Bot (~36-39pt). */
export const TOP_EDGE_BLUR_TAIL = 36;

/** Max vertical span of the progressive falloff zone (44pt pill + 36pt feathering tail). */
const MAX_FALLOFF_SPAN = 80;

/** Total height of the top progressive edge blur for a header bar of `barHeight` pt. */
export function resolveChatHeaderEdgeHeight(barHeight: number): number {
  if (!Number.isFinite(barHeight) || barHeight <= 0) return 0;
  return Math.round(barHeight + TOP_EDGE_BLUR_TAIL);
}

/** Smooth ground-color gradient fallback (Android, older native binaries, and tests). */
export function chatHeaderEdgeFallbackGradient(rgb: string, totalHeight: number): string {
  const ramp = Math.min(totalHeight, MAX_FALLOFF_SPAN);
  const plateau = Math.max(0, totalHeight - ramp);
  const p = (plateau / totalHeight) * 100;
  const r = (ramp / totalHeight) * 100;
  const pct = (value: number) => `${Math.round(value * 10) / 10}%`;
  const stops = [
    ...(p > 0.1
      ? [`rgba(${rgb}, 0.96) 0%`, `rgba(${rgb}, 0.92) ${pct(p)}`]
      : [`rgba(${rgb}, 0.96) 0%`]),
    `rgba(${rgb}, 0.78) ${pct(p + r * 0.25)}`,
    `rgba(${rgb}, 0.46) ${pct(p + r * 0.5)}`,
    `rgba(${rgb}, 0.16) ${pct(p + r * 0.75)}`,
    `rgba(${rgb}, 0) 100%`,
  ];
  return `linear-gradient(to bottom, ${stops.join(", ")})`;
}
