import * as Schema from "effect/Schema";
import { msg, type Msg } from "gt-react";

import { useLocalStorage } from "./hooks/useLocalStorage";

/** Matter: per device, how the composer shows your voice while you dictate. */
const MATTER_DICTATION_GLOW_STORAGE_KEY = "mattr:dictation-glow:v1";

export const MatterDictationGlowLook = Schema.Literals(["glow", "dither", "off"]);
export type MatterDictationGlowLook = typeof MatterDictationGlowLook.Type;

/** Off is upstream's floating waveform pill, which tests keep. */
export const DEFAULT_MATTER_DICTATION_GLOW: MatterDictationGlowLook =
  import.meta.env.MODE === "test" ? "off" : "glow";

export const MATTER_DICTATION_GLOW_LOOKS: ReadonlyArray<{
  readonly id: MatterDictationGlowLook;
  readonly name: string | Msg;
}> = [
  { id: "glow", name: msg({ context: "dictation glow look" })`Glow` },
  { id: "dither", name: msg({ context: "dictation glow look" })`Dithered` },
  { id: "off", name: msg({ context: "dictation glow look" })`Off` },
];

export function useMatterDictationGlowSetting() {
  return useLocalStorage(
    MATTER_DICTATION_GLOW_STORAGE_KEY,
    DEFAULT_MATTER_DICTATION_GLOW,
    MatterDictationGlowLook,
  );
}

/** Ordinary speech sits low on the microphone's scale, so this lifts it as the waveform does. */
export function dictationGlowLevel(level: number): number {
  return Math.min(1, Math.max(0, level) * 2) ** 0.95;
}
