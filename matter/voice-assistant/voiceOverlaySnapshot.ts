import type { VoiceOrbState, VoiceOrbStyle } from "./voiceOrbState";

/** A button a Voice Mode exception offers; the host that owns the session runs it by id. */
export type VoiceExceptionActionId =
  | "retry"
  | "open-mic-settings"
  | "cancel-launch"
  | "review-approval"
  | "resume"
  | "open-voice-settings"
  | "show-request";

export interface VoiceException {
  readonly tone: "danger" | "warning" | "neutral";
  readonly text: string;
  readonly action: { readonly id: VoiceExceptionActionId; readonly label: string } | null;
}

/**
 * Everything the floating orb shows, as plain data: the web page renders it in place and the
 * desktop panel receives it over IPC, so both draw the same overlay.
 */
export interface VoiceOverlaySnapshot {
  readonly orbStyle: VoiceOrbStyle;
  readonly orbState: VoiceOrbState;
  /** The user paused listening: the orb holds still in its own colours, faded, unlike Muted's grey. */
  readonly paused: boolean;
  readonly connecting?: boolean;
  readonly level: number;
  /** The state in words ("Listening"), always shown so colour and motion are never the only signal. */
  readonly label: string;
  /** The chat the session talks about; a click on the overlay opens it. */
  readonly threadTitle: string | null;
  /** The newest words said, either side, ending on the newest ones. */
  readonly caption: { readonly role: "user" | "assistant"; readonly text: string } | null;
  readonly muted: boolean;
  readonly canMute: boolean;
  readonly exception: VoiceException | null;
}

/** The newest end of a caption, so a one-line clamp never hides what was just said. */
export function captionTail(text: string, max = 30): string {
  if (text.length <= max) return text;
  const tail = text.slice(-max);
  const space = tail.indexOf(" ");
  return `…${space > 0 && space < 24 ? tail.slice(space + 1) : tail}`;
}
