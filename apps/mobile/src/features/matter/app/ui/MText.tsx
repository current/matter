import type { ReactNode } from "react";
import { StyleSheet, Text, type TextProps, type TextStyle } from "react-native";

import { interfaceFontFamily } from "@t3tools/client-runtime/matter/interface-font";
import { useInterfaceFont } from "./interfaceFontStore";
import { useLargeText } from "./largeText";
import { withSoftHyphens } from "./softHyphens";
import { MatterColors, type MatterColorName } from "./tokens";

/**
 * Apple's text styles at the default content size; each scales with the user's text size. The named
 * steps under them are the Mac's hierarchy at a phone's sizes: weight belongs to what is unread or
 * leads a card, labels and states are medium, and line two is regular in the secondary ink.
 */
const VARIANTS = {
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
  /** The title over a grouped section, in the label's ink as the Mac's settings groups are. */
  sectionHeader: { fontSize: 15, lineHeight: 20, fontWeight: "600", letterSpacing: -0.23 },
  /** The quiet label over a run of rows in a list or the sidebar. */
  groupLabel: { fontSize: 13, lineHeight: 18, fontWeight: "500", letterSpacing: -0.08 },
  /** The title that leads a card. */
  cardTitle: { fontSize: 17, lineHeight: 22, fontWeight: "600", letterSpacing: -0.43 },
} as const satisfies Record<string, TextStyle>;

export type MatterTextVariant = keyof typeof VARIANTS;

const RAMP: Record<MatterTextVariant, NonNullable<TextProps["dynamicTypeRamp"]>> = {
  largeTitle: "largeTitle",
  title1: "title1",
  title2: "title2",
  title3: "title3",
  headline: "headline",
  body: "body",
  callout: "callout",
  subheadline: "subheadline",
  footnote: "footnote",
  caption1: "caption1",
  caption2: "caption2",
  rowTitle: "body",
  rowDetail: "subheadline",
  rowState: "footnote",
  rowTime: "footnote",
  sectionHeader: "subheadline",
  groupLabel: "footnote",
  cardTitle: "headline",
};

/** The steps that aren't in the label's ink unless asked. */
const VARIANT_COLOR: Partial<Record<MatterTextVariant, MatterColorName>> = {
  rowDetail: "secondaryLabel",
  rowState: "secondaryLabel",
  rowTime: "secondaryLabel",
  groupLabel: "secondaryLabel",
};

/** Words named by a state color take that state's ink: the mark is too light to read. */
const WORD_COLOR: Partial<Record<MatterColorName, MatterColorName>> = {
  green: "runningInk",
  orange: "needsInk",
  red: "errorInk",
};

export interface MTextProps extends TextProps {
  readonly variant?: MatterTextVariant;
  readonly color?: MatterColorName;
  readonly weight?: TextStyle["fontWeight"];
  readonly align?: TextStyle["textAlign"];
  readonly tabular?: boolean;
}

const hyphenated = (children: ReactNode): ReactNode =>
  typeof children === "string"
    ? withSoftHyphens(children)
    : Array.isArray(children)
      ? children.map((child: ReactNode) =>
          typeof child === "string" ? withSoftHyphens(child) : child,
        )
      : children;

/**
 * Text in one of Apple's Dynamic Type styles, in a semantic color, set in this device's interface
 * font unless the style names its own family (code keeps its monospace face).
 */
export function MText({
  variant = "body",
  color = VARIANT_COLOR[variant] ?? "label",
  weight,
  align,
  tabular,
  style,
  children,
  ...props
}: MTextProps) {
  const font = useInterfaceFont();
  const large = useLargeText();
  const flat = font === "system" ? undefined : StyleSheet.flatten(style);
  const family =
    font === "system" || flat?.fontFamily !== undefined
      ? undefined
      : interfaceFontFamily(font, flat?.fontWeight ?? weight ?? VARIANTS[variant].fontWeight);
  return (
    <Text
      dynamicTypeRamp={RAMP[variant]}
      {...props}
      style={[
        VARIANTS[variant],
        { color: MatterColors[WORD_COLOR[color] ?? color] },
        weight === undefined ? null : { fontWeight: weight },
        align === undefined ? null : { textAlign: align },
        tabular ? { fontVariant: ["tabular-nums"] } : null,
        style,
        // Apple's tracking is tuned for SF; the bundled faces keep their own spacing.
        family === undefined
          ? null
          : { fontFamily: family, letterSpacing: flat?.letterSpacing ?? 0 },
      ]}
    >
      {large && props.selectable !== true ? hyphenated(children) : children}
    </Text>
  );
}
