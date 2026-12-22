import { use } from "react";
import { useAnimatedStyle, type SharedValue } from "react-native-reanimated";

import { ChatEndContext } from "./ChatMotionHeight";

/**
 * The chat's pane beside the flat Duo's sidebar in landscape. The rows take the width the slide
 * ends at as it starts; what sits on the pane's trailing edge or its centre stays on the live one.
 */
export interface ChatSlide {
  /** The width showing, frame by frame. */
  readonly visible: SharedValue<number>;
}

/**
 * Keeps what the rows lay out on the pane's trailing edge (`share` 1) or its centre (0.5) on the
 * live one. The commit that rewraps the rows leaves it where it was.
 */
export function useChatSlideShift(slide: ChatSlide | null, share: number) {
  const laid = use(ChatEndContext)?.slide.pane;
  const visible = slide?.visible;
  return useAnimatedStyle(() => {
    const pane = laid?.get() ?? -1;
    const away = visible === undefined || pane < 0 ? 0 : visible.get() - pane;
    return { transform: [{ translateX: Math.abs(away) < 0.5 ? 0 : away * share }] };
  });
}
