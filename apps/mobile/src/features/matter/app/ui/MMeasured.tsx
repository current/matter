import { useLayoutEffect, useRef, type ComponentRef } from "react";
import { View, type ViewProps } from "react-native";

import { useStableCallback } from "../../../../lib/useStableCallback";

/**
 * A view whose size its contents depend on. It is read in the commit that mounts it, before the
 * first frame is drawn, and again on every layout, so what is sized from it never shows unsized.
 */
export function MMeasured({
  onSize,
  ...view
}: Omit<ViewProps, "onLayout"> & {
  readonly onSize: (size: { readonly width: number; readonly height: number }) => void;
}) {
  const ref = useRef<ComponentRef<typeof View>>(null);
  const report = useStableCallback(onSize);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the native layout before it is drawn
  useLayoutEffect(() => {
    const box = ref.current?.getBoundingClientRect();
    if (box && box.width > 0) report({ width: box.width, height: box.height });
  }, [report]);
  return <View {...view} ref={ref} onLayout={({ nativeEvent }) => report(nativeEvent.layout)} />;
}
