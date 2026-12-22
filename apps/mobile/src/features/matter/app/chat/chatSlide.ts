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
}

/** Keeps a row on the live pane: `share` 1 for its trailing edge, a half for its centre. */
export function useChatSlideRide(slide: ChatSlide | null, share: number) {
  const pane = slide?.pane ?? 0;
  const visible = slide?.visible;
  return useAnimatedStyle(() => ({
    transform: [{ translateX: visible === undefined ? 0 : (visible.get() - pane) * share }],
  }));
}
