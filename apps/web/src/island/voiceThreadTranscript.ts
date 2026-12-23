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

// Voice Mode turns said in a chat land in its timeline as ordinary user and assistant messages,
// as ChatGPT's in-chat voice does. The chat's own machine keeps them per thread; this module mirrors the
// live turns in and loads the saved ones. They never reach the thread's agent.

interface TranscriptMessage {
  readonly id: string;
  readonly role: "user" | "assistant";
  readonly text: string;
  readonly at: string;
  readonly cut?: true;
  /** Words that reached nobody; kept on this device only, marked unsent. */
  readonly lost?: true;
}

const EMPTY: ReadonlyArray<ChatMessage> = [];
/** The bubble that grows while you speak. */
export const VOICE_LIVE_ID = "voice:live";
const SAVE_DELAY_MS = 800;

const byThread = new Map<string, ReadonlyArray<TranscriptMessage>>();
const viewByThread = new Map<string, ReadonlyArray<ChatMessage>>();
const loaded = new Set<string>();
const listeners = new Set<() => void>();
/** Which thread each live turn was said in, fixed when it first appears. */
const turnThread = new Map<string, string>();
const environmentOf = new Map<string, string>();
const saveTimers = new Map<string, ReturnType<typeof setTimeout>>();
let streamingId: string | null = null;
/** Replies the user cut off, and how much of each had been shown when they did. */
const cutAt = new Map<string, number>();
let wasInterrupted = false;

// A reply's text arrives well before it is spoken, so the bubble shows it at a speaking pace
// from when playback starts, as ChatGPT's does; a cut then ends where the voice stopped.
const REVEAL_CHARS_PER_MS = 0.016;
const REVEAL_LEAD_CHARS = 8;
const REVEAL_TICK_MS = 100;
/** How long a reply that stops playing keeps its shown length, for an interruption to land. */
const REVEAL_SETTLE_MS = 300;
const spokenFrom = new Map<string, number>();
const shownChars = new Map<string, number>();
const settlingUntil = new Map<string, number>();
let revealTimer: ReturnType<typeof setInterval> | null = null;

/** The prefix of a reply played so far, ending on a whole word. */
function pacedLength(text: string, startedAt: number, now: number): number {
  const target = REVEAL_LEAD_CHARS + (now - startedAt) * REVEAL_CHARS_PER_MS;
  if (target >= text.length) return text.length;
  const space = text.lastIndexOf(" ", Math.floor(target));
  return space > 0 ? space : 0;
}

function replyText(turnId: string, text: string, streaming: boolean, now: number): string {
  const cut = cutAt.get(turnId);
  if (cut !== undefined) return text.slice(0, cut);
  const startedAt = spokenFrom.get(turnId);
  if (streaming) {
    // Not spoken yet: the bubble waits for the voice.
    if (startedAt === undefined) return "";
    const length = pacedLength(text, startedAt, now);
    shownChars.set(turnId, length);
    return text.slice(0, length);
  }
  const settle = settlingUntil.get(turnId);
  if (settle !== undefined && now < settle) return text.slice(0, shownChars.get(turnId) ?? 0);
  return text;
}

function syncRevealTimer(needed: boolean) {
  if (needed && revealTimer === null) {
    revealTimer = setInterval(mirrorLiveTurns, REVEAL_TICK_MS);
  } else if (!needed && revealTimer !== null) {
    clearInterval(revealTimer);
    revealTimer = null;
  }
}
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
    previous[index]!.cut === message.cut &&
    previous[index]!.lost === message.lost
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

