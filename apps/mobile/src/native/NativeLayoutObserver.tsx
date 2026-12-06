import type { NativeLayoutMetrics } from "../lib/reserved-regions";
import type { PostureBarrier } from "./posture-cover";

export function NativeLayoutObserver(_props: {
  readonly onChange?: (metrics: NativeLayoutMetrics) => void;
  readonly posture?: boolean;
  readonly onBarrier?: (barrier: PostureBarrier) => void;
}) {
  return null;
}
