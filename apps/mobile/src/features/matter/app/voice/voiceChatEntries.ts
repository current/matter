import {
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
    status: message.streaming ? "running" : "completed",
    title: null,
    startedAt: at,
    completedAt: message.streaming ? null : at,
    updatedAt: at,
    messageId: MessageId.make(message.rowId),
    text: message.cut
      ? voiceCutText(message.text, notes.cut)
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
        : { ...base, type: "assistant_message", streaming: message.streaming },
  };
}

const startMs = ({ item }: Entry) => DateTime.toEpochMillis(item.startedAt ?? item.updatedAt);

/**
 * The chat's entries with its voice messages between them, each after the last entry that started
 * before it. While earlier history is still on the server, the ones older than what is loaded wait
 * for it, or they would stand under the wrong messages.
 */
export function withVoiceEntries(
  entries: ReadonlyArray<Entry>,
  voice: ReadonlyArray<Entry>,
  hasEarlier: boolean,
): ReadonlyArray<Entry> {
  if (voice.length === 0) return entries;
  const merged: Entry[] = [];
  let rest = entries.length;
  for (let index = voice.length - 1; index >= 0; index -= 1) {
    const said = voice[index]!;
    const at = startMs(said);
    while (rest > 0 && startMs(entries[rest - 1]!) > at) merged.push(entries[(rest -= 1)]!);
    if (rest === 0 && hasEarlier) break;
    merged.push(said);
  }
  while (rest > 0) merged.push(entries[(rest -= 1)]!);
  return merged.reverse();
}
