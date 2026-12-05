import { Text, type TextProps, type TextStyle } from "react-native";

import { MatterColors, type MatterColorName } from "./tokens";

/** Apple's text styles at the default content size; each scales with the user's text size. */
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
};

export interface MTextProps extends TextProps {
  readonly variant?: MatterTextVariant;
  readonly color?: MatterColorName;
  readonly weight?: TextStyle["fontWeight"];
  readonly align?: TextStyle["textAlign"];
  readonly tabular?: boolean;
}

/** Text in one of Apple's Dynamic Type styles, in a semantic color. */
export function MText({
  variant = "body",
  color = "label",
  weight,
  align,
  tabular,
  style,
  ...props
}: MTextProps) {
  return (
    <Text
      dynamicTypeRamp={RAMP[variant]}
      {...props}
      style={[
        VARIANTS[variant],
        { color: MatterColors[color] },
        weight === undefined ? null : { fontWeight: weight },
        align === undefined ? null : { textAlign: align },
        tabular ? { fontVariant: ["tabular-nums"] } : null,
        style,
      ]}
    />
  );
}
