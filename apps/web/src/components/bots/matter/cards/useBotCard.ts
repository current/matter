import { isNewerBotCard } from "@t3tools/client-runtime/matter/bot-cards";
import type {
  MatterBotCard,
  MatterBotCardActionRequest,
  MatterBotCardEvent,
} from "@t3tools/contracts/matterBotCards";
import { useEffect, useSyncExternalStore } from "react";

import { matterApiFetch, type MatterApiConfig } from "../../../../addons/matterApi";
import { randomUUID } from "../../../../lib/utils";

/**
 * Live bot cards, per host and bot: read by id, kept current by the bot's card stream. Two copies
 * of a card keep the higher revision, then the later `updatedAt`.
 */

export interface BotCardView {
  readonly card: MatterBotCard | null;
  readonly load: "loading" | "ready" | "missing" | "error";
}

const LOADING: BotCardView = { card: null, load: "loading" };
const ANSWER_MS = 20_000;
/** An action waits for its provider, which can take a minute; giving up sooner cuts the send off. */
const ACTION_ANSWER_MS = 90_000;
// The stream carries a ping every 20 s: this long with nothing at all and it is dead.
const SILENCE_MS = 60_000;
const BATCH = 50;

interface BotCards {
  readonly config: MatterApiConfig;
  readonly botId: string;
  views: Map<string, BotCardView>;
  readonly wanted: Set<string>;
  readonly queued: Set<string>;
  flushing: boolean;
  retainers: number;
  controller: AbortController | null;
  readonly listeners: Set<() => void>;
}

const stores = new Map<string, BotCards>();

function storeFor(config: MatterApiConfig, botId: string): BotCards {
  const key = `${config.baseUrl}\u0000${botId}`;
  const known = stores.get(key);
  // A new config object means new credentials for the same host: start over with it.
  if (known && known.config === config) return known;
  known?.controller?.abort();
  const store: BotCards = {
    config,
    botId,
    views: new Map(),
    wanted: new Set(),
    queued: new Set(),
    flushing: false,
    retainers: 0,
    controller: null,
    listeners: new Set(),
  };
  stores.set(key, store);
  return store;
}

function setView(store: BotCards, id: string, view: BotCardView) {
  const next = new Map(store.views);
  next.set(id, view);
  store.views = next;
  for (const listener of store.listeners) listener();
}

/** A copy from the host; one older than what is shown is dropped. */
function upsert(store: BotCards, card: MatterBotCard) {
  const shown = store.views.get(card.id)?.card ?? null;
  if (!isNewerBotCard(card, shown)) return;
  setView(store, card.id, { card, load: "ready" });
}

const cardsPath = (botId: string) => `/api/mattr/native-bots/${encodeURIComponent(botId)}/cards`;

async function readCards(store: BotCards, ids: readonly string[], signal?: AbortSignal) {
  for (let start = 0; start < ids.length; start += BATCH) {
    const batch = ids.slice(start, start + BATCH);
    const query = batch.map((id) => `id=${encodeURIComponent(id)}`).join("&");
    try {
      const response = await matterApiFetch(store.config, `${cardsPath(store.botId)}?${query}`, {
        answerWithinMs: ANSWER_MS,
        ...(signal ? { signal } : {}),
      });
      if (!response.ok) throw new Error(`cards_${response.status}`);
      const { cards } = (await response.json()) as { readonly cards: readonly MatterBotCard[] };
      for (const card of cards) upsert(store, card);
      for (const id of batch) {
        if (!cards.some((card) => card.id === id) && !store.views.get(id)?.card)
          setView(store, id, { card: null, load: "missing" });
      }
    } catch {
      if (signal?.aborted) return;
      for (const id of batch) {
        if (!store.views.get(id)?.card) setView(store, id, { card: null, load: "error" });
      }
    }
  }
}

/** Ids asked for in one render pass go out as one request. */
function request(store: BotCards, id: string) {
  if (store.wanted.has(id) && store.views.get(id)?.load !== "error") return;
  store.wanted.add(id);
  store.queued.add(id);
  if (store.flushing) return;
  store.flushing = true;
  queueMicrotask(() => {
    store.flushing = false;
    const ids = [...store.queued];
    store.queued.clear();
    void readCards(store, ids);
  });
}

