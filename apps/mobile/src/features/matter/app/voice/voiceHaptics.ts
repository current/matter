import type { VoiceSessionState } from "../../../../../../../matter/voice-assistant/voiceSessionView";

/** The few moments Voice Mode taps your hand, so a phone in a pocket still says what happened. */
export type VoiceHaptic = "connected" | "heard" | "interrupted" | "launch" | "error";

interface HapticFrame {
  readonly runtime: { readonly open: boolean; readonly status: string; readonly paused: boolean };
  readonly view: { readonly state: VoiceSessionState; readonly pendingLaunch: boolean };
}

/**
 * The haptic for a change between two snapshots, or null. Only edges a person would want to
 * feel: the session became ready to hear you, your turn ended and it's answering, you cut in,
 * a thread is about to start, something went wrong. Speaking and listening flip too often.
 */
export function voiceHapticFor(previous: HapticFrame, next: HapticFrame): VoiceHaptic | null {
  if (!next.runtime.open) return null;
  const was = previous.view.state;
  const now = next.view.state;
  if ((now === "error" || now === "no-permission") && was !== now) return "error";
  if (next.view.pendingLaunch && !previous.view.pendingLaunch) return "launch";
  if (now === "interrupted" && was !== "interrupted") return "interrupted";
  if (
    previous.runtime.status === "connecting" &&
    next.runtime.status === "listening" &&
    !next.runtime.paused
  )
    return "connected";
  if (now === "thinking" && (was === "user-speaking" || was === "listening")) return "heard";
  return null;
}
