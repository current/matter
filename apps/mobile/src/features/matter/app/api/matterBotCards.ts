import {
  createBotCardStore,
  type BotCardAction,
  type BotCardActOutcome,
  type BotCardStore,
  type BotCardView,
} from "@t3tools/client-runtime/matter/bot-cards";
import type {
  EnvironmentId,
  MatterBotCard,
  MatterBotCardAttachmentResponse,
  MatterBotEmailDraftAttachment,
  MatterBotRule,
  MatterBotRulesResponse,
} from "@t3tools/contracts";
import { useEffect, useSyncExternalStore } from "react";

import { uuidv4 } from "../../../../lib/uuid";
import { createSseReader } from "../phone/phoneCalls";
import {
  matterBotsDownload,
  matterBotsRequest,
  matterBotsRequestWithStatus,
  matterBotsStream,
} from "./matterBots";

/**
 * A bot's cards on iOS: the shared live store (`@t3tools/client-runtime/matter/bot-cards`) over
 * the same `/api/mattr/native-bots/:id/cards*` routes the Mac reads.
 */

const cardsPath = (botId: string) => `/api/mattr/native-bots/${encodeURIComponent(botId)}/cards`;
const rulesPath = (botId: string) => `/api/mattr/native-bots/${encodeURIComponent(botId)}/rules`;
// The stream carries a ping every 20 s: this long with nothing at all and it is dead.
const SILENCE_MS = 60_000;

const stores = new Map<string, BotCardStore>();

function storeFor(environmentId: EnvironmentId, botId: string): BotCardStore {
  const key = `${environmentId}\u0000${botId}`;
  const known = stores.get(key);
  if (known) return known;
  const store = createBotCardStore({
    newActionId: uuidv4,
    read: async (ids, signal) => {
      const query = ids.map((id) => `id=${encodeURIComponent(id)}`).join("&");
      const { cards } = await matterBotsRequest<{ readonly cards: readonly MatterBotCard[] }>(
        environmentId,
        { method: "GET", path: `${cardsPath(botId)}?${query}`, ...(signal ? { signal } : {}) },
      );
      return cards;
    },
    events: async (signal, handlers) => {
      const response = await matterBotsStream(environmentId, `${cardsPath(botId)}/events`, signal);
      const reader = response.body?.getReader();
      if (!reader) throw new Error("no_stream");
      handlers.opened();
      const cancel = () => void reader.cancel().catch(() => {});
      signal.addEventListener("abort", cancel, { once: true });
      const decoder = new TextDecoder();
      const push = createSseReader(handlers.data);
      try {
        for (;;) {
          const silent = setTimeout(cancel, SILENCE_MS);
          const { done, value } = await reader.read().finally(() => clearTimeout(silent));
          if (done) return;
          push(decoder.decode(value, { stream: true }));
        }
      } finally {
        signal.removeEventListener("abort", cancel);
      }
    },
    act: (card, body) =>
      matterBotsRequestWithStatus(environmentId, {
        method: "POST",
        path: `${cardsPath(card.botId)}/${encodeURIComponent(card.id)}/actions`,
        body,
        // A send waits on the mail or chat service before it answers.
        timeoutMs: 30_000,
      }),
  });
  stores.set(key, store);
  return store;
}

const LOADING: BotCardView = { card: null, load: "loading" };
const noSubscribe = () => () => {};
const loading = () => LOADING;

/** The card as the host has it, live while mounted. */
export function useBotCard(
  environmentId: EnvironmentId | null,
  botId: string | null,
  cardId: string,
): BotCardView {
  const store = environmentId && botId ? storeFor(environmentId, botId) : null;
  const view = useSyncExternalStore(
    store ? store.subscribe : noSubscribe,
    store ? () => store.view(cardId) : loading,
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- holds the bot's card event stream open while a card is on screen
  useEffect(() => {
    if (!store) return;
    store.request(cardId);
    return store.retain();
  }, [store, cardId]);
  return view;
}

export function actOnBotCard(
  environmentId: EnvironmentId,
  card: MatterBotCard,
  action: BotCardAction,
): Promise<BotCardActOutcome> {
  return storeFor(environmentId, card.botId).act(card, action);
}

/** A file the user adds to an open email draft; it joins the draft with the next edit. */
export async function uploadDraftAttachment(
  environmentId: EnvironmentId,
  card: MatterBotCard,
  file: { readonly name: string; readonly contentType: string; readonly contentBase64: string },
): Promise<MatterBotEmailDraftAttachment> {
  const { attachment } = await matterBotsRequest<MatterBotCardAttachmentResponse>(environmentId, {
    method: "POST",
    path: `${cardsPath(card.botId)}/${encodeURIComponent(card.id)}/attachments`,
    body: file,
    timeoutMs: 60_000,
  });
  return attachment;
}

/** A draft file's bytes, as the host keeps them for the card. */
export function downloadDraftAttachment(
  environmentId: EnvironmentId,
  card: MatterBotCard,
  file: MatterBotEmailDraftAttachment,
  signal: AbortSignal,
): Promise<Uint8Array> {
  return matterBotsDownload(environmentId, {
    path: `${cardsPath(card.botId)}/${encodeURIComponent(card.id)}/attachments/${encodeURIComponent(file.id)}`,
    accept: "application/octet-stream",
    signal,
    timeoutMs: 60_000,
    read: async (response) => new Uint8Array(await response.arrayBuffer()),
  });
}

export async function listBotRules(
  environmentId: EnvironmentId,
  botId: string,
): Promise<readonly MatterBotRule[]> {
  const { rules } = await matterBotsRequest<MatterBotRulesResponse>(environmentId, {
    method: "GET",
    path: rulesPath(botId),
  });
  return rules;
}

export async function revokeBotRule(environmentId: EnvironmentId, botId: string, ruleId: string) {
  await matterBotsRequest(environmentId, {
    method: "POST",
    path: `${rulesPath(botId)}/${encodeURIComponent(ruleId)}/revoke`,
  });
}
