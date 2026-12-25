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
 * A request that waits on you in the agent's chat: its own, or one of its subagents'. `id` is
 * null while only a summary knows of it (the request itself has yet to load). `asker` is the chat
 * that asks when that is known and is not the agent's own: a subagent's, maybe on another machine.
 */
export interface VoiceRelayRequest {
  readonly kind: "approval" | "question";
  readonly id: string | null;
  readonly asker: {
    readonly environmentId: string;
    readonly threadId: string;
    /** A linked machine's name, as the agent's host calls it. */
    readonly label?: string;
    /**
     * Set when that chat is further than one link from the agent's host: the agent's task on
     * the machine between, which holds the link on to it.
     */
    readonly via?: {
      readonly environmentId: string;
      readonly threadId: string;
      readonly label?: string | undefined;
    };
  } | null;
}

/**
 * Why the agent's host kept spoken words out: a request waits there (which this client may not
 * have heard of yet), or it could not tell, because a machine the agent has work on did not answer.
 */
export type VoiceRelayRefusal =
  | (VoiceRelayRequest & {
      /** This app already saw that request answered: the host had yet to hear of it. */
      readonly answered?: true;
    })
  | { readonly kind: "unreachable" };

/**
 * What came of words that wait on no reply from this chat: they went to another chat, asked for a
 * new thread, or (`unsent`) reached nobody. `spoken` says so. With `launch` the thread starts only
 * once `spoken` was said without a "stop".
 */
export interface VoiceRelaySaid {
  readonly spoken: string;
  readonly unsent?: boolean;
  readonly launch?: () => Promise<VoiceRelaySaid>;
}

/**
 * A chat whose Voice Mode talks to the chat's own agent instead of the voice assistant: a Matter
 * Bot's Talk, and every agent chat. Each heard turn is sent into the chat as an ordinary message, and the agent's
 * reply is what gets spoken, in the relay's voice.
 */
export interface VoiceThreadRelay {
  /** The agent's name, for what Talk says while it waits ("Rex is working"). */
  readonly name: string;
  /**
   * An agent chat rather than a bot's Talk: "stop" only quiets Voice Mode here, and news of other
   * chats may be read out.
   */
  readonly chat?: true;
  /** Why Talk can't start here (a paused bot), or null. A Talk already running can always end. */
  readonly blocked: string | null;
  /**
   * Sends the user's words into the chat. Resolves once they are sent, with the agent's answer
   * still to come: `outcome` follows the agent's run (across approvals and questions) and resolves
   * null when aborted. `refused` instead when the agent's host kept the words out.
   */
  readonly send: (
    text: string,
    options: {
      readonly signal: AbortSignal;
      /** The turn these words are, which the chat's message for them names. */
      readonly turnId?: number;
      readonly onSection?: (text: string) => void;
      /** An answer to these words given while the run they joined goes on (a Quick answer). */
      readonly onQuickAnswer?: (text: string) => void;
      readonly onProgress: (progress: VoiceRelayProgress) => void;
    },
  ) => Promise<
    | { readonly outcome: Promise<VoiceRelayOutcome | null> }
    | { readonly refused: VoiceRelayRefusal }
    | { readonly said: VoiceRelaySaid }
  >;
  /**
   * The newest request the agent's chat waits on you for right now, its subagents' included:
   * what this app shows, else what the agent's host says waits on a linked machine. Null for
   * nothing.
   */
  readonly waiting: () => VoiceRelayRequest | null;
  /** The ids of every request that waits there right now, as far as they have loaded. */
  readonly waitingIds: () => ReadonlyArray<string>;
  /** Calls back whenever `waiting` may answer differently, until the returned cleanup runs. */
  readonly watchWaiting: (onChange: () => void) => () => void;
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

/** Calls back whenever a chat starts or stops relaying, or its relay is replaced. */
export function subscribeVoiceThreadRelays(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
const subscribe = subscribeVoiceThreadRelays;

/** True while the chat with this key relays Voice Mode to its agent. */
export function useHasVoiceThreadRelay(threadKey: string | null): boolean {
  const has = () => threadKey !== null && relays.has(threadKey);
  return useSyncExternalStore(subscribe, has, has);
}

/** A spoken section of a long answer stays under the server's cap on one clip. */
const SPEECH_SECTION_CHARS = 280;
/** Sections read aloud before the rest is left to the chat. */
const SPEECH_SECTIONS = 4;

/**
 * A long answer split for speaking: sections that end on sentences, each under the server's cap
 * on one clip, so a barge-in can stop between them; past a few, the rest stays in the chat.
 */
export function speechSections(
  text: string,
  maxChars = SPEECH_SECTION_CHARS,
  maxSections = SPEECH_SECTIONS,
): {
  readonly sections: ReadonlyArray<string>;
  readonly more: boolean;
  /** The reply held code, which stays in the chat. */
  readonly code: boolean;
} {
  // Code is read on screen, never aloud.
  const withoutCode = text.replace(/```[\s\S]*?(?:```|$)/g, " ");
  const plain = withoutCode.replace(/\s+/g, " ").trim();
  const sentences = plain.match(/[^.!?]+(?:[.!?]+["')\]]*|$)\s*/g) ?? [];
  const sections: string[] = [];
  let current = "";
  const push = () => {
    if (current.trim()) sections.push(current.trim());
    current = "";
  };
  for (const sentence of sentences) {
    if (current && current.length + sentence.length > maxChars) push();
    if (sentence.length <= maxChars) {
      current += sentence;
      continue;
    }
    // One sentence longer than a section: cut it between words.
    for (const word of sentence.split(" ")) {
      if (current && current.length + word.length + 1 > maxChars) push();
      // A run with no spaces at all (a URL, a hash) is cut where it hits the limit.
      for (let start = 0; start < word.length; start += maxChars) {
        const piece = word.slice(start, start + maxChars);
        if (start > 0) push();
        current += `${piece} `;
      }
    }
  }
  push();
  return {
    sections: sections.slice(0, maxSections),
    more: sections.length > maxSections,
    code: withoutCode !== text,
  };
}
