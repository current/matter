import type { TextStyle } from "react-native";

/**
 * Apple's text styles at the default content size; each scales with the user's text size. The named
 * steps under them are the Mac's hierarchy at a phone's sizes: weight belongs to what is unread or
 * leads a card, labels and states are medium, and line two is regular in the secondary ink.
 */
export const TEXT_STEPS = {
  largeTitle: { fontSize: 34, lineHeight: 41, fontWeight: "700", letterSpacing: 0.4 },
  title1: { fontSize: 28, lineHeight: 34, fontWeight: "700", letterSpacing: 0.38 },
  title2: { fontSize: 22, lineHeight: 28, fontWeight: "700", letterSpacing: -0.26 },
  title3: { fontSize: 20, lineHeight: 25, fontWeight: "600", letterSpacing: -0.45 },
  headline: { fontSize: 17, lineHeight: 22, fontWeight: "600", letterSpacing: -0.43 },
  body: { fontSize: 17, lineHeight: 22, fontWeight: "400", letterSpacing: -0.43 },
  callout: { fontSize: 16, lineHeight: 21, fontWeight: "400", letterSpacing: -0.31 },
  subheadline: { fontSize: 15, lineHeight: 20, fontWeight: "400", letterSpacing: -0.23 },
  footnote: { fontSize: 13, lineHeight: 18, fontWeight: "400", letterSpacing: -0.08 },
  caption1: { fontSize: 12, lineHeight: 16, fontWeight: "400", letterSpacing: 0 },
  caption2: { fontSize: 11, lineHeight: 13, fontWeight: "400", letterSpacing: 0.06 },
  /** A row's title; an unread one takes weight 600 and nothing else does. */
  rowTitle: { fontSize: 17, lineHeight: 22, fontWeight: "400", letterSpacing: -0.43 },
  /** A row's line two. */
  rowDetail: { fontSize: 15, lineHeight: 20, fontWeight: "400", letterSpacing: -0.23 },
  /** The word for a state, in its tone's ink. */
  rowState: { fontSize: 13, lineHeight: 18, fontWeight: "500", letterSpacing: -0.08 },
  /** An age, a duration or a count at a row's edge. */
  rowTime: { fontSize: 13, lineHeight: 18, fontWeight: "400", fontVariant: ["tabular-nums"] },
  /** The header over a grouped section. */
  sectionHeader: { fontSize: 15, lineHeight: 20, fontWeight: "600", letterSpacing: -0.23 },
  /** The quiet label over a run of rows in a list or the sidebar. */
  groupLabel: { fontSize: 13, lineHeight: 18, fontWeight: "500", letterSpacing: -0.08 },
  /** The title that leads a card. */
  cardTitle: { fontSize: 17, lineHeight: 22, fontWeight: "600", letterSpacing: -0.43 },
} as const satisfies Record<string, TextStyle>;

export type MatterTextVariant = keyof typeof TEXT_STEPS;

/** A step's size at the default content size. */
export function textStepSize(variant: MatterTextVariant): number {
  return TEXT_STEPS[variant].fontSize;
}

/** The SF Symbol weight that stands level with a step's words. */
export function textStepWeight(variant: MatterTextVariant): "regular" | "medium" | "semibold" {
  const weight = TEXT_STEPS[variant].fontWeight;
  return weight === "400" ? "regular" : weight === "500" ? "medium" : "semibold";
}
