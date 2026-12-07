import { useSyncExternalStore } from "react";

import type { VoiceTtsApiConfig } from "./voiceModeAudio";

/**
 * Where the agent stands while Talk waits on its answer: at work, waiting on you, or (`answer`)
 * done with its run while the answer has yet to reach the chat.
 */
export type VoiceRelayProgress = "working" | "approval" | "question" | "answer";

/**
 * How a wait for the agent's answer ended: its words (null for none); no answer reached the chat
 * after its run ended (`stopped` when the run failed or was interrupted); or Talk stopped waiting
 * on a run still going, where `settled` resolves once that run ends (never, if the wait is aborted).
 */
export type VoiceRelayOutcome =
  | { readonly kind: "reply"; readonly text: string | null }
  | { readonly kind: "missing"; readonly stopped: boolean }
  | { readonly kind: "timeout"; readonly settled: Promise<void> };

/**
 * A chat whose Voice Mode talks to the chat's own agent instead of the voice assistant: a Matter
 * Bot's Talk. Each heard turn is sent into the chat as an ordinary message, and the agent's
 * reply is what gets spoken, in the relay's voice.
 */
export interface VoiceThreadRelay {
  /** The agent's name, for what Talk says while it waits ("Rex is working"). */
  readonly name: string;
  /** Why Talk can't start here (a paused bot), or null. A Talk already running can always end. */
  readonly blocked: string | null;
  /**
   * Sends the user's words into the chat. Resolves once they are sent, with the agent's answer
   * still to come: `outcome` follows the agent's run (across approvals and questions) and resolves
   * null when aborted.
   */
  readonly send: (
    text: string,
    options: {
      readonly signal: AbortSignal;
      readonly onProgress: (progress: VoiceRelayProgress) => void;
    },
  ) => Promise<{ readonly outcome: Promise<VoiceRelayOutcome | null> }>;
  /** What the agent's chat waits on you for right now, from its live requests; null for nothing. */
  readonly waitingOn: () => "approval" | "question" | null;
  /** Brings the agent's chat on screen (the page may show another tab), for Show. */
  readonly openChat: () => void;
  /** ElevenLabs voice id for the replies; null speaks in Voice Mode's own voice. */
  readonly voice: string | null;
  /** Said when Talk starts: the agent's own voice can't be used, and which one speaks instead. */
  readonly voiceNote: string | null;
  /** The server that speaks the replies: the agent's host, where its voice was chosen. */
  readonly apiConfig: VoiceTtsApiConfig | null;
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
