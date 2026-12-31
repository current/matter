import type { NavigationState } from "@react-navigation/native";
import { ThreadId, type EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { matterBotFamilyBotId } from "@t3tools/contracts/orchestrationV2";

/**
 * Where Voice Mode may run. A session opened on a chat (an agent's or a bot's) belongs to that
 * chat's machine and thread only: it never falls back to another connected machine or to an
 * unscoped session, or its words and transcript would land somewhere the user didn't open it.
 */

export interface VoiceScopeInput {
  readonly environmentId: string | null;
  readonly threadId: string | null;
  readonly expectedBotId?: string | null;
  readonly botName?: string | null;
  readonly botVoice?: string | null;
}

export function normalizeVoiceText(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function normalizeExpectedBotId(botId: string | null | undefined): string | null {
  return normalizeVoiceText(botId);
}

/**
 * Resolves the expected bot identity for a thread using its actual lineage root when known,
 * so `matter-topic-*` threads preserve their parent bot's `expectedBotId`.
 */
export function resolveExpectedBotIdForThread(input: {
  readonly threadId: string | null;
  readonly lineageRootThreadId?: string | null;
  readonly explicitExpectedBotId?: string | null;
}): string | null {
  const explicit = normalizeExpectedBotId(input.explicitExpectedBotId);
  if (explicit !== null) return explicit;
  const threadId = typeof input.threadId === "string" ? input.threadId.trim() : "";
  if (!threadId) return null;
  const rootThreadId =
    typeof input.lineageRootThreadId === "string" && input.lineageRootThreadId.trim().length > 0
      ? input.lineageRootThreadId.trim()
      : threadId;
  return matterBotFamilyBotId({
    id: threadId,
    lineage: { rootThreadId },
  });
}

export function resolveVoiceModeScopeForLastChat(
  chat: { readonly environmentId: string; readonly threadId: string } | null,
  readShell: (ref: { readonly environmentId: EnvironmentId; readonly threadId: ThreadId }) => {
    readonly title?: string | null;
    readonly lineage?: { readonly rootThreadId?: string | null } | null;
  } | null,
): {
  readonly environmentId: EnvironmentId | null;
  readonly threadId: string | null;
  readonly title: string | null;
  readonly expectedBotId: string | null;
} {
  const environmentId = (chat?.environmentId ?? null) as EnvironmentId | null;
  const threadId = chat?.threadId ?? null;
  const shell =
    environmentId !== null && threadId !== null
      ? readShell({ environmentId, threadId: ThreadId.make(threadId) })
      : null;
  return {
    environmentId,
    threadId,
    title: shell?.title?.trim() || null,
    expectedBotId: resolveExpectedBotIdForThread({
      threadId,
      lineageRootThreadId: shell?.lineage?.rootThreadId ?? null,
    }),
  };
}

export function voiceChatKey(
  chat:
    | {
        readonly environmentId?: string | null;
        readonly threadId?: string | null;
      }
    | null
    | undefined,
): string | null {
  return chat?.environmentId && chat.threadId
    ? JSON.stringify([chat.environmentId, chat.threadId])
    : null;
}

/** Pushed chats and shell sections cover the stage. Sheets leave the call in place. */
export function voiceChatCovered(key: string, top: NavigationState["routes"][number] | undefined) {
  if (top?.name === "Chat") return voiceChatKey(top.params as VoiceScopeInput | undefined) !== key;
  if (top?.name !== "Main" || !top.state) return false;
  const section = top.state.routes[top.state.index ?? 0];
  return section !== undefined && section.name !== "HomeTab";
}

/** True only when environment, thread, bot identity, and configured bot voice all match. */
export function sameVoiceScope(a: VoiceScopeInput | null, b: VoiceScopeInput | null): boolean {
  if (a === null || b === null) return false;
  return (
    a.environmentId === b.environmentId &&
    a.threadId === b.threadId &&
    normalizeExpectedBotId(a.expectedBotId) === normalizeExpectedBotId(b.expectedBotId) &&
    normalizeVoiceText(a.botVoice) === normalizeVoiceText(b.botVoice)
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
