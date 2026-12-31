// What Voice Mode adds to a chat's timeline. In a chat you talk to that chat's agent, so what is
// said and answered there are the chat's own messages; this holds only what those can't show: your
// words while they are heard and sent, words that reached nobody, and the turns older sessions
// saved on the chat's machine. The web app and the phone share it, each feeding it its own session.

import { matterVoiceMessageTurn } from "@t3tools/contracts/matterVoice";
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
  /** Set on words of this session that the chat has, or may still get, a message of its own for. */
  readonly spoken?: SpokenWords;
}

interface SpokenWords {
  /** Still being heard, or finished and on their way. */
  readonly sent: boolean;
  /** The turn the machine took them up as. */
  readonly turn?: number | undefined;
  /** The chat's user messages when you began to speak: none of them is these words. */
  readonly before: ReadonlySet<string>;
  /** The chat's own message for them, once it was there. */
  readonly messageId?: string;
}

/** How the id of a message said to an agent or a bot starts; typed ones and an agent's differ. */
const SPOKEN_ID = /^(?:global-voice|matter-bot):/u;

/**
 * The chat's own message for each of your spoken words, by row: that message stands in the row's
 * place from the render that first holds it. They match by the turn in the message's id. A machine
 * too old to put it there gives them the first spoken message that came after them.
 */
export function landedVoiceRows(
  messages: ReadonlyArray<VoiceThreadMessage>,
  userMessageIds: Iterable<string>,
): ReadonlyMap<string, string> {
  const landed = new Map<string, string>();
  const claimed = new Set<string>();
  const waiting: Array<{ readonly rowId: string; readonly spoken: SpokenWords }> = [];
  for (const { rowId, spoken } of messages) {
    if (spoken?.messageId !== undefined) {
      landed.set(rowId, spoken.messageId);
      claimed.add(spoken.messageId);
    } else if (spoken?.sent) waiting.push({ rowId, spoken });
  }
  if (waiting.length === 0) return landed;
  const ids = Array.from(userMessageIds);
  for (const { rowId, spoken } of waiting) {
    const fresh = ids.filter(
      (id) => !spoken.before.has(id) && !claimed.has(id) && SPOKEN_ID.test(id),
    );
    const own =
      fresh.find((id) => spoken.turn !== undefined && matterVoiceMessageTurn(id) === spoken.turn) ??
      fresh.find((id) => spoken.turn === undefined || matterVoiceMessageTurn(id) === undefined);
    if (own === undefined) continue;
    landed.set(rowId, own);
    claimed.add(own);
  }
  return landed;
}

export interface VoiceUnsentWords {
  readonly id: string;
  readonly text: string;
  readonly at: number;
  /** Listening stopped before the sentence was over. */
  readonly cut?: true | undefined;
}

/** What the session holds now. */
export interface VoiceTranscriptSession {
  /** The chat it runs in; null keeps everything out of every timeline. */
  readonly threadId: string | null;
  /** The ids of the messages from people that chat holds now. */
  readonly userMessageIds: () => Iterable<string>;
  /** Your words while you are still saying them. */
  readonly liveText: string;
  /** Your newest finished words, until the machine has dealt with them. */
  readonly sending: {
    /** Names them among `unsent` too. */
    readonly id: string;
    readonly text: string;
    readonly turn?: number | undefined;
  } | null;
  /** Words the chat's machine kept out, or that never got to it. */
  readonly unsent: ReadonlyArray<VoiceUnsentWords>;
  /** Voice Mode stopped on an error, so words still being heard were lost. */
  readonly failed: boolean;
}

/** The voice's answer can get here before the chat's message, so the words wait this long for it. */
const LANDING_MS = 2_000;

const EMPTY: ReadonlyArray<VoiceThreadMessage> = [];

/** Words that broke off mid-sentence, the only ones an ellipsis ends. */
function cutWords(text: string): string {
  const words = text.trim();
  return /[.!?]$/u.test(words) ? words : `${words.replace(/[\s,;:…]+$/u, "")}…`;
}

/** A reply you cut off ends where it stopped, with a note saying so. */
export function voiceCutText(text: string, note: string): string {
  return `${cutWords(text)}\n\n${note}`;
}

export type VoiceTranscriptStore = ReturnType<typeof createVoiceTranscriptStore>;

interface SpokenRow {
  readonly threadId: string;
  readonly userMessageIds: () => Iterable<string>;
  readonly id: string | null;
  readonly rowId: string;
  readonly text: string;
  readonly at: string;
  readonly spoken: SpokenWords;
  /** The session is done with them; they only wait for the chat's message. */
  readonly released?: true | undefined;
}

