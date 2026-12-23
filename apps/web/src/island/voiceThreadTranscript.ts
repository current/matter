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
const SAVE_DELAY_MS = 800;

const loaded = new Set<string>();
const environmentOf = new Map<string, string>();
const saveTimers = new Map<string, ReturnType<typeof setTimeout>>();
const store = createVoiceTranscriptStore({
  now: () => performance.now(),
  // Words that reached nobody stay on this device.
  onMessage: (threadId, message) => {
    if (!message.lost) scheduleSave(threadId, message);
  },
});

async function request(
  threadId: string,
  path: string,
  init?: { readonly method?: "GET" | "POST"; readonly body?: string },
): Promise<Response> {
  const environmentId = environmentOf.get(threadId);
  const prepared =
    environmentId === undefined ? null : readPreparedConnection(environmentId as EnvironmentId);
  const config = prepared
    ? buildVoiceApiConfig(prepared, window.location.origin)
    : await getVoiceApiConfig();
  const fetchImpl = getVoiceFetchOverride();
  return matterApiFetch(asMatterApiConfig(config), path, {
    ...(init?.method ? { method: init.method } : {}),
    ...(init?.body ? { headers: { "content-type": "application/json" }, body: init.body } : {}),
    ...(fetchImpl ? { fetchImpl } : {}),
  });
}

function scheduleSave(threadId: string, message: VoiceTranscriptMessage) {
  const key = `${threadId}\u0000${message.id}`;
  const pending = saveTimers.get(key);
  if (pending) clearTimeout(pending);
  saveTimers.set(
    key,
    setTimeout(() => {
      saveTimers.delete(key);
      const latest = store.message(threadId, message.id) ?? message;
      if (latest.lost) return;
      void request(threadId, VOICE_TRANSCRIPT_PATH, {
        method: "POST",
        body: JSON.stringify({ threadId, message: latest }),
      }).catch(() => undefined);
    }, SAVE_DELAY_MS),
  );
}

function mirrorLiveTurns() {
  const state = getVoiceAssistantState();
  const scope = state.scopedThread;
  const last = state.recentTurns.at(-1);
  if (scope) environmentOf.set(scope.threadId, scope.environmentId);
  store.update({
    threadId: scope?.threadId ?? null,
    // A bot's Talk turns are real messages in its chat already.
    turns: state.recentTurns.flatMap((turn) =>
      turn.role === "briefing" || turn.relayed
        ? []
        : [
            {
              id: `voice:${turn.id}`,
              role: turn.role,
              text: turn.text,
              at: turn.timestamp,
              ...(turn.unsent ? { lost: true as const } : {}),
            },
          ],
    ),
    replying:
      last?.role === "assistant" &&
      !last.relayed &&
      (state.phase === "thinking" || state.phase === "speaking"),
    speaking: state.speaking || state.phase === "speaking",
    interrupted: state.interrupted,
    liveText: state.liveTranscript || state.sendingWords || "",
    failed: state.phase === "error",
  });
}

let mirroring: (() => void) | null = null;

function subscribe(listener: () => void) {
  mirroring ??= subscribeVoiceAssistantState(mirrorLiveTurns);
  return store.subscribe(listener);
}

async function load(environmentId: string, threadId: string) {
  if (loaded.has(threadId)) return;
  loaded.add(threadId);
  environmentOf.set(threadId, environmentId);
  try {
    const response = await request(
      threadId,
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
    streaming: message.streaming,
    createdAt: message.at,
    updatedAt: message.at,
  }));
  views.set(messages, view);
  return view;
}

/** The chat's voice turns as timeline messages, loading the saved ones on first use. */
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
