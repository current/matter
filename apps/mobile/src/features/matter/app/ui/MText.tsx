import type { ReactNode } from "react";
import { StyleSheet, Text, type TextProps, type TextStyle } from "react-native";

import { interfaceFontFamily } from "@t3tools/client-runtime/matter/interface-font";
import { useInterfaceFont } from "./interfaceFontStore";
import { useLargeText } from "./largeText";
import { withSoftHyphens } from "./softHyphens";
import { TEXT_STEPS, type MatterTextVariant } from "./textSteps";
import { MatterColors, type MatterColorName } from "./tokens";

export type { MatterTextVariant };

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
  sectionHeader: "secondaryLabel",
  groupLabel: "secondaryLabel",
};

/** Words named orange or green take that state's ink: UIKit's are 2.2:1 on white, a mark's color. */
const WORD_COLOR: Partial<Record<MatterColorName, MatterColorName>> = {
  green: "runningInk",
  orange: "needsInk",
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
      : interfaceFontFamily(font, flat?.fontWeight ?? weight ?? TEXT_STEPS[variant].fontWeight);
  return (
    <Text
      dynamicTypeRamp={RAMP[variant]}
      {...props}
      style={[
        TEXT_STEPS[variant],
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
