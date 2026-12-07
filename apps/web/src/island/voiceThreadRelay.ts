import { useSyncExternalStore } from "react";

/**
 * A chat whose Voice Mode talks to the chat's own agent instead of the voice assistant: a Matter
 * Bot's Talk. Each heard turn is sent into the chat as an ordinary message, and the agent's
 * reply is what gets spoken, in the relay's voice.
 */
export interface VoiceThreadRelay {
  /** Sends the user's words into the chat; resolves with the reply to speak, or null for none. */
  readonly send: (text: string, signal: AbortSignal) => Promise<string | null>;
  /** ElevenLabs voice id for the replies; null speaks in Voice Mode's own voice. */
  readonly voice: string | null;
}

// The same key as `voiceModeThreadKey`, kept here so the voice store can import this module.
const keyOf = (environmentId: string, threadId: string) => `${environmentId}:${threadId}`;

const relays = new Map<string, VoiceThreadRelay>();
const listeners = new Set<() => void>();

function notify() {
  for (const listener of listeners) listener();
}

/** Makes Voice Mode in this chat relay to its agent until the returned cleanup runs. */
export function registerVoiceThreadRelay(
  environmentId: string,
  threadId: string,
  relay: VoiceThreadRelay,
): () => void {
  const key = keyOf(environmentId, threadId);
  relays.set(key, relay);
  notify();
  return () => {
    if (relays.get(key) !== relay) return;
    relays.delete(key);
    notify();
  };
}

export function voiceThreadRelay(
  scope: { readonly environmentId: string; readonly threadId: string } | null,
): VoiceThreadRelay | null {
  return scope ? (relays.get(keyOf(scope.environmentId, scope.threadId)) ?? null) : null;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** True while the chat with this key relays Voice Mode to its agent. */
export function useHasVoiceThreadRelay(threadKey: string | null): boolean {
  const has = () => threadKey !== null && relays.has(threadKey);
  return useSyncExternalStore(subscribe, has, has);
}
