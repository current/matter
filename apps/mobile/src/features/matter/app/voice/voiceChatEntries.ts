import {
  landedVoiceRows,
  voiceCutText,
  type VoiceThreadMessage,
} from "@t3tools/client-runtime/matter/voice-transcript";
import {
  MessageId,
  ThreadId,
  TurnItemId,
  type OrchestrationV2ProjectedTurnItem,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";

type Entry = OrchestrationV2ProjectedTurnItem;

export interface VoiceNotes {
  /** Under a reply you cut off. */
  readonly cut: string;
  /** Under words Voice Mode stopped before sending. */
  readonly lost: string;
}

/** A voice message as the turn item a chat's own messages are, so its transcript draws it as one. */
export function voiceChatEntry(
  threadId: string,
  message: VoiceThreadMessage,
  notes: VoiceNotes,
): Entry {
  const thread = ThreadId.make(threadId);
  const id = TurnItemId.make(message.rowId);
  const at = DateTime.makeUnsafe(message.at);
  const base = {
    id,
    threadId: thread,
    runId: null,
    nodeId: null,
    providerThreadId: null,
    providerTurnId: null,
    nativeItemRef: null,
    parentItemId: null,
    ordinal: 0,
    status: "completed",
    title: null,
    startedAt: at,
    completedAt: at,
    updatedAt: at,
    messageId: MessageId.make(message.rowId),
    text: message.cut
      ? voiceCutText(message.text, `*${notes.cut}*`)
      : message.lost
        ? voiceCutText(message.text, notes.lost)
        : message.text,
  } as const;
  return {
    position: 0,
    visibility: "local",
    sourceThreadId: thread,
    sourceItemId: id,
    item:
      message.role === "user"
        ? {
            ...base,
            type: "user_message",
            createdBy: "user",
            creationSource: "mobile",
            inputIntent: "turn_start",
            attachments: [],
          }
        : { ...base, type: "assistant_message", streaming: false },
  };
}

const startMs = ({ item }: Entry) => DateTime.toEpochMillis(item.startedAt ?? item.updatedAt);

/** Voice Mode's messages in a chat, and the same ones as entries. */
export interface VoiceChatWords {
  readonly messages: ReadonlyArray<VoiceThreadMessage>;
  readonly entries: ReadonlyArray<Entry>;
}

export const userMessageIds = (entries: ReadonlyArray<Entry>): ReadonlyArray<string> =>
  entries.flatMap(({ item }) => (item.type === "user_message" ? [item.messageId] : []));

const NO_ROWS: ReadonlyMap<string, string> = new Map();

/**
 * The chat's entries with its voice messages between them, each after the last entry that started
 * before it. While earlier history is still on the server, the ones older than what is loaded wait
 * for it, or they would stand under the wrong messages. Words on their way stand last, where the
 * chat's own message for them will; once it is here it has their row (`spokenRows`, by message id).
 */
export function withVoiceEntries(
  entries: ReadonlyArray<Entry>,
  voice: VoiceChatWords,
  hasEarlier: boolean,
  /** The messages on the Queued line, which have no entry yet: that line shows those words. */
  queuedIds: ReadonlyArray<string> = [],
): { readonly entries: ReadonlyArray<Entry>; readonly spokenRows: ReadonlyMap<string, string> } {
  if (voice.messages.length === 0) return { entries, spokenRows: NO_ROWS };
  const landed = landedVoiceRows(voice.messages, [...userMessageIds(entries), ...queuedIds]);
  const said: Entry[] = [];
  const speaking: Entry[] = [];
  voice.messages.forEach((message, index) => {
    if (!landed.has(message.rowId)) (message.spoken ? speaking : said).push(voice.entries[index]!);
  });
  const merged: Entry[] = [];
  let rest = entries.length;
  for (let index = said.length - 1; index >= 0; index -= 1) {
    const message = said[index]!;
    const at = startMs(message);
    while (rest > 0 && startMs(entries[rest - 1]!) > at) merged.push(entries[(rest -= 1)]!);
    if (rest === 0 && hasEarlier) break;
    merged.push(message);
  }
  while (rest > 0) merged.push(entries[(rest -= 1)]!);
  return {
    entries: [...merged.reverse(), ...speaking],
    spokenRows: new Map(Array.from(landed, ([rowId, messageId]) => [messageId, rowId])),
  };
}
