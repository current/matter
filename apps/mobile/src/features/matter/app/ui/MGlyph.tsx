import { memo } from "react";
import type { ColorValue } from "react-native";
import Svg, { Path } from "react-native-svg";

import { MATTER_GLYPHS, type MatterGlyph, type MatterGlyphName } from "./matterGlyphs";
import { MatterColors, type MatterColorName } from "./tokens";

/**
 * The outline's width as a share of the glyph, one for both grids, so a Timeline outline and a
 * Hugeicon weigh the same beside each other and beside an SF Symbol of that weight.
 */
const LINE = { regular: 0.08, medium: 0.092, semibold: 0.108 } as const;

/**
 * The Mac's outline for a thing, for glyphs drawn in a page. Bars, menus and swipe actions are
 * UIKit's to draw and take `matterSymbol`. VoiceOver reads the control it marks, never the glyph.
 */
export const MGlyph = memo(function MGlyph(props: {
  readonly name: MatterGlyphName;
  readonly size?: number;
  readonly color?: MatterColorName;
  /** A literal color (the theme tint) instead of a semantic one. */
  readonly tintColor?: ColorValue;
  readonly weight?: keyof typeof LINE;
}) {
  const glyph: MatterGlyph = MATTER_GLYPHS[props.name];
  const size = props.size ?? 17;
  const ink = props.tintColor ?? MatterColors[props.color ?? "label"];
  return (
    <Svg
      width={size}
      height={size}
      viewBox={`0 0 ${glyph.box} ${glyph.box}`}
      accessible={false}
      accessibilityElementsHidden
      importantForAccessibility="no"
    >
      <Path
        d={glyph.path}
        fill={glyph.solid ? ink : "none"}
        stroke={glyph.solid ? "none" : ink}
        strokeWidth={glyph.box * LINE[props.weight ?? "regular"]}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
});
