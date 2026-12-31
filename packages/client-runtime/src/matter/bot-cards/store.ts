/**
 * Live bot cards for one bot on one host: read by id, kept current by the bot's card stream. Two
 * copies of a card keep the higher revision, then the later `updatedAt`. Each client brings its
 * own transport (how it signs requests and reads a stream); the rules live here.
 */
import type {
  MatterBotCard,
  MatterBotCardActionRequest,
  MatterBotCardEvent,
} from "@t3tools/contracts/matterBotCards";

export interface BotCardView {
  readonly card: MatterBotCard | null;
  readonly load: "loading" | "ready" | "missing" | "error";
}

export type BotCardAction = Omit<MatterBotCardActionRequest, "actionId" | "expectedRevision">;

export type BotCardActOutcome =
  | { readonly kind: "ok"; readonly card: MatterBotCard }
  /** The host has a newer revision; it is now the one shown. */
  | { readonly kind: "conflict"; readonly card: MatterBotCard }
  | { readonly kind: "refused"; readonly detail: string | null }
  | { readonly kind: "failed" };

export interface BotCardTransport {
  /** The cards with these ids the host has (fewer when some are gone). Throws when unreachable. */
  readonly read: (
    ids: readonly string[],
    signal?: AbortSignal,
  ) => Promise<readonly MatterBotCard[]>;
  /**
   * Reads the card stream until it ends: `opened` once it is open, `data` for each event's data.
   * Throws when it can't open.
   */
  readonly events: (
    signal: AbortSignal,
    handlers: { readonly opened: () => void; readonly data: (data: string) => void },
  ) => Promise<void>;
  /** `POST …/actions`: the status and the decoded body, or a throw when unanswered. */
  readonly act: (
    card: MatterBotCard,
    body: MatterBotCardActionRequest,
  ) => Promise<{ readonly status: number; readonly body: unknown }>;
  readonly newActionId: () => string;
}

const LOADING: BotCardView = { card: null, load: "loading" };
const BATCH = 50;

const stateRank = (state: MatterBotCard["state"]) =>
  state === "open" ? 0 : state === "sending" ? 1 : 2;

type CardVersion = Pick<MatterBotCard, "revision" | "state" | "updatedAt">;
export function isNewerBotCard(card: CardVersion, shown: CardVersion | null) {
  if (!shown || card.revision !== shown.revision) return !shown || card.revision > shown.revision;
  const elapsed = Date.parse(card.updatedAt) - Date.parse(shown.updatedAt);
  return elapsed > 0 || (elapsed === 0 && stateRank(card.state) > stateRank(shown.state));
}

export interface BotCardStore {
  readonly view: (id: string) => BotCardView;
  readonly subscribe: (listener: () => void) => () => void;
  /** Asks for a card; ids asked for in one pass go out as one request. */
  readonly request: (id: string) => void;
  /** Holds the stream open while anything retains it. */
  readonly retain: () => () => void;
  /** Acts on the revision on screen. Never retried: an unanswered request is checked by reading. */
  readonly act: (card: MatterBotCard, action: BotCardAction) => Promise<BotCardActOutcome>;
  /** Ends the stream for good (new credentials replace this store). */
  readonly close: () => void;
}

export function createBotCardStore(transport: BotCardTransport): BotCardStore {
  let views = new Map<string, BotCardView>();
  const wanted = new Set<string>();
  const queued = new Set<string>();
  const listeners = new Set<() => void>();
  let flushing = false;
  let retainers = 0;
  let controller: AbortController | null = null;
  let closed = false;

  const setView = (id: string, view: BotCardView) => {
    views = new Map(views);
    views.set(id, view);
    for (const listener of listeners) listener();
  };

  const upsert = (card: MatterBotCard) => {
    if (!isNewerBotCard(card, views.get(card.id)?.card ?? null)) return;
    setView(card.id, { card, load: "ready" });
  };

  const readCards = async (ids: readonly string[], signal?: AbortSignal) => {
    for (let start = 0; start < ids.length; start += BATCH) {
      const batch = ids.slice(start, start + BATCH);
      try {
        const cards = await transport.read(batch, signal);
        for (const card of cards) upsert(card);
        for (const id of batch) {
          if (!cards.some((card) => card.id === id) && !views.get(id)?.card)
            setView(id, { card: null, load: "missing" });
        }
      } catch {
        if (signal?.aborted) return;
        for (const id of batch) {
          if (!views.get(id)?.card) setView(id, { card: null, load: "error" });
        }
      }
    }
  };

  const onData = (data: string) => {
    try {
      const event = JSON.parse(data) as MatterBotCardEvent;
      if (event.type === "card.updated" && wanted.has(event.card.id)) upsert(event.card);
    } catch {
      // One unreadable event; the next read of the card corrects it.
    }
  };

  const sync = async (signal: AbortSignal) => {
    let failures = 0;
    while (!signal.aborted) {
      try {
        await transport.events(signal, {
          // The stream has no replay: what changed before it opened is read once it is open.
          opened: () => {
            failures = 0;
            void readCards([...wanted], signal);
          },
          data: onData,
        });
      } catch {
        // Opened again below, like a stream that ended.
      }
      if (signal.aborted) return;
      await readCards([...wanted], signal);
      failures += 1;
      await new Promise<void>((resolve) => {
        // oxlint-disable-next-line effecttsgo/global-timers -- The store runs in clients, outside an Effect runtime.
        const timer = setTimeout(resolve, Math.min(30_000, 1_000 * 2 ** failures));
        signal.addEventListener(
          "abort",
          () => {
            clearTimeout(timer);
            resolve();
          },
          { once: true },
        );
      });
    }
  };

  return {
    view: (id) => views.get(id) ?? LOADING,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    request: (id) => {
      if (wanted.has(id) && views.get(id)?.load !== "error") return;
      wanted.add(id);
      queued.add(id);
      if (flushing) return;
      flushing = true;
      queueMicrotask(() => {
        flushing = false;
        const ids = [...queued];
        queued.clear();
        void readCards(ids);
      });
    },
    retain: () => {
      retainers += 1;
      if (retainers === 1 && !closed) {
        controller = new AbortController();
        void sync(controller.signal);
      }
      return () => {
        retainers = Math.max(0, retainers - 1);
        if (retainers === 0) {
          controller?.abort();
          controller = null;
        }
      };
    },
    act: async (card, action) => {
      const body: MatterBotCardActionRequest = {
        ...action,
        expectedRevision: card.revision,
        actionId: transport.newActionId(),
      };
      try {
        const { status, body: json } = await transport.act(card, body);
        const reply = (json ?? null) as {
          readonly card?: MatterBotCard;
          readonly detail?: unknown;
        } | null;
        if (status >= 200 && status < 300 && reply?.card) {
          upsert(reply.card);
          return { kind: "ok", card: reply.card };
        }
        if (status === 409 && reply?.card) {
          upsert(reply.card);
          return { kind: "conflict", card: reply.card };
        }
        // The host answered and changed nothing. Only its silence or a fault of its own is unknown.
        if (status >= 400 && status < 500 && status !== 408) {
          if (status === 404) await readCards([card.id]);
          return {
            kind: "refused",
            detail: typeof reply?.detail === "string" ? reply.detail : null,
          };
        }
      } catch {
        // Read below: the action may have landed.
      }
      await readCards([card.id]);
      return { kind: "failed" };
    },
    close: () => {
      closed = true;
      controller?.abort();
      controller = null;
    },
  };
}
