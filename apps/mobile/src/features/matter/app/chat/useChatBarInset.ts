import { HeaderHeightContext } from "@react-navigation/elements";
import { use, useEffect } from "react";
import { useWindowDimensions } from "react-native";

import { useBarInset } from "../../../../components/ui/useBarInset";
import { useNativeColumnLayoutMetrics } from "../../../../native/native-layout-metrics";

let measured: { readonly width: number; readonly height: number; readonly inset: number } | null =
  null;

/**
 * The bar's inset over a chat. A pushed chat draws before UIKit has measured its column, when the
 * safe area may or may not count the bar already, so it starts from the last chat's bar at this
 * window size: a guess that changes would hop its words as the page slides in.
 */
export function useChatBarInset(): number {
  const inset = useBarInset();
  const column = useNativeColumnLayoutMetrics();
  const known = use(HeaderHeightContext) !== undefined || column !== null;
  const { width, height } = useWindowDimensions();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps the native measurement for the next chat's first frame
  useEffect(() => {
    if (known) measured = { width, height, inset };
  }, [known, width, height, inset]);
  if (known || measured?.width !== width || measured.height !== height) return inset;
  return measured.inset;
}
