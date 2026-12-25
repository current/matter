import {
  createVoiceTranscriptStore,
  type VoiceThreadMessage,
} from "@t3tools/client-runtime/matter/voice-transcript";
import type {
  EnvironmentId,
  OrchestrationV2ProjectedTurnItem,
  ScopedThreadRef,
} from "@t3tools/contracts";
import { useAtomValue } from "@effect/atom-react";
import { Atom } from "effect/reactivity";
import { useGT } from "gt-react-native";
import { useEffect, useSyncExternalStore } from "react";

import { appAtomRegistry } from "../../../../state/atom-registry";
import { connectedEnvironmentIdsAtom } from "../../../../state/presentation";
import { readableConnection } from "../api/matterHttp";
import { voiceChatEntry, type VoiceChatWords, type VoiceNotes } from "./voiceChatEntries";
import { readVoiceTranscript } from "./voiceRuntimeApi";

/** What Voice Mode adds to each chat, heard on this device or read from its machine. */
export const voiceTranscript = createVoiceTranscriptStore();

type Entry = OrchestrationV2ProjectedTurnItem;
const NO_ENTRIES: ReadonlyArray<Entry> = [];
const NO_MESSAGES: ReadonlyArray<VoiceThreadMessage> = [];

/** Entries by message, so words being heard change their own row and no other. */
const kept = new Map<string, { readonly message: VoiceThreadMessage; readonly entry: Entry }>();
const lists = new WeakMap<ReadonlyArray<VoiceThreadMessage>, ReadonlyArray<Entry>>();
let keptNotes: VoiceNotes | null = null;

function entriesOf(
  threadId: string,
  messages: ReadonlyArray<VoiceThreadMessage>,
  notes: VoiceNotes,
): ReadonlyArray<Entry> {
  if (messages.length === 0) return NO_ENTRIES;
  const sameNotes = keptNotes?.cut === notes.cut && keptNotes.lost === notes.lost;
  if (!sameNotes) kept.clear();
  keptNotes = notes;
  const cached = sameNotes ? lists.get(messages) : undefined;
  if (cached) return cached;
  const entries = messages.map((message) => {
    const key = `${threadId}\u0000${message.rowId}`;
    const before = kept.get(key);
    if (
      before &&
      before.message.id === message.id &&
      before.message.text === message.text &&
      before.message.cut === message.cut &&
      before.message.lost === message.lost
    )
      return before.entry;
    const entry = voiceChatEntry(threadId, message, notes);
    kept.set(key, { message, entry });
    return entry;
  });
  lists.set(messages, entries);
  return entries;
}

/** A machine reads as connected before its session settles, so a read waits for both. */
const readableAtom = Atom.family((environmentId: EnvironmentId | null) =>
  Atom.make(
    (get) =>
      environmentId !== null &&
      get(connectedEnvironmentIdsAtom).includes(environmentId) &&
      readableConnection(get, environmentId) !== null,
  ),
);

const NOTHING_SAID: VoiceChatWords = { messages: NO_MESSAGES, entries: NO_ENTRIES };

/** What Voice Mode adds to a chat beside its own messages, as entries of its transcript. */
export function useVoiceChatEntries(thread: ScopedThreadRef | null): VoiceChatWords {
  const gt = useGT();
  const threadId = thread?.threadId ?? null;
  const environmentId = thread?.environmentId ?? null;
  const readable = useAtomValue(readableAtom(environmentId));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the chat's saved voice turns from its machine as it opens, and again once that machine is back
  useEffect(() => {
    if (threadId === null || environmentId === null || !readable) return;
    const prepared = readableConnection((atom) => appAtomRegistry.get(atom), environmentId);
    if (!prepared) return;
    // A machine too old to keep them, or one that went away, leaves the chat as it is.
    void readVoiceTranscript(prepared, threadId).then(
      (messages) => voiceTranscript.add(threadId, messages),
      () => undefined,
    );
  }, [environmentId, threadId, readable]);
  const messages = useSyncExternalStore(voiceTranscript.subscribe, () =>
    threadId === null ? NO_MESSAGES : voiceTranscript.messages(threadId),
  );
  if (threadId === null || messages.length === 0) return NOTHING_SAID;
  const entries = entriesOf(threadId, messages, {
    cut: gt({ context: "marks a spoken reply the user cut off" })`Interrupted`,
    lost: gt({
      context: "marks spoken words Voice Mode stopped before sending",
    })`Not sent`,
  });
  return { messages, entries };
}
