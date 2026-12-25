import {
  createVoiceTranscriptStore,
  landedVoiceRows,
  voiceCutText,
  VOICE_TRANSCRIPT_PATH,
  type VoiceThreadMessage,
  type VoiceTranscriptMessage,
} from "@t3tools/client-runtime/matter/voice-transcript";
import {
  EnvironmentId,
  MessageId,
  ThreadId,
  type OrchestrationV2ProjectedTurnItem,
} from "@t3tools/contracts";
import { getUserQueuedThreadRuns } from "@t3tools/client-runtime/state/thread-workflows";
import { useGT } from "gt-react";
import { useEffect, useSyncExternalStore } from "react";

import { matterApiFetch } from "../addons/matterApi";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { readPreparedConnection } from "../state/session";
import { environmentThreadDetails } from "../state/threads";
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

const userMessageIds = (rows: ReadonlyArray<OrchestrationV2ProjectedTurnItem>) =>
  rows.flatMap(({ item }) => (item.type === "user_message" ? [item.messageId] : []));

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
    userMessageIds: () => {
      const ref = state.scopedThread;
      if (!ref) return [];
      return userMessageIds(
        appAtomRegistry.get(
          environmentThreadDetails.visibleTurnItemsAtom({
            environmentId: EnvironmentId.make(ref.environmentId),
            threadId: ThreadId.make(ref.threadId),
          }),
        ),
      );
    },
    sending: state.sendingWords
      ? { ...state.sendingWords, id: `voice:${state.sendingWords.id}` }
      : null,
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
      ? voiceCutText(message.text, `*${notes.cut}*`)
      : message.lost
        ? voiceCutText(message.text, `*${notes.lost}*`)
        : message.text,
    runId: null,
    streaming: false,
    createdAt: message.at,
    updatedAt: message.at,
  }));
  views.set(messages, view);
  return view;
}

/**
 * What Voice Mode adds to the chat, as timeline messages; older sessions' turns load on first use.
 * Spoken words are left out from the render whose `serverRows` hold the chat's own message for them,
 * or whose `projection` has it queued, where the queue shows it.
 */
export function useVoiceThreadMessages(
  environmentId: string,
  threadId: string | null,
  serverRows: ReadonlyArray<OrchestrationV2ProjectedTurnItem>,
  projection: Parameters<typeof getUserQueuedThreadRuns>[0] | null,
): ReadonlyArray<ChatMessage> {
  const gt = useGT();
  const cut = gt({ context: "marks a spoken reply the user cut off" })`Interrupted`;
  const lost = gt({ context: "marks spoken words Voice Mode stopped before sending" })`Not sent`;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- fetches the chat's saved voice turns from the voice server once
  useEffect(() => {
    if (threadId !== null) void load(environmentId, threadId);
  }, [environmentId, threadId]);
  const messages = useSyncExternalStore(
    subscribe,
    () => (threadId === null ? EMPTY : toChatMessages(threadId, { cut, lost })),
    () => EMPTY,
  );
  if (threadId === null || messages.length === 0) return EMPTY;
  const landed = landedVoiceRows(store.messages(threadId), [
    ...userMessageIds(serverRows),
    ...(projection ? getUserQueuedThreadRuns(projection).map((run) => run.userMessageId) : []),
  ]);
  if (landed.size === 0) return messages;
  const shown = messages.filter((message) => !landed.has(message.id));
  return shown.length === 0 ? EMPTY : shown;
}
