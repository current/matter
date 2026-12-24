// What Voice Mode adds to a chat's timeline. In a chat you talk to that chat's agent, so what is
// said and answered there are the chat's own messages; this holds only what those can't show: your
// words while they are heard and sent, words that reached nobody, and the turns older sessions
// saved on the chat's machine. The web app and the phone share it, each feeding it its own session.

import { withoutSpeechTags } from "@t3tools/shared/matterSpeechTags";
import * as DateTime from "effect/DateTime";

export const VOICE_TRANSCRIPT_PATH = "/api/mattr/voice-assistant/thread-transcript";

/** The bubble that grows while you speak, for a client that gives it no id of its own. */
export const VOICE_LIVE_ID = "voice:live";

/** A turn as the chat's machine keeps it. */
export interface VoiceTranscriptMessage {
  readonly id: string;
  readonly role: "user" | "assistant";
  readonly text: string;
  readonly at: string;
  /** A reply you cut off, holding only what had been said. */
  readonly cut?: true;
  /** Words that reached nobody; kept on this device only, marked unsent. */
  readonly lost?: true;
}

/** A message as a chat draws it. */
export interface VoiceThreadMessage extends VoiceTranscriptMessage {
  /** Its row's key, which unsent words keep from the bubble they grew in. */
  readonly rowId: string;
}

export interface VoiceUnsentWords {
  readonly id: string;
  readonly text: string;
  readonly at: number;
}

/** What the session holds now. */
export interface VoiceTranscriptSession {
  /** The chat it runs in; null keeps everything out of every timeline. */
  readonly threadId: string | null;
  /** Your words while you are still saying them. */
  readonly liveText: string;
  /** Your finished words on their way into the chat, until its own message shows them. */
  readonly sendingText: string;
  /** Words the chat's machine kept out, or that never got to it. */
  readonly unsent: ReadonlyArray<VoiceUnsentWords>;
  /** Voice Mode stopped on an error, so words still being heard were lost. */
  readonly failed: boolean;
}

const EMPTY: ReadonlyArray<VoiceThreadMessage> = [];

/** A cut reply or lost words end where they stopped, with a note saying so. */
export function voiceCutText(text: string, note: string): string {
  const words = text.trim();
  const shown = /[.!?]$/u.test(words) ? words : `${words.replace(/[\s,;:…]+$/u, "")}…`;
  return `${shown}\n\n*${note}*`;
}

export type VoiceTranscriptStore = ReturnType<typeof createVoiceTranscriptStore>;

export function createVoiceTranscriptStore() {
  const byThread = new Map<string, ReadonlyArray<VoiceThreadMessage>>();
  const viewByThread = new Map<string, ReadonlyArray<VoiceThreadMessage>>();
  const listeners = new Set<() => void>();
  let live: {
    readonly threadId: string;
    readonly rowId: string;
    readonly text: string;
    readonly at: string;
    /** Still being heard, not yet on its way. */
    readonly heard: boolean;
  } | null = null;
  let liveCount = 0;

  function put(threadId: string, message: VoiceThreadMessage): boolean {
    const previous = byThread.get(threadId) ?? [];
    if (previous.some((item) => item.id === message.id)) return false;
    byThread.set(
      threadId,
      [...previous, message].sort((left, right) => left.at.localeCompare(right.at)),
    );
    viewByThread.delete(threadId);
    return true;
  }

  function notify() {
    for (const listener of listeners) listener();
  }

  return {
    /** The session changed. */
    update(next: VoiceTranscriptSession) {
      const { threadId } = next;
      const before = live;
      const heard = next.liveText.trim();
      const text = heard || next.sendingText.trim();
      let changed = false;
      if (threadId !== null && text) {
        const same = before?.threadId === threadId;
        if (!same || before.text !== text || before.heard !== (heard !== "")) {
          live = {
            threadId,
            text,
            heard: heard !== "",
            at: same ? before.at : DateTime.formatIso(DateTime.nowUnsafe()),
            rowId: same ? before.rowId : `${VOICE_LIVE_ID}:${(liveCount += 1)}`,
          };
          changed = !same || before.text !== text;
        }
      } else if (before) {
        live = null;
        changed = true;
        // Voice failing mid-sentence keeps what was heard, so the words don't vanish unexplained.
        if (next.failed && before.heard)
          put(before.threadId, {
            id: `voice:lost:${before.at}`,
            rowId: before.rowId,
            role: "user",
            text: before.text,
            at: before.at,
            lost: true,
          });
      }
      if (threadId !== null)
        for (const words of next.unsent) {
          const grown = live === null && before?.text === words.text ? before.rowId : words.id;
          changed =
            put(threadId, {
              id: words.id,
              rowId: grown,
              role: "user",
              text: words.text,
              at: DateTime.formatIso(DateTime.makeUnsafe(words.at)),
              lost: true,
            }) || changed;
        }
      if (!changed) return;
      if (before) viewByThread.delete(before.threadId);
      if (live) viewByThread.delete(live.threadId);
      notify();
    },
    /** Adds a chat's saved messages. */
    add(threadId: string, messages: ReadonlyArray<VoiceTranscriptMessage>) {
      let changed = false;
      for (const message of messages) {
        const text = message.role === "assistant" ? withoutSpeechTags(message.text) : message.text;
        if (text) changed = put(threadId, { ...message, text, rowId: message.id }) || changed;
      }
      if (changed) notify();
    },
    /** A chat's voice messages in order; the same array until one of them changes. */
    messages(threadId: string): ReadonlyArray<VoiceThreadMessage> {
      const cached = viewByThread.get(threadId);
      if (cached) return cached;
      const said = byThread.get(threadId) ?? EMPTY;
      const view =
        live?.threadId === threadId
          ? [
              ...said,
              {
                id: live.rowId,
                rowId: live.rowId,
                role: "user" as const,
                text: live.text,
                at: live.at,
              },
            ]
          : said;
      viewByThread.set(threadId, view);
      return view;
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
