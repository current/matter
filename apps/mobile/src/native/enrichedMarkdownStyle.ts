import type { MarkdownStyle } from "react-native-enriched-markdown";

import { themeColorContrastRatio, themeColorWithAlpha } from "../lib/mobileTheme";
import type { NativeMarkdownTextStyle } from "./SelectableMarkdownText.types";

/**
 * A link chip's box. The library makes a pill as tall as its font's line plus the vertical
 * padding, and a line grows to fit it, so any vertical padding makes a chip's line taller than its
 * neighbours. Chips draw no fill or border, so the padding showed nowhere but in that gap.
 */
export const ENRICHED_LINK_PILL = {
  borderColor: "transparent",
  borderWidth: 0,
  borderRadius: 6,
  paddingHorizontal: 5,
  paddingVertical: 0,
} as const;

/**
 * Task-list checkboxes. The library draws the unchecked box in `borderColor`; in the text's own
 * ink it reads as a typed "☐", so it takes a lighter tone of it, like a control's outline.
 */
export function enrichedTaskListStyle(
  style: Pick<NativeMarkdownTextStyle, "color" | "linkColor">,
): NonNullable<MarkdownStyle["taskList"]> {
  const onAccent = (ink: string) => themeColorContrastRatio(ink, style.linkColor);
  return {
    checkedColor: style.linkColor,
    checkmarkColor: onAccent("#000000") > onAccent("#FFFFFF") ? "#000000" : "#FFFFFF",
    checkedTextColor: style.color,
    borderColor: themeColorWithAlpha(style.color, 0.45),
    checkboxBorderRadius: 4,
    checkedStrikethrough: false,
  };
}
