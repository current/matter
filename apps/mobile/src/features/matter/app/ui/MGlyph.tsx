import { memo } from "react";
import type { ColorValue } from "react-native";
import Svg, { Path } from "react-native-svg";

import { matterSymbol, type MatterGlyphName } from "./matterGlyphs";
import { MSymbol } from "./MSymbol";
import { textStepSize, textStepWeight, type MatterTextVariant } from "./textSteps";
import { MatterColors, useMatterGlyphScale, type MatterColorName } from "./tokens";

type GlyphWeight = "regular" | "medium" | "semibold";

/** SF Symbols has no robot. Hugeicons' robot-01 (MIT), the Mac's glyph for a bot. */
const ROBOT =
  "M12 4V2m0 20c3.598 0 5.982-.809 7.517-2.427c.335-.353.483-.836.483-1.323A2.25 2.25 0 0 0 17.75 16H6.25A2.25 2.25 0 0 0 4 18.25c0 .487.148.97.483 1.323C6.018 21.191 8.403 22 12 22m3.25-13.5H15m.5 0a.5.5 0 1 1-1 0a.5.5 0 0 1 1 0m-6.25 0H9m.5 0a.5.5 0 1 1-1 0a.5.5 0 0 1 1 0M8.462 4h7.077c.894 0 1.342 0 1.705.113a2.5 2.5 0 0 1 1.643 1.643c.113.364.113.81.113 1.706c0 1.431 0 2.147-.181 2.728a4 4 0 0 1-2.629 2.629c-.581.181-1.297.181-2.729.181H10.54c-1.432 0-2.148 0-2.729-.181a4 4 0 0 1-2.629-2.629C5 9.609 5 8.893 5 7.462c0-.895 0-1.342.113-1.706a2.5 2.5 0 0 1 1.643-1.643C7.12 4 7.566 4 8.462 4";
const ROBOT_LINE = { regular: 1.9, medium: 2.2, semibold: 2.5 } as const;

/**
 * The glyph for a thing. `beside` takes the size and weight of the text step it stands next to and
 * grows with it; `size` is a fixed size in points. VoiceOver reads the control it marks, never it.
 */
export const MGlyph = memo(function MGlyph(props: {
  readonly name: MatterGlyphName;
  readonly beside?: MatterTextVariant;
  readonly size?: number;
  readonly color?: MatterColorName;
  /** A literal color (the theme tint) instead of a semantic one. */
  readonly tintColor?: ColorValue;
  readonly weight?: GlyphWeight;
}) {
  const scale = useMatterGlyphScale();
  const { beside } = props;
  const size = props.size ?? (beside ? Math.round(textStepSize(beside) * scale) : 17);
  const weight = props.weight ?? (beside ? textStepWeight(beside) : "regular");
  if (props.name !== "bots") {
    return (
      <MSymbol
        name={matterSymbol(props.name)}
        size={size}
        color={props.color}
        tintColor={props.tintColor}
        weight={weight}
      />
    );
  }
  return (
    <Svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      accessible={false}
      accessibilityElementsHidden
      importantForAccessibility="no"
    >
      <Path
        d={ROBOT}
        fill="none"
        stroke={props.tintColor ?? MatterColors[props.color ?? "label"]}
        strokeWidth={ROBOT_LINE[weight]}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
});
