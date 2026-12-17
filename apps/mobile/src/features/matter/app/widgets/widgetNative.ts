import { requireOptionalNativeModule } from "expo";
import { Platform } from "react-native";

import type { RunActivityContent } from "./runActivity";

interface WidgetNativeModule {
  /** False in a build without the widget extension; absent in builds from before it existed. */
  readonly supportsLiveActivities?: boolean;
  setWidgetSnapshot?(json: string): void;
  presentRunActivity?(content: RunActivityContent): void;
  endRunActivity?(): void;
}

// The widgets and the run activity live beside Voice Mode's in the same native module, and only
// in a build that embeds the widget extension.
const runtime =
  Platform.OS === "ios" ? requireOptionalNativeModule<WidgetNativeModule>("T3VoiceRuntime") : null;
const native = runtime?.supportsLiveActivities === true ? runtime : null;

export const supportsLocalRunActivity = native !== null;

/** Stores the widgets' snapshot and reloads their timelines; nothing on a build without them. */
export function setWidgetSnapshot(json: string): void {
  native?.setWidgetSnapshot?.(json);
}

/** Starts or updates the run's Live Activity; a new id ends the old one first. */
export function presentRunActivity(content: RunActivityContent): void {
  native?.presentRunActivity?.(content);
}

export function endRunActivity(): void {
  native?.endRunActivity?.();
}