function scheduleSave(threadId: string, message: TranscriptMessage) {
  const key = `${threadId}\u0000${message.id}`;
  const pending = saveTimers.get(key);
  if (pending) clearTimeout(pending);
  saveTimers.set(
    key,
    setTimeout(() => {
      saveTimers.delete(key);
      const latest = byThread.get(threadId)?.find((item) => item.id === message.id) ?? message;
      if (latest.lost) return;
      void request(threadId, "/api/mattr/voice-assistant/thread-transcript", {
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
  const now = performance.now();
  let changed = streaming !== streamingId;
  if (streamingId !== null && streaming !== streamingId && spokenFrom.has(streamingId)) {
    settlingUntil.set(streamingId, now + REVEAL_SETTLE_MS);
    setTimeout(mirrorLiveTurns, REVEAL_SETTLE_MS + 10);
  }
  streamingId = streaming;
  if (
    streaming !== null &&
    !spokenFrom.has(streaming) &&
    (state.speaking || state.phase === "speaking")
  )
    spokenFrom.set(streaming, now);
  if (state.interrupted && !wasInterrupted) {
    const reply = state.recentTurns.findLast((turn) => turn.role === "assistant");
    if (reply && !cutAt.has(reply.id))
      cutAt.set(reply.id, spokenFrom.has(reply.id) ? (shownChars.get(reply.id) ?? 0) : 0);
  }
  wasInterrupted = state.interrupted;
  const liveText = (state.liveTranscript || state.sendingWords)?.trim() ?? "";
  const nextLive =
    liveText && scope
      ? {
          threadId: scope.threadId,
          text: liveText,
          at: live?.threadId === scope.threadId ? live.at : new Date().toISOString(),
        }
      : null;
  if (nextLive?.text !== live?.text || nextLive?.threadId !== live?.threadId) {
    // Voice failing mid-sentence keeps what was heard, so the words don't vanish unexplained.
    if (live && !nextLive && state.phase === "error")
      put(live.threadId, {
        id: `voice:lost:${live.at}`,
        role: "user",
        text: live.text,
        at: live.at,
        lost: true,
      });
    if (live) viewByThread.delete(live.threadId);
    live = nextLive;
    changed = true;
  }
  let revealing = false;
  for (const turn of state.recentTurns) {
    // A bot's Talk turns are real messages in its chat already.
    if (turn.role === "briefing" || turn.relayed) continue;
    const text =
      turn.role === "assistant"
        ? replyText(turn.id, turn.text, turn.id === streaming, now)
        : turn.text;
    if (turn.role === "assistant" && text.length < turn.text.length && !cutAt.has(turn.id))
      revealing = true;
    if (!text.trim()) continue;
    let threadId = turnThread.get(turn.id);
    if (threadId === undefined) {
      // A turn said with no chat in scope stays out of every timeline, even one opened later.
      threadId = scope?.threadId ?? "";
      if (scope) environmentOf.set(scope.threadId, scope.environmentId);
      turnThread.set(turn.id, threadId);
    }
    if (threadId === "") continue;
    const message: TranscriptMessage = {
      id: `voice:${turn.id}`,
      role: turn.role,
      text,
      at: new Date(turn.timestamp).toISOString(),
      ...(cutAt.has(turn.id) ? { cut: true as const } : {}),
      ...(turn.unsent ? { lost: true as const } : {}),
    };
    if (put(threadId, message)) {
      changed = true;
      // Words kept from a bot's Talk stay on this device, as words Voice lost do.
      if (!turn.unsent) scheduleSave(threadId, message);
    }
  }
  syncRevealTimer(revealing && streaming !== null);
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

async function load(environmentId: string, threadId: string) {
  if (loaded.has(threadId)) return;
  loaded.add(threadId);
  environmentOf.set(threadId, environmentId);
  try {
    const response = await request(
      threadId,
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

/** A cut reply or lost words end where they stopped, with a note saying so. */
function cutText(text: string, note: string): string {
  const words = text.trim();
  const shown = /[.!?]$/u.test(words) ? words : `${words.replace(/[\s,;:…]+$/u, "")}…`;
  return `${shown}\n\n*${note}*`;
}

interface Notes {
  readonly cut: string;
  readonly lost: string;
}

let shownNotes: Notes | null = null;

function toChatMessages(threadId: string, notes: Notes): ReadonlyArray<ChatMessage> {
  if (notes.cut !== shownNotes?.cut || notes.lost !== shownNotes.lost) {
    shownNotes = notes;
    viewByThread.clear();
  }
  const cached = viewByThread.get(threadId);
  if (cached) return cached;
  const saved = byThread.get(threadId) ?? [];
  const messages: ReadonlyArray<TranscriptMessage> =
    live?.threadId === threadId
      ? [...saved, { id: VOICE_LIVE_ID, role: "user", text: live.text, at: live.at }]
      : saved;
  const view =
    messages.length === 0
      ? EMPTY
      : messages.map((message): ChatMessage => ({
          id: MessageId.make(message.id),
          role: message.role,
          text: message.cut
            ? cutText(message.text, notes.cut)
            : message.lost
              ? cutText(message.text, notes.lost)
              : message.text,
          runId: null,
          streaming: message.id === `voice:${streamingId}`,
          createdAt: message.at,
          updatedAt: message.at,
        }));
  viewByThread.set(threadId, view);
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
