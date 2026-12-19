import type { VoiceRuntimeState } from "@t3tools/client-runtime/matter/voice-runtime";

import type { VoiceSessionView } from "../../../../../../../matter/voice-assistant/voiceSessionView";

/** What the Dynamic Island and the Lock Screen show of a session (`MatterVoiceAttributes`). */
export type VoiceActivityPhase =
  | "connecting"
  | "listening"
  | "hearing"
  | "thinking"
  | "speaking"
  | "working"
  | "paused"
  | "error";

export interface VoiceActivityContent {
  readonly phase: VoiceActivityPhase;
  readonly caption: string;
  readonly captionIsYours: boolean;
  readonly muted: boolean;
}

/** Two lines in the island and on the Lock Screen. */
const CAPTION_CHARS = 90;

/** The newest whole sentences that fit, else the newest words after an ellipsis. */
export function newestWords(text: string, max = CAPTION_CHARS): string {
  if (text.length <= max) return text;
  const sentences = text.match(/[^.!?]+[.!?]+["')\]]*\s*|[^.!?]+$/g) ?? [text];
  let kept = "";
  for (let index = sentences.length - 1; index >= 0; index -= 1) {
    const next = `${sentences[index]}${kept}`;
    if (next.trim().length > max) break;
    kept = next;
  }
  if (kept.trim()) return kept.trim();
  const tail = text.slice(-max);
  return `…${tail.slice(tail.indexOf(" ") + 1)}`;
}

export function voiceActivityContent(
  runtime: VoiceRuntimeState,
  view: VoiceSessionView,
): VoiceActivityContent {
  const phase: VoiceActivityPhase = runtime.paused
    ? "paused"
    : view.state === "error" || view.state === "no-permission"
      ? "error"
      : runtime.reconnecting || runtime.status === "connecting"
        ? "connecting"
        : view.state === "approval"
          ? "working"
          : view.state === "user-speaking"
            ? "hearing"
            : view.state === "thinking"
              ? "thinking"
              : view.state === "speaking"
                ? "speaking"
                : view.state === "tool"
                  ? "working"
                  : "listening";
  const yours = phase === "hearing" || phase === "thinking" || view.assistantCaption === "";
  const rawCaption =
    view.state === "approval"
      ? (view.detail ?? "")
      : yours
        ? view.userCaption
        : view.assistantCaption;
  return {
    phase,
    caption: newestWords(rawCaption.trim()),
    captionIsYours: view.state === "approval" ? false : yours,
    muted: view.muted,
  };
}

/** Whether a change is worth sending now; captions alone wait, so a streaming reply can't flood. */
export function voiceActivityUrgent(
  previous: VoiceActivityContent | null,
  next: VoiceActivityContent,
): boolean {
  return previous === null || previous.phase !== next.phase || previous.muted !== next.muted;
}
