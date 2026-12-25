import { useWindowDimensions } from "react-native";

import { useNativeLayoutMetrics } from "../../../../native/native-layout-metrics";

/**
 * The window the shell lays out for. React Native hands over a fold's new size while UIKit is still
 * turning the keyboard: a chat moved to its other pane then takes the focused field out from under
 * it, and UIKit never finishes (the window stops turning, or a keyboard is announced that never
 * shows). The Duo's size comes from the settled metrics instead, with the rest of its posture.
 */
export function useShellWindow() {
  const window = useWindowDimensions();
  const metrics = useNativeLayoutMetrics();
  return metrics?.hasHinge ? { ...window, width: metrics.width, height: metrics.height } : window;
}
