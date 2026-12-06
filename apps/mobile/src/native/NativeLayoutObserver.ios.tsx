import { requireNativeView, requireOptionalNativeModule } from "expo";
import type { NativeSyntheticEvent, ViewProps } from "react-native";
import type { NativeLayoutMetrics } from "../lib/reserved-regions";
import type { PostureBarrier } from "./posture-cover";

interface ObserverProps extends ViewProps {
  readonly onMetricsChange?: (event: NativeSyntheticEvent<NativeLayoutMetrics>) => void;
  readonly onPostureBarrier?: (event: NativeSyntheticEvent<PostureBarrier>) => void;
  readonly posture?: boolean;
}

function resolveObserver() {
  try {
    const module = requireOptionalNativeModule<{
      readonly ViewPrototypes?: { readonly T3NativeControls_LayoutMetrics?: unknown };
    }>("T3NativeControls");
    if (!module?.ViewPrototypes?.T3NativeControls_LayoutMetrics) return null;
    return requireNativeView<ObserverProps>("T3NativeControls", "LayoutMetrics");
  } catch {
    return null;
  }
}
const Observer = resolveObserver();

export function NativeLayoutObserver(props: {
  readonly onChange?: (metrics: NativeLayoutMetrics) => void;
  /** The app's root observer, which covers posture changes (`posture-cover.ts`). */
  readonly posture?: boolean;
  readonly onBarrier?: (barrier: PostureBarrier) => void;
}) {
  return Observer ? (
    <Observer
      posture={props.posture}
      pointerEvents="none"
      onMetricsChange={props.onChange ? (event) => props.onChange?.(event.nativeEvent) : undefined}
      onPostureBarrier={
        props.onBarrier ? (event) => props.onBarrier?.(event.nativeEvent) : undefined
      }
      style={{ position: "absolute", top: 0, bottom: 0, left: 0, right: 0 }}
    />
  ) : null;
}
