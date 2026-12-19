import type { MatterVoiceWork } from "../../packages/contracts/src/matterVoiceSession.ts";
import type { MatterGlobalVoicePresentation } from "../../packages/contracts/src/matterGlobalVoice.ts";
// One state model for every Voice Mode surface (the Island panel, the in-chat bar, the web pill).
// Each state has a text label, so colour and motion are never the only signal.

export type VoiceSessionState =
  | "listening"
  | "user-speaking"
  | "thinking"
  | "speaking"
  | "interrupted"
  | "tool"
  | "approval"
  | "error"
  | "no-permission";

export interface VoiceSessionApproval {
  readonly environmentId: string;
  readonly threadId: string;
  readonly requestId: string;
  readonly threadTitle: string;
  readonly text: string;
}

export interface VoiceSessionView {
  readonly origin?: "global" | "thread";
  readonly state: VoiceSessionState;
  /** Your words: live while you speak, then the last thing you said. */
  readonly userCaption: string;
  /** The reply being spoken, or the last one. Once interrupted, only its last words, ending in "—". */
  readonly assistantCaption: string;
  /** Tool verb, approval request or error sentence, depending on the state. */
  readonly detail: string | null;
  readonly approval: VoiceSessionApproval | null;
  /** A pending thread launch that an on-screen Cancel can stop. */
  readonly pendingLaunch: boolean;
  /** The provider a pending launch starts on ("Claude"), when the launch line names it. */
  readonly launchTarget: string | null;
  /** A reply is playing, including a launch line that shows as Tool so its Cancel stays up. */
  readonly speaking: boolean;
  readonly muted: boolean;
  readonly mode: "handsfree" | "ptt";
  /** 0–1 mic level while you speak, TTS level while it speaks, 0 otherwise. */
  readonly level: number;
}

/** Hold each state at least this long so thinking→speaking blips don't flicker (as AI status). */
export const VOICE_SESSION_STATE_HOLD_MS = 700;

export interface VoiceSessionInput {
  readonly phase: string;
  readonly speaking: boolean;
  readonly muted: boolean;
  readonly inputLevel: number;
  readonly outputLevel: number;
  readonly liveTranscript: string;
  readonly lastUserText: string;
  readonly lastReply: string;
  readonly statusLabel: string | null;
  readonly error: string | null;
  readonly micBlocked: boolean;
  readonly interrupted: boolean;
  readonly pendingLaunch: boolean;
  readonly approval: VoiceSessionApproval | null;
  readonly mode: "handsfree" | "ptt";
}

/** Characters of a cut reply kept on screen: its last words, where it stopped, then "—". */
const INTERRUPTED_TAIL_CHARS = 90;

/** The end of a reply that was cut off: "…the last words—", trailing punctuation dropped. */
export function interruptedReplyTail(reply: string): string {
  const text = reply.trim().replace(/[\s.,;:!?…]+$/u, "");
  if (text.length <= INTERRUPTED_TAIL_CHARS) return `${text}—`;
  const tail = text.slice(-INTERRUPTED_TAIL_CHARS);
  const space = tail.indexOf(" ");
  return `…${space > 0 && space < 24 ? tail.slice(space + 1) : tail}—`;
}

/**
 * The runtime's spoken launch line ("Starting a Claude thread to fix it. Say stop to cancel.")
 * split for the screen: the provider goes in the label, the task under it, the hint beside Cancel.
 */
export function parseLaunchLine(
  line: string | null,
): { readonly target: string; readonly task: string } | null {
  const match = line?.match(/^Starting an? (.+?) thread to (.+?)[.!?]?\s*Say stop to cancel\.?$/u);
  if (!match?.[1] || !match[2]) return null;
  return { target: match[1], task: `${match[2].charAt(0).toUpperCase()}${match[2].slice(1)}` };
}

export function deriveVoiceSessionView(input: VoiceSessionInput): VoiceSessionView {
  const state: VoiceSessionState = input.micBlocked
    ? "no-permission"
    : input.phase === "error"
      ? "error"
      : input.approval
        ? "approval"
        : input.interrupted
          ? "interrupted"
          : // The launch line plays while it can still be cancelled, so Cancel must show over Speaking.
            input.pendingLaunch
            ? "tool"
            : input.speaking || input.phase === "speaking"
              ? "speaking"
              : input.phase === "acting"
                ? "tool"
                : input.phase === "thinking" || input.phase === "transcribing"
                  ? "thinking"
                  : input.liveTranscript.length > 0
                    ? "user-speaking"
                    : "listening";
  const launch = input.pendingLaunch ? parseLaunchLine(input.statusLabel) : null;
  const detail =
    state === "error"
      ? input.error
      : state === "approval"
        ? (input.approval?.text ?? null)
        : state === "tool"
          ? input.pendingLaunch
            ? (launch?.task ?? input.statusLabel)
            : input.statusLabel
          : null;
  return {
    state,
    userCaption: input.liveTranscript || input.lastUserText,
    // Once a new turn starts, the last reply belongs to the previous exchange.
    assistantCaption:
      state === "user-speaking" || state === "thinking"
        ? ""
        : state === "interrupted" && input.lastReply
          ? interruptedReplyTail(input.lastReply)
          : input.lastReply,
    detail,
    approval: state === "approval" ? input.approval : null,
    pendingLaunch: input.pendingLaunch,
    launchTarget: launch?.target ?? null,
    speaking: state === "speaking" || (state === "tool" && input.speaking),
    muted: input.muted,
    mode: input.mode,
    level:
      state === "speaking" || (state === "tool" && input.speaking)
        ? input.outputLevel
        : state === "user-speaking"
          ? input.inputLevel
          : 0,
  };
}

export function globalVoiceSessionView(voice: MatterGlobalVoicePresentation): VoiceSessionView {
  const speaking = voice.state === "speaking";
  const state =
    voice.state === "error"
      ? "error"
      : speaking
        ? "speaking"
        : voice.state === "listening"
          ? voice.level > 0
            ? "user-speaking"
            : "listening"
          : "thinking";
  return {
    origin: "global",
    state,
    userCaption: speaking ? "" : voice.caption,
    assistantCaption: speaking ? voice.caption : "",
    detail: voice.actionPill,
    approval: null,
    pendingLaunch: false,
    launchTarget: null,
    speaking,
    muted: voice.muted,
    mode: voice.inputMode === "ptt" ? "ptt" : "handsfree",
    level: voice.muted ? 0 : voice.level,
  };
}

export function withVoiceWorkTitle(
  job: MatterVoiceWork,
  threads: readonly { environmentId: string; threadId: string; title: string }[] | undefined,
) {
  if (job.title) return job;
  const thread = threads?.find(
    (item) => item.environmentId === job.environmentId && item.threadId === job.threadId,
  );
  return thread ? { ...job, title: thread.title } : job;
}

export function canCancelVoiceWork(job: MatterVoiceWork) {
  return job.status === "running" || job.status === "queued" || job.status === "needsInput";
}

// Keep every active job and the latest outcome without filling the panel with past calls.
export function updateVoiceWork(jobs: readonly MatterVoiceWork[], event: MatterVoiceWork) {
  return [
    event,
    ...jobs.filter(
      (job) =>
        job.taskId !== event.taskId && (canCancelVoiceWork(job) || job.status === "cancelling"),
    ),
  ];
}
