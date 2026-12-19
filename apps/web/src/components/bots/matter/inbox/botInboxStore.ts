import {
  MatterBotCard,
  MatterBotInboxReply,
  MatterBotInboxSnooze,
  MatterBotNotifyLevel,
  type EnvironmentId,
  type MatterBotInbox,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { useSyncExternalStore } from "react";

import { matterApiFetch, type MatterApiConfig } from "../../../../addons/matterApi";

/**
 * Each computer's bot inbox (open cards, snoozes, notification levels, newest replies), read once
 * and again on every `changed` ping of its stream while anything holds it.
 */

export interface HostInbox {
  readonly environmentId: EnvironmentId;
  readonly config: MatterApiConfig;
  readonly status: "loading" | "ready" | "error";
  readonly failure: "unreachable" | "outdated" | "disabled" | null;
  /** The last inbox read; after a failed read it is what the host said before, not now. */
  readonly inbox: MatterBotInbox | null;
}

interface Entry {
  host: HostInbox;
  retainers: number;
  controller: AbortController | null;
  reconnect: ReturnType<typeof setTimeout> | null;
  reading: Promise<void> | null;
  again: boolean;
}

const ANSWER_MS = 20_000;
const SILENCE_MS = 60_000;
const BASE = "/api/mattr/native-bots/inbox";

const entries = new Map<EnvironmentId, Entry>();
const listeners = new Set<() => void>();
let snapshot: ReadonlyMap<EnvironmentId, HostInbox> = new Map();

function publish() {
  snapshot = new Map([...entries].map(([id, entry]) => [id, entry.host]));
  for (const listener of listeners) listener();
}

const Envelope = Schema.Struct({
  cards: Schema.Array(Schema.Unknown),
  snoozes: Schema.Array(MatterBotInboxSnooze),
  notifications: Schema.Record(Schema.String, MatterBotNotifyLevel),
  replies: Schema.Array(MatterBotInboxReply),
});
const decodeEnvelope = Schema.decodeUnknownSync(Envelope);
const decodeCard = Schema.decodeUnknownOption(MatterBotCard);

/** A card kind this client can't draw (a newer host's) is left out, not the whole inbox. */
function decodeInbox(raw: unknown): MatterBotInbox {
  const envelope = decodeEnvelope(raw);
  return {
    ...envelope,
    cards: envelope.cards.flatMap((card) => Option.toArray(decodeCard(card))),
  };
}

function update(entry: Entry, patch: Partial<HostInbox>) {
  entry.host = { ...entry.host, ...patch };
  publish();
}

/** One read at a time; a ping during a read reads once more after it. */
function read(entry: Entry): Promise<void> {
  if (entry.reading) {
    entry.again = true;
    return entry.reading;
  }
  const signal = entry.controller?.signal;
  entry.reading = (async () => {
    do {
      entry.again = false;
      try {
        const response = await matterApiFetch(entry.host.config, BASE, {
          answerWithinMs: ANSWER_MS,
          ...(signal ? { signal } : {}),
        });
        if (response.status === 404) {
          const body: unknown = await response.json().catch(() => null);
          if (signal?.aborted) return;
          const disabled =
            typeof body === "object" &&
            body !== null &&
            "error" in body &&
            body.error === "disabled";
          update(
            entry,
            disabled
              ? { status: "error", failure: "disabled", inbox: null }
              : { status: "error", failure: "outdated" },
          );
          continue;
        }
        if (!response.ok) throw new Error(`inbox_${response.status}`);
        const inbox = decodeInbox(await response.json());
        if (signal?.aborted) return;
        update(entry, { status: "ready", failure: null, inbox });
      } catch {
        if (signal?.aborted) return;
        update(entry, { status: "error", failure: "unreachable" });
      }
    } while (entry.again && !signal?.aborted);
  })().finally(() => {
    entry.reading = null;
  });
  return entry.reading;
}

async function follow(entry: Entry, signal: AbortSignal) {
  const response = await matterApiFetch(entry.host.config, `${BASE}/events`, {
    headers: { accept: "text/event-stream" },
    signal,
    answerWithinMs: ANSWER_MS,
  });
  if (!response.ok || !response.body) {
    void response.body?.cancel().catch(() => {});
    throw new Error(`inbox_events_${response.status}`);
  }
  // No replay: what changed before the stream opened is read once it is open.
  void read(entry);
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let pending: ReturnType<typeof setTimeout> | null = null;
  try {
    while (true) {
      const silent = setTimeout(() => void reader.cancel().catch(() => {}), SILENCE_MS);
      const { value, done } = await reader.read().finally(() => clearTimeout(silent));
      if (done) return;
      if (!value.includes("data:")) continue;
      // Pings come in bursts (a run's end, its card, its reply): read once they settle.
      if (pending) clearTimeout(pending);
      pending = setTimeout(() => {
        pending = null;
        void read(entry);
      }, 150);
    }
  } finally {
    if (pending) clearTimeout(pending);
  }
}

async function sync(entry: Entry, signal: AbortSignal, failures = 0) {
  let next = 0;
  try {
    await follow(entry, signal);
  } catch {
    next = failures + 1;
  }
  if (signal.aborted) return;
  void read(entry);
  entry.reconnect = setTimeout(
    () => {
      entry.reconnect = null;
      void sync(entry, signal, next);
    },
    Math.min(30_000, 1_000 * 2 ** next),
  );
}

function stop(entry: Entry) {
  entry.controller?.abort();
  if (entry.reconnect !== null) clearTimeout(entry.reconnect);
  entry.reconnect = null;
}

export function retryBotInbox() {
  for (const entry of entries.values()) {
    if (entry.reconnect !== null && entry.controller) {
      clearTimeout(entry.reconnect);
      entry.reconnect = null;
      void sync(entry, entry.controller.signal);
    }
    if (entry.host.status === "error" && entry.host.failure !== "disabled")
      update(entry, { status: "loading", failure: null });
    void read(entry);
  }
}

/** Holds a computer's inbox live; a new config (new credentials) starts it over. */
export function retainBotInbox(environmentId: EnvironmentId, config: MatterApiConfig) {
  let entry = entries.get(environmentId);
  if (entry && entry.host.config !== config) {
    stop(entry);
    entries.delete(environmentId);
    entry = undefined;
  }
  if (!entry) {
    entry = {
      host: { environmentId, config, status: "loading", failure: null, inbox: null },
      retainers: 0,
      controller: null,
      reconnect: null,
      reading: null,
      again: false,
    };
    if (entries.size === 0) {
      window.addEventListener("focus", retryBotInbox);
      window.addEventListener("online", retryBotInbox);
    }
    entries.set(environmentId, entry);
    publish();
  }
  const held = entry;
  held.retainers += 1;
  if (held.retainers === 1) {
    held.controller = new AbortController();
    void sync(held, held.controller.signal);
  }
  return () => {
    held.retainers = Math.max(0, held.retainers - 1);
    if (held.retainers > 0) return;
    stop(held);
    held.controller = null;
    if (entries.get(environmentId) === held) {
      entries.delete(environmentId);
      if (entries.size === 0) {
        window.removeEventListener("focus", retryBotInbox);
        window.removeEventListener("online", retryBotInbox);
      }
      publish();
    }
  };
}

export const getBotInboxHosts = () => snapshot;

export function useBotInboxHosts(): ReadonlyMap<EnvironmentId, HostInbox> {
  return useSyncExternalStore((listener) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }, getBotInboxHosts);
}