export function createVoiceTranscriptStore() {
  const byThread = new Map<string, ReadonlyArray<VoiceThreadMessage>>();
  const viewByThread = new Map<string, ReadonlyArray<VoiceThreadMessage>>();
  const listeners = new Set<() => void>();
  /** Your words of this session in the order you said them; the chat's own messages take them over. */
  let rows: ReadonlyArray<SpokenRow> = [];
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

  function setRows(next: ReadonlyArray<SpokenRow>): boolean {
    if (next.length === rows.length && next.every((row, index) => row === rows[index]))
      return false;
    for (const row of rows) viewByThread.delete(row.threadId);
    for (const row of next) viewByThread.delete(row.threadId);
    rows = next;
    return true;
  }

  function begin(threadId: string, userMessageIds: () => Iterable<string>): SpokenRow {
    return {
      threadId,
      userMessageIds,
      id: null,
      rowId: `${VOICE_LIVE_ID}:${(liveCount += 1)}`,
      text: "",
      at: "",
      spoken: { sent: false, before: new Set(userMessageIds()) },
    };
  }

  /** The wait is over: words whose message came keep its id, others were never for this chat. */
  function settle(rowId: string) {
    const row = rows.find((item) => item.rowId === rowId);
    if (!row?.released) return;
    const messageId = landedVoiceRows(
      rows.filter((item) => item.threadId === row.threadId).map(shown),
      row.userMessageIds(),
    ).get(rowId);
    const changed = setRows(
      messageId === undefined
        ? rows.filter((item) => item !== row)
        : rows.map((item) =>
            item === row ? { ...row, spoken: { ...row.spoken, messageId } } : item,
          ),
    );
    if (changed) notify();
  }

  function shown({ rowId, text, at, spoken }: SpokenRow): VoiceThreadMessage {
    return { id: rowId, rowId, role: "user", text, at, spoken };
  }

  return {
    /** The session changed. */
    update(next: VoiceTranscriptSession) {
      const { threadId } = next;
      const now = DateTime.formatIso(DateTime.nowUnsafe());
      const heard = next.liveText.trim();
      const sending =
        threadId !== null &&
        next.sending?.text.trim() &&
        !next.unsent.some((words) => words.id === next.sending!.id)
          ? next.sending
          : null;
      const hearing = rows.find((row) => !row.spoken.sent) ?? null;
      const grown = hearing?.threadId === threadId ? hearing : null;
      let changed = false;
      let spoken = rows.filter((row) => row !== hearing);

      // Finished words keep the bubble they grew in.
      const known = sending && spoken.some((row) => row.id === sending.id);
      const finished = sending !== null && !known;
      spoken = spoken.map((row) => {
        if (row.id === sending?.id)
          return row.spoken.turn === sending.turn && !row.released
            ? row
            : {
                ...row,
                released: undefined,
                spoken: { ...row.spoken, turn: sending.turn ?? row.spoken.turn },
              };
        return row;
      });
      if (threadId !== null && sending && finished) {
        const row = grown ?? begin(threadId, next.userMessageIds);
        spoken.push({
          ...row,
          id: sending.id,
          text: sending.text.trim(),
          at: now,
          spoken: { ...row.spoken, sent: true, turn: sending.turn },
        });
      }
      const live = finished ? null : grown;
      if (threadId !== null && heard) {
        const row = live ?? begin(threadId, next.userMessageIds);
        spoken.push(row.text === heard ? row : { ...row, text: heard, at: now });
      } else if (hearing && !(finished && grown) && next.failed) {
        // Voice failing mid-sentence keeps what was heard, so the words don't vanish unexplained.
        put(hearing.threadId, {
          id: `voice:lost:${hearing.rowId}`,
          rowId: hearing.rowId,
          role: "user",
          text: cutWords(hearing.text),
          at: hearing.at,
          lost: true,
        });
        changed = true;
      }

      if (threadId !== null)
        for (const words of next.unsent) {
          if (byThread.get(threadId)?.some((message) => message.id === words.id)) continue;
          const row =
            spoken.find((item) => item.id === words.id) ??
            spoken.findLast(
              (item) => item.spoken.messageId === undefined && item.text === words.text,
            );
          spoken = spoken.filter((item) => item !== row);
          put(threadId, {
            id: words.id,
            rowId: row?.rowId ?? (grown?.text === words.text ? grown.rowId : words.id),
            role: "user",
            text: words.cut ? cutWords(words.text) : words.text,
            at: DateTime.formatIso(DateTime.makeUnsafe(words.at)),
            lost: true,
          });
          changed = true;
        }

      const waits: string[] = [];
      spoken = spoken.flatMap((row) => {
        if (!row.spoken.sent || row.released || row.id === sending?.id) return [row];
        // Words the machine never took up as a turn have no message to wait for.
        if (row.spoken.turn === undefined) return [];
        waits.push(row.rowId);
        return [{ ...row, released: true as const }];
      });
      changed = setRows(spoken) || changed;
      // oxlint-disable-next-line effecttsgo/global-timers -- the session's clients call this outside an Effect runtime
      for (const rowId of waits) setTimeout(() => settle(rowId), LANDING_MS);
      if (changed) notify();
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
      const own = rows.filter((row) => row.threadId === threadId);
      const view = own.length > 0 ? [...said, ...own.map(shown)] : said;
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
