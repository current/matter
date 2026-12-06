import { useMemo, type ReactNode } from "react";
import {
  SafeAreaFrameContext,
  SafeAreaInsetsContext,
  useSafeAreaFrame,
  useSafeAreaInsets,
} from "react-native-safe-area-context";

import { useNativeLayoutMetrics } from "../../../../native/native-layout-metrics";

/**
 * The window's frame and safe area from UIKit's metrics, which arrive with the commit that lays
 * out a fold or a turn. safe-area-context sends its own as a view event, which Fabric delivers
 * only once the main run loop idles, up to a second later, so the app would lay out twice.
 */
export function WindowSafeArea(props: { readonly children: ReactNode }) {
  const metrics = useNativeLayoutMetrics();
  const provided = useSafeAreaInsets();
  const providedFrame = useSafeAreaFrame();
  const { top, bottom, left, right } = metrics?.safeArea ?? provided;
  const width = metrics?.width ?? providedFrame.width;
  const height = metrics?.height ?? providedFrame.height;
  const insets = useMemo(() => ({ top, bottom, left, right }), [top, bottom, left, right]);
  const frame = useMemo(
    () => ({ x: providedFrame.x, y: providedFrame.y, width, height }),
    [providedFrame.x, providedFrame.y, width, height],
  );
  return (
    <SafeAreaFrameContext value={frame}>
      <SafeAreaInsetsContext value={insets}>{props.children}</SafeAreaInsetsContext>
    </SafeAreaFrameContext>
  );
}
