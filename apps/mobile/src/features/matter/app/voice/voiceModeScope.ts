/**
 * Where Voice Mode may run. A session opened on a chat (an agent's or a bot's) belongs to that
 * chat's machine and thread only: it never falls back to another connected machine or to an
 * unscoped session, or its words and transcript would land somewhere the user didn't open it.
 */

export interface VoiceScopeInput {
  readonly environmentId: string | null;
  readonly threadId: string | null;
  readonly expectedBotId?: string | null;
}

export function normalizeExpectedBotId(botId: string | null | undefined): string | null {
  if (typeof botId !== "string") return null;
  const trimmed = botId.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/** True only when environment, thread, and bot identity all match (switching bots re-scopes). */
export function sameVoiceScope(a: VoiceScopeInput | null, b: VoiceScopeInput | null): boolean {
  if (a === null || b === null) return false;
  return (
    a.environmentId === b.environmentId &&
    a.threadId === b.threadId &&
    normalizeExpectedBotId(a.expectedBotId) === normalizeExpectedBotId(b.expectedBotId)
  );
}

/** A scope that names a thread must also name its machine; anything else is no scope at all. */
export function voiceScopeComplete(scope: VoiceScopeInput): boolean {
  return scope.threadId === null || scope.environmentId !== null;
}

/**
 * The connection a session may use: for a chat, only its own machine's (`pick` may prefer that
 * machine yet return another connected one, which is refused here); with no chat, any.
 */
export function voiceConnectionForScope<T extends { readonly environmentId: string }>(
  scope: VoiceScopeInput,
  pick: (preferredEnvironmentId: string | null) => T | null,
): T | null {
  if (scope.threadId === null) return pick(scope.environmentId);
  if (scope.environmentId === null) return null;
  const prepared = pick(scope.environmentId);
  return prepared !== null && prepared.environmentId === scope.environmentId ? prepared : null;
}

/** What the composer's Voice Mode entry opens: the chat it sits in, or Voice Mode on its own. */
export type VoiceEntryTarget =
  | { readonly kind: "chat"; readonly environmentId: string; readonly threadId: string }
  | { readonly kind: "screen" }
  | { readonly kind: "none" };

export function composerVoiceTarget(input: {
  /** The composer belongs to an existing thread (an agent's or a bot's chat), loaded or not. */
  readonly inThread: boolean;
  readonly environmentId: string | null;
  readonly threadId: string | null;
}): VoiceEntryTarget {
  if (!input.inThread && input.threadId === null) return { kind: "screen" };
  // In a chat that can't name its machine and thread yet, nothing opens rather than a session
  // that would answer from somewhere else.
  if (input.environmentId === null || input.threadId === null) return { kind: "none" };
  return { kind: "chat", environmentId: input.environmentId, threadId: input.threadId };
}

/**
 * While a reply streams the circle is Stop, so Voice Mode gets its own button beside it: talking
 * alongside a running turn leaves Stop, the queue and steering where they are. It shows only on
 * an empty draft (a draft's circle is Send, whose menu queues or steers) and not while dictating.
 */
export function showsVoiceBesideStop(input: {
  readonly circleKind: "stop" | "resume" | "send" | "voice";
  readonly voiceModeAvailable: boolean;
  readonly voiceModeSupported: boolean;
  readonly target: VoiceEntryTarget;
  readonly dictating: boolean;
}): boolean {
  return (
    input.circleKind === "stop" &&
    input.voiceModeAvailable &&
    input.voiceModeSupported &&
    input.target.kind === "chat" &&
    !input.dictating
  );
}
