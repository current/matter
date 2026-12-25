import {
  createVoiceTranscriptStore,
  voiceCutText,
  VOICE_TRANSCRIPT_PATH,
  type VoiceThreadMessage,
  type VoiceTranscriptMessage,
} from "@t3tools/client-runtime/matter/voice-transcript";
import { type EnvironmentId, MessageId } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useEffect, useSyncExternalStore } from "react";

import { matterApiFetch } from "../addons/matterApi";
import { readPreparedConnection } from "../state/session";
import type { ChatMessage } from "../types";
import { asMatterApiConfig, buildVoiceApiConfig } from "./voiceApiConfig";
import {
  getVoiceApiConfig,
  getVoiceAssistantState,
  getVoiceFetchOverride,
  subscribeVoiceAssistantState,
} from "./voiceAssistantStore";

const EMPTY: ReadonlyArray<ChatMessage> = [];

const loaded = new Set<string>();
const store = createVoiceTranscriptStore();

async function request(environmentId: string, path: string): Promise<Response> {
  const prepared = readPreparedConnection(environmentId as EnvironmentId);
  const config = prepared
    ? buildVoiceApiConfig(prepared, window.location.origin)
    : await getVoiceApiConfig();
  const fetchImpl = getVoiceFetchOverride();
  return matterApiFetch(asMatterApiConfig(config), path, fetchImpl ? { fetchImpl } : {});
}

function mirrorSession() {
  const state = getVoiceAssistantState();
  store.update({
    threadId: state.scopedThread?.threadId ?? null,
    liveText: state.liveTranscript,
    sendingText: state.sendingWords ?? "",
    unsent: state.recentTurns.flatMap((turn) =>
      turn.unsent ? [{ id: `voice:${turn.id}`, text: turn.text, at: turn.timestamp }] : [],
    ),
    failed: state.phase === "error",
  });
}

let mirroring: (() => void) | null = null;

function subscribe(listener: () => void) {
  mirroring ??= subscribeVoiceAssistantState(mirrorSession);
  return store.subscribe(listener);
}

async function load(environmentId: string, threadId: string) {
  if (loaded.has(threadId)) return;
  loaded.add(threadId);
  try {
    const response = await request(
      environmentId,
      `${VOICE_TRANSCRIPT_PATH}?threadId=${encodeURIComponent(threadId)}`,
    );
    if (!response.ok) return;
    const body = (await response.json()) as { messages?: ReadonlyArray<VoiceTranscriptMessage> };
    store.add(threadId, body.messages ?? []);
  } catch {
    loaded.delete(threadId);
  }
}

interface Notes {
  readonly cut: string;
  readonly lost: string;
}

let shownNotes: Notes | null = null;
let views = new WeakMap<ReadonlyArray<VoiceThreadMessage>, ReadonlyArray<ChatMessage>>();

function toChatMessages(threadId: string, notes: Notes): ReadonlyArray<ChatMessage> {
  if (notes.cut !== shownNotes?.cut || notes.lost !== shownNotes.lost) {
    shownNotes = notes;
    views = new WeakMap();
  }
  const messages = store.messages(threadId);
  if (messages.length === 0) return EMPTY;
  const cached = views.get(messages);
  if (cached) return cached;
  const view = messages.map((message): ChatMessage => ({
    id: MessageId.make(message.rowId),
    role: message.role,
    text: message.cut
      ? voiceCutText(message.text, notes.cut)
      : message.lost
        ? voiceCutText(message.text, notes.lost)
        : message.text,
    runId: null,
    streaming: false,
    createdAt: message.at,
    updatedAt: message.at,
  }));
  views.set(messages, view);
  return view;
}

/** What Voice Mode adds to the chat, as timeline messages; older sessions' turns load on first use. */
export function useVoiceThreadMessages(
  environmentId: string,
  threadId: string | null,
): ReadonlyArray<ChatMessage> {
  const gt = useGT();
  const cut = gt({ context: "marks a spoken reply the user cut off" })`Interrupted`;
  const lost = gt({ context: "marks spoken words Voice Mode stopped before sending" })`Not sent`;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- fetches the chat's saved voice turns from the voice server once
  useEffect(() => {
    if (threadId !== null) void load(environmentId, threadId);
  }, [environmentId, threadId]);
  return useSyncExternalStore(
    subscribe,
    () => (threadId === null ? EMPTY : toChatMessages(threadId, { cut, lost })),
    () => EMPTY,
  );
}
