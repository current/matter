import { requireOptionalNativeModule } from "expo";
import { Platform } from "react-native";

import type { NativeLayoutMetrics } from "../lib/reserved-regions";

interface PostureCoverModule {
  readonly setPostureCover?: (enabled: boolean, light: string, dark: string) => Promise<void>;
  readonly liftPostureCover?: (generation: number) => Promise<void>;
  readonly addListener?: (
    event: "layoutMetrics",
    listener: (metrics: NativeLayoutMetrics) => void,
  ) => { remove(): void };
}

const native =
  Platform.OS === "ios"
    ? requireOptionalNativeModule<PostureCoverModule>("T3NativeControls")
    : null;

/** How long every hold stays released before the cover lifts: the last commit's mount. */
const QUIET_MS = 120;

let holds = 0;
let covered: number | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;

function schedule() {
  clearTimeout(timer);
  if (covered === null || holds > 0) return;
  const generation = covered;
  timer = setTimeout(() => {
    if (holds > 0 || covered !== generation) return;
    covered = null;
    void native?.liftPostureCover?.(generation);
  }, QUIET_MS);
}

/**
 * While a foldable changes posture, UIKit covers nothing: the shell lays out again in steps (a new
 * width, then UIKit's metrics, then glass and the transcript settling). Native code covers the
 * window in the layout pass that reshapes it; whatever is still settling holds the cover with
 * this, and it lifts once nothing holds it and the shell has the newest metrics.
 */
export function holdPostureCover(): () => void {
  holds += 1;
  let held = true;
  return () => {
    if (!held) return;
    held = false;
    holds -= 1;
    schedule();
  };
}

/**
 * The root observer's metrics as a module event, ahead of its view event: Fabric hands view events
 * over only once the main run loop idles, the better part of a second after a fold.
 */
export function subscribePostureMetrics(listener: (metrics: NativeLayoutMetrics) => void) {
  const subscription = native?.addListener?.("layoutMetrics", listener);
  return () => subscription?.remove();
}

/**
 * Whether the window is under the posture cover with UIKit settled: what settles behind it (glass,
 * the page's safe area, the transcript's rows) need not wait for UIKit's metrics to keep still.
 */
export function settledUnderPostureCover(metrics: NativeLayoutMetrics | null) {
  return metrics?.covered === true && metrics.settling === false;
}

/** The metrics a commit has rendered with: under the cover, once settled, they may lift it. */
export function notePostureMetrics(metrics: NativeLayoutMetrics) {
  if (metrics.generation === undefined) return;
  covered = settledUnderPostureCover(metrics) ? metrics.generation : null;
  schedule();
}

/** Lets the posture cover rise (the shell lifts it); returns the way to turn it off. */
export function enablePostureCover(light: string, dark: string): () => void {
  void native?.setPostureCover?.(true, light, dark);
  return () => void native?.setPostureCover?.(false, light, dark);
}