async function post(environmentId: EnvironmentId, path: string, body: unknown) {
  const entry = entries.get(environmentId);
  if (!entry) throw new Error("not_connected");
  const response = await matterApiFetch(entry.host.config, path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    answerWithinMs: ANSWER_MS,
  });
  if (!response.ok) throw new Error(`inbox_post_${response.status}`);
  return entry;
}

/** Shown at once; the host's answer (or a failed write's re-read) settles it. */
export async function snoozeBotInboxItem(
  environmentId: EnvironmentId,
  key: string,
  until: string | null,
): Promise<boolean> {
  const entry = entries.get(environmentId);
  if (entry?.host.inbox) {
    const snoozes = entry.host.inbox.snoozes.filter((snooze) => snooze.key !== key);
    update(entry, {
      inbox: { ...entry.host.inbox, snoozes: until ? [...snoozes, { key, until }] : snoozes },
    });
  }
  try {
    await post(environmentId, `${BASE}/snooze`, { key, until });
    return true;
  } catch {
    if (entry) void read(entry);
    return false;
  }
}

export async function setBotNotifyLevel(
  environmentId: EnvironmentId,
  botId: string,
  level: MatterBotNotifyLevel,
): Promise<boolean> {
  const entry = entries.get(environmentId);
  if (entry?.host.inbox) {
    const { [botId]: _previous, ...others } = entry.host.inbox.notifications;
    update(entry, {
      inbox: {
        ...entry.host.inbox,
        notifications: level === "all" ? others : { ...others, [botId]: level },
      },
    });
  }
  try {
    await post(environmentId, `/api/mattr/native-bots/${encodeURIComponent(botId)}/notifications`, {
      level,
    });
    return true;
  } catch {
    if (entry) void read(entry);
    return false;
  }
}
