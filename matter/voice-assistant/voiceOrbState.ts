import type { VoiceSessionView } from "./voiceSessionView.ts";

/** The visuals Voice Mode can draw; Cloud is the default. Devices store these ids, so none changes. */
export const VOICE_ORB_STYLES = [
  "cloud",
  "glass-marble",
  "siri-glass-drop",
  "live-orb",
  "edge-glow",
  "siri-wave",
] as const;

export type VoiceOrbStyle = (typeof VOICE_ORB_STYLES)[number];

export function isVoiceOrbStyle(value: unknown): value is VoiceOrbStyle {
  return VOICE_ORB_STYLES.some((style) => style === value);
}

/** What an orb shows; every orb style (and mobile's) draws these six. */
export type VoiceOrbState = "listening" | "hearing" | "thinking" | "speaking" | "muted" | "error";

export function voiceOrbState(view: VoiceSessionView): VoiceOrbState {
  switch (view.state) {
    case "error":
    case "no-permission":
      return "error";
    case "speaking":
      return "speaking";
    case "thinking":
      return "thinking";
    case "tool":
      return view.speaking ? "speaking" : "thinking";
    case "user-speaking":
      return view.muted ? "muted" : "hearing";
    default:
      return view.muted ? "muted" : "listening";
  }
}
