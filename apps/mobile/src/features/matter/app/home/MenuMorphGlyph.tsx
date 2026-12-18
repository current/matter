import Animated, { useAnimatedProps, type DerivedValue } from "react-native-reanimated";
import Svg, { Path } from "react-native-svg";

import { MENU_GLYPH_BOX, menuGlyphPath, menuGlyphProgress } from "./menuGlyph";

const AnimatedPath = Animated.createAnimatedComponent(Path);

/**
 * The menu glyph drawn from the drawer's own offset, so it bends into "|←" exactly as far as the
 * page has moved, mid-drag included. Reduce Motion swaps the two shapes halfway instead.
 */
export function MenuMorphGlyph(props: {
  readonly offset: DerivedValue<number>;
  readonly width: number;
  readonly reducedMotion: boolean;
  readonly color: string;
}) {
  const { offset, width, reducedMotion } = props;
  const animatedProps = useAnimatedProps(() => {
    const open = Math.min(1, Math.max(0, offset.get() / width));
    return { d: menuGlyphPath(reducedMotion ? (open < 0.5 ? 0 : 1) : menuGlyphProgress(open)) };
  });
  return (
    <Svg width={MENU_GLYPH_BOX} height={MENU_GLYPH_BOX} viewBox="0 0 20 20">
      <AnimatedPath
        d={menuGlyphPath(0)}
        animatedProps={animatedProps}
        fill="none"
        stroke={props.color}
        strokeWidth={1.45}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}
