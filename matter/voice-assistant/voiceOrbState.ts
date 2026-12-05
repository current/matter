import type { VoiceSessionView } from "./voiceSessionView";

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
    case "tool":
      return "thinking";
    case "user-speaking":
      return view.muted ? "muted" : "hearing";
    default:
      return view.muted ? "muted" : "listening";
  }
}
