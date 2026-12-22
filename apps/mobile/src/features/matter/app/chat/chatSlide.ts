import { useAnimatedStyle, type SharedValue } from "react-native-reanimated";

/**
 * The chat's pane beside the flat Duo's sidebar in landscape. The rows take the width the slide
 * ends at as it starts; what sits on the pane's trailing edge or its centre stays on the live one.
 */
export interface ChatSlide {
  /** The width the rows are laid out for. */
  readonly pane: number;
  /** The width showing, frame by frame; `pane` at rest. */
  readonly visible: SharedValue<number>;
  /** What the pane keeps clear on both sides of its column. */
  readonly gutter: number;
}

/**
 * The live column's width, for what stands on its trailing edge or its centre. It reads nothing the
 * slide's own render changes, so the commit that rewraps the rows leaves it where it was.
 */
export function useChatSlideColumn(slide: ChatSlide | null, width: number | "auto") {
  const gutter = slide?.gutter ?? 0;
  const visible = slide?.visible;
  return useAnimatedStyle(() => ({
    width: visible === undefined ? width : Math.max(0, visible.get() - gutter),
  }));
}
