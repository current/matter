import { MessageId } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useEffect, useSyncExternalStore } from "react";

import type { ChatMessage } from "../types";
import {
  getVoiceApiConfig,
  getVoiceAssistantState,
  getVoiceFetch,
  subscribeVoiceAssistantState,
} from "./voiceAssistantStore";

// Voice Mode turns said in a chat land in its timeline as ordinary user and assistant messages,
// as ChatGPT's in-chat voice does. The voice server keeps them per thread; this module mirrors the
// live turns in and loads the saved ones. They never reach the thread's agent.

interface TranscriptMessage {
  readonly id: string;
  readonly role: "user" | "assistant";
  readonly text: string;
  readonly at: string;
  readonly cut?: true;
}

const EMPTY: ReadonlyArray<ChatMessage> = [];
const LIVE_ID = "voice:live";
const SAVE_DELAY_MS = 800;

const byThread = new Map<string, ReadonlyArray<TranscriptMessage>>();
const viewByThread = new Map<string, ReadonlyArray<ChatMessage>>();
const loaded = new Set<string>();
const listeners = new Set<() => void>();
/** Which thread each live turn was said in, fixed when it first appears. */
const turnThread = new Map<string, string>();
const saveTimers = new Map<string, ReturnType<typeof setTimeout>>();
let streamingId: string | null = null;
/** Replies the user cut off; marked on the moment the runtime reports the interruption. */
const cutTurns = new Set<string>();
let wasInterrupted = false;
/** Your words while you are still saying them: one growing bubble, never saved. */
let live: { readonly threadId: string; readonly text: string; readonly at: string } | null = null;

function notify() {
  for (const listener of listeners) listener();
}

function put(threadId: string, message: TranscriptMessage) {
  const previous = byThread.get(threadId) ?? [];
  const index = previous.findIndex((item) => item.id === message.id);
  if (
    index !== -1 &&
    previous[index]!.text === message.text &&
    previous[index]!.cut === message.cut
  )
    return false;
  const next =
    index === -1
      ? [...previous, message].toSorted((left, right) => left.at.localeCompare(right.at))
      : previous.map((item, position) => (position === index ? message : item));
  byThread.set(threadId, next);
  viewByThread.delete(threadId);
  return true;
}

async function request(path: string, init?: RequestInit): Promise<Response> {
  const config = await getVoiceApiConfig();
  return getVoiceFetch()(`${config.baseUrl}${path}`, {
    ...init,
    headers: { ...config.headers, ...(init?.body ? { "content-type": "application/json" } : {}) },
    ...(config.credentials ? { credentials: config.credentials } : {}),
  });
}

function scheduleSave(threadId: string, message: TranscriptMessage) {
  const key = `${threadId}\u0000${message.id}`;
  const pending = saveTimers.get(key);
  if (pending) clearTimeout(pending);
  saveTimers.set(
    key,
    setTimeout(() => {
      saveTimers.delete(key);
      const latest = byThread.get(threadId)?.find((item) => item.id === message.id) ?? message;
      void request("/api/mattr/voice-assistant/thread-transcript", {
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
  const streaming =
    last?.role === "assistant" && (state.phase === "thinking" || state.phase === "speaking")
      ? last.id
      : null;
  let changed = streaming !== streamingId;
  streamingId = streaming;
  if (state.interrupted && !wasInterrupted) {
    const reply = state.recentTurns.findLast((turn) => turn.role === "assistant");
    if (reply) cutTurns.add(reply.id);
  }
  wasInterrupted = state.interrupted;
  const liveText = state.liveTranscript?.trim() ?? "";
  const nextLive =
    liveText && scope
      ? {
          threadId: scope.threadId,
          text: liveText,
          at: live?.threadId === scope.threadId ? live.at : new Date().toISOString(),
        }
      : null;
  if (nextLive?.text !== live?.text || nextLive?.threadId !== live?.threadId) {
    if (live) viewByThread.delete(live.threadId);
    live = nextLive;
    changed = true;
  }
  for (const turn of state.recentTurns) {
    if (turn.role === "briefing" || !turn.text.trim()) continue;
    let threadId = turnThread.get(turn.id);
    if (threadId === undefined) {
      // A turn said with no chat in scope stays out of every timeline, even one opened later.
      threadId = scope?.threadId ?? "";
      turnThread.set(turn.id, threadId);
    }
    if (threadId === "") continue;
    const message: TranscriptMessage = {
      id: `voice:${turn.id}`,
      role: turn.role,
      text: turn.text,
      at: new Date(turn.timestamp).toISOString(),
      ...(cutTurns.has(turn.id) ? { cut: true as const } : {}),
    };
    if (put(threadId, message)) {
      changed = true;
      scheduleSave(threadId, message);
    }
  }
  if (changed) {
    viewByThread.clear();
    notify();
  }
}

let mirroring: (() => void) | null = null;

function subscribe(listener: () => void) {
  listeners.add(listener);
  mirroring ??= subscribeVoiceAssistantState(mirrorLiveTurns);
  return () => {
    listeners.delete(listener);
  };
}

async function load(threadId: string) {
  if (loaded.has(threadId)) return;
  loaded.add(threadId);
  try {
    const response = await request(
      `/api/mattr/voice-assistant/thread-transcript?threadId=${encodeURIComponent(threadId)}`,
    );
    if (!response.ok) return;
    const body = (await response.json()) as { messages?: ReadonlyArray<TranscriptMessage> };
    let changed = false;
    for (const message of body.messages ?? []) {
      if (byThread.get(threadId)?.some((item) => item.id === message.id)) continue;
      changed = put(threadId, message) || changed;
    }
    if (changed) notify();
  } catch {
    loaded.delete(threadId);
  }
}

/** A cut reply ends where it stopped, with a note saying so. */
function cutText(text: string, note: string): string {
  return `${text.trim().replace(/[\s.,;:!?…]+$/u, "")}…\n\n*${note}*`;
}

let cutNote = "";

function toChatMessages(threadId: string, note: string): ReadonlyArray<ChatMessage> {
  if (note !== cutNote) {
    cutNote = note;
    viewByThread.clear();
  }
  const cached = viewByThread.get(threadId);
  if (cached) return cached;
  const saved = byThread.get(threadId) ?? [];
  const messages: ReadonlyArray<TranscriptMessage> =
    live?.threadId === threadId
      ? [...saved, { id: LIVE_ID, role: "user", text: live.text, at: live.at }]
      : saved;
  const view =
    messages.length === 0
      ? EMPTY
      : messages.map((message): ChatMessage => ({
          id: MessageId.make(message.id),
          role: message.role,
          text: message.cut ? cutText(message.text, note) : message.text,
          runId: null,
          streaming: message.id === `voice:${streamingId}`,
          createdAt: message.at,
          updatedAt: message.at,
        }));
  viewByThread.set(threadId, view);
  return view;
}

/** The chat's voice turns as timeline messages, loading the saved ones on first use. */
export function useVoiceThreadMessages(threadId: string | null): ReadonlyArray<ChatMessage> {
  const gt = useGT();
  const note = gt({ context: "marks a spoken reply the user cut off" })`Interrupted`;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- fetches the chat's saved voice turns from the voice server once
  useEffect(() => {
    if (threadId !== null) void load(threadId);
  }, [threadId]);
  return useSyncExternalStore(
    subscribe,
    () => (threadId === null ? EMPTY : toChatMessages(threadId, note)),
    () => EMPTY,
  );
}