async function readEvents(store: BotCards, signal: AbortSignal) {
  const response = await matterApiFetch(store.config, `${cardsPath(store.botId)}/events`, {
    headers: { accept: "text/event-stream" },
    signal,
    answerWithinMs: ANSWER_MS,
  });
  if (!response.ok || !response.body) {
    void response.body?.cancel().catch(() => {});
    throw new Error(`card_events_${response.status}`);
  }
  // The stream has no replay: what changed before it opened is read once it is open.
  void readCards(store, [...store.wanted], signal);
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  while (true) {
    const silent = setTimeout(() => void reader.cancel().catch(() => {}), SILENCE_MS);
    const { value, done } = await reader.read().finally(() => clearTimeout(silent));
    if (done) return;
    buffer += value;
    let boundary = buffer.indexOf("\n\n");
    while (boundary !== -1) {
      const data = buffer
        .slice(0, boundary)
        .split("\n")
        .filter((line) => line.startsWith("data: "))
        .map((line) => line.slice(6))
        .join("\n");
      buffer = buffer.slice(boundary + 2);
      boundary = buffer.indexOf("\n\n");
      if (!data) continue;
      try {
        const event = JSON.parse(data) as MatterBotCardEvent;
        if (event.type === "card.updated" && store.wanted.has(event.card.id))
          upsert(store, event.card);
      } catch {
        // One unreadable event; the next read of the card corrects it.
      }
    }
  }
}

/** Keeps the bot's cards current until `signal` aborts: the stream, opened again when it ends. */
async function syncCards(store: BotCards, signal: AbortSignal) {
  let failures = 0;
  while (!signal.aborted) {
    try {
      await readEvents(store, signal);
      failures = 0;
    } catch {
      // Opened again below, like a stream that ended.
    }
    if (signal.aborted) return;
    await readCards(store, [...store.wanted], signal);
    failures += 1;
    await new Promise((resolve) => setTimeout(resolve, Math.min(30_000, 1_000 * 2 ** failures)));
  }
}

function retain(store: BotCards) {
  store.retainers += 1;
  if (store.retainers === 1) {
    const controller = new AbortController();
    store.controller = controller;
    void syncCards(store, controller.signal);
  }
  return () => {
    store.retainers = Math.max(0, store.retainers - 1);
    if (store.retainers === 0) {
      store.controller?.abort();
      store.controller = null;
    }
  };
}

const NO_STORE = {
  subscribe: () => () => {},
  snapshot: () => LOADING,
};

/** The card as the host has it, live while mounted. Null config or bot: stays loading. */
export function useBotCard(
  config: MatterApiConfig | null,
  botId: string | null,
  cardId: string,
): BotCardView {
  const store = config && botId ? storeFor(config, botId) : null;
  const view = useSyncExternalStore(
    store
      ? (listener) => {
          store.listeners.add(listener);
          return () => store.listeners.delete(listener);
        }
      : NO_STORE.subscribe,
    store ? () => store.views.get(cardId) ?? LOADING : NO_STORE.snapshot,
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- holds the bot's card event stream open while a card is on screen
  useEffect(() => {
    if (!store) return;
    request(store, cardId);
    return retain(store);
  }, [store, cardId]);
  return view;
}

export type BotCardAction = Omit<MatterBotCardActionRequest, "actionId" | "expectedRevision">;

export type BotCardActOutcome =
  | { readonly kind: "ok"; readonly card: MatterBotCard }
  /** The host has a newer revision; it is now the one shown. */
  | { readonly kind: "conflict"; readonly card: MatterBotCard }
  | { readonly kind: "refused"; readonly detail: string | null }
  | { readonly kind: "failed" };

/** Acts on the revision on screen. Never retried: an unanswered request is checked by reading. */
export async function actOnBotCard(
  config: MatterApiConfig,
  card: MatterBotCard,
  action: BotCardAction,
): Promise<BotCardActOutcome> {
  const store = storeFor(config, card.botId);
  const body: MatterBotCardActionRequest = {
    ...action,
    expectedRevision: card.revision,
    actionId: randomUUID(),
  };
  try {
    const response = await matterApiFetch(
      config,
      `${cardsPath(card.botId)}/${encodeURIComponent(card.id)}/actions`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
        answerWithinMs: ACTION_ANSWER_MS,
      },
    );
    const json = (await response.json().catch(() => null)) as {
      readonly card?: MatterBotCard;
      readonly detail?: unknown;
    } | null;
    if (response.ok && json?.card) {
      upsert(store, json.card);
      return { kind: "ok", card: json.card };
    }
    if (response.status === 409 && json?.card) {
      upsert(store, json.card);
      return { kind: "conflict", card: json.card };
    }
    // The host answered and changed nothing. Only its silence or a fault of its own is unknown.
    if (response.status >= 400 && response.status < 500 && response.status !== 408) {
      if (response.status === 404) await readCards(store, [card.id]);
      return { kind: "refused", detail: typeof json?.detail === "string" ? json.detail : null };
    }
  } catch {
    // Read below: the action may have landed.
  }
  await readCards(store, [card.id]);
  return { kind: "failed" };
}
