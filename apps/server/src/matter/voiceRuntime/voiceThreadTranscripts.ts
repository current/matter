// Voice Mode turns said in a chat, kept per thread so the chat's timeline shows both sides as
// messages. Words said to the chat's own agent are real messages and are never kept here; these are
// from clients and sessions that spoke to the voice model instead.

export const VOICE_TRANSCRIPTS_FILENAME = "matter-voice-transcripts.json";

const MAX_THREADS = 200;
const MAX_MESSAGES_PER_THREAD = 200;
const MAX_TEXT_LENGTH = 8_000;

export interface VoiceTranscriptMessage {
  readonly id: string;
  readonly role: "user" | "assistant";
  readonly text: string;
  /** ISO time the message started; the timeline sorts by it. */
  readonly at: string;
  /** The reply was cut off by the user's words, so the timeline marks it unfinished. */
  readonly cut?: true;
}

export interface VoiceTranscriptFile {
  readonly threads: Readonly<
    Record<string, { readonly updatedAt: string; readonly messages: VoiceTranscriptMessage[] }>
  >;
}

export const EMPTY_VOICE_TRANSCRIPTS: VoiceTranscriptFile = { threads: {} };

const isMessage = (value: unknown): value is VoiceTranscriptMessage => {
  if (typeof value !== "object" || value === null) return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record.id === "string" &&
    record.id.length > 0 &&
    record.id.length <= 200 &&
    (record.role === "user" || record.role === "assistant") &&
    typeof record.text === "string" &&
    typeof record.at === "string" &&
    !Number.isNaN(Date.parse(record.at))
  );
};

/** Reads untrusted input (the file or a request body) into a message, or null. */
export function decodeVoiceTranscriptMessage(value: unknown): VoiceTranscriptMessage | null {
  if (!isMessage(value)) return null;
  return {
    id: value.id,
    role: value.role,
    text: value.text.slice(0, MAX_TEXT_LENGTH),
    at: value.at,
    ...((value as { cut?: unknown }).cut === true && value.role === "assistant"
      ? { cut: true as const }
      : {}),
  };
}

/**
 * An iPhone app from before chats took spoken words themselves still saves both sides of a session
 * here. They are real messages in the chat now, so keeping these would show everything twice.
 */
export const isRepeatedVoiceTranscript = (message: VoiceTranscriptMessage) =>
  message.id.startsWith("voice-ios-");

export const encodeVoiceTranscriptFile = (file: VoiceTranscriptFile) => JSON.stringify(file);

export function decodeVoiceTranscriptFile(raw: unknown): VoiceTranscriptFile {
  if (typeof raw !== "object" || raw === null) return EMPTY_VOICE_TRANSCRIPTS;
  const threads = (raw as { threads?: unknown }).threads;
  if (typeof threads !== "object" || threads === null) return EMPTY_VOICE_TRANSCRIPTS;
  const out: Record<string, { updatedAt: string; messages: VoiceTranscriptMessage[] }> = {};
  for (const [threadId, entry] of Object.entries(threads)) {
    if (typeof entry !== "object" || entry === null) continue;
    const { updatedAt, messages } = entry as { updatedAt?: unknown; messages?: unknown };
    if (typeof updatedAt !== "string" || !Array.isArray(messages)) continue;
    out[threadId] = {
      updatedAt,
      messages: messages.flatMap((message) => {
        const decoded = decodeVoiceTranscriptMessage(message);
        return decoded ? [decoded] : [];
      }),
    };
  }
  return { threads: out };
}

/** Adds a message or replaces the one with its id (a reply grows while it streams). */
export function upsertVoiceTranscriptMessage(
  file: VoiceTranscriptFile,
  threadId: string,
  message: VoiceTranscriptMessage,
  now: string,
): VoiceTranscriptFile {
  const previous = file.threads[threadId]?.messages ?? [];
  const index = previous.findIndex((item) => item.id === message.id);
  const messages =
    index === -1
      ? [...previous, message]
          .toSorted((left, right) => left.at.localeCompare(right.at))
          .slice(-MAX_MESSAGES_PER_THREAD)
      : previous.map((item, position) => (position === index ? message : item));
  const threads = { ...file.threads, [threadId]: { updatedAt: now, messages } };
  const kept = Object.entries(threads)
    .toSorted(([, left], [, right]) => right.updatedAt.localeCompare(left.updatedAt))
    .slice(0, MAX_THREADS);
  return { threads: Object.fromEntries(kept) };
}
