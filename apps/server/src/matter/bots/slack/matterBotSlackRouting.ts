/** Slack's message and app_mention events, as far as Bot Slack reads them. */
export interface SlackMessageEvent {
  readonly type: string;
  readonly subtype?: string;
  readonly channel: string;
  readonly channel_type?: string;
  readonly user?: string;
  readonly bot_id?: string;
  readonly text?: string;
  readonly ts: string;
  readonly thread_ts?: string;
}

/** One Socket Mode frame: hello, an envelope to ack, or a disconnect notice. */
export type SocketFrame =
  | { readonly kind: "hello"; readonly appId: string | null }
  | { readonly kind: "disconnect"; readonly reason: string }
  | {
      readonly kind: "envelope";
      readonly envelopeId: string;
      /** Present for an events_api envelope carrying a message we might route. */
      readonly event?: { readonly eventId: string; readonly event: SlackMessageEvent };
    };

export function parseSocketFrame(frame: string): SocketFrame | null {
  let raw: {
    type?: unknown;
    reason?: unknown;
    connection_info?: { app_id?: unknown };
    envelope_id?: unknown;
    payload?: { event_id?: unknown; event?: Partial<SlackMessageEvent> };
  };
  try {
    raw = JSON.parse(frame);
  } catch {
    return null;
  }
  if (raw?.type === "hello") {
    const appId = raw.connection_info?.app_id;
    return { kind: "hello", appId: typeof appId === "string" ? appId : null };
  }
  if (raw?.type === "disconnect")
    return { kind: "disconnect", reason: typeof raw.reason === "string" ? raw.reason : "" };
  if (typeof raw?.envelope_id !== "string") return null;
  const envelopeId = raw.envelope_id;
  const event = raw.payload?.event;
  const eventId = raw.payload?.event_id;
  if (
    raw.type !== "events_api" ||
    typeof eventId !== "string" ||
    (event?.type !== "message" && event?.type !== "app_mention") ||
    typeof event.channel !== "string" ||
    typeof event.ts !== "string"
  )
    return { kind: "envelope", envelopeId };
  return {
    kind: "envelope",
    envelopeId,
    event: { eventId, event: event as SlackMessageEvent },
  };
}

export interface RoutableBot {
  readonly id: string;
  readonly handle: string;
}
export interface RouteContext {
  /** The app's own bot user, whose mentions summon it and whose posts are skipped. */
  readonly botUserId: string;
  /** Bots that may answer, oldest first. */
  readonly bots: readonly RoutableBot[];
  readonly defaultBotId: string | null;
  /** The bot already answering a Slack thread, keyed `channel:threadTs`. */
  readonly threads: ReadonlyMap<string, string>;
  /** Channels where a bot reads every message, to the first bot that listed them. */
  readonly listeners: ReadonlyMap<string, string>;
}
export interface Route {
  readonly botId: string;
  /** Where the reply goes: a thread's ts, or null to answer in the DM itself. */
  readonly replyThreadTs: string | null;
  /** The message starts a thread its bot keeps hearing without a mention. */
  readonly followsThread: boolean;
}

/** Subtypes that are still a person writing; every other subtype is an edit, join or bot post. */
const PERSON_SUBTYPES = new Set(["file_share", "thread_broadcast"]);

const mentionPattern = (userId: string) => new RegExp(`<@${userId}(?:\\|[^>]*)?>`, "g");

/** A bot named in the text, as `@handle` anywhere or `handle:` / `handle,` at the start. */
function namedBot(text: string, bots: readonly RoutableBot[]): RoutableBot | null {
  const lower = text.toLowerCase();
  for (const bot of bots) {
    const handle = bot.handle.toLowerCase();
    if (new RegExp(`(^|[^\\w@])@${handle}(?![\\w-])`).test(lower)) return bot;
    if (new RegExp(`^\\s*${handle}\\s*[:,]`).test(lower)) return bot;
  }
  return null;
}

const threadKey = (channel: string, ts: string) => `${channel}:${ts}`;
export { threadKey };

/**
 * Who answers a Slack message, or null to let it pass. DMs and @mentions of the app go to the
 * bot they name, else the default; a thread a bot is answering stays with it; a channel a bot
 * listens in reaches that bot without a mention.
 */
export function routeSlackMessage(event: SlackMessageEvent, ctx: RouteContext): Route | null {
  if (event.bot_id || !event.user || event.user === ctx.botUserId) return null;
  if (event.subtype && !PERSON_SUBTYPES.has(event.subtype)) return null;
  if (!ctx.bots.length) return null;
  const text = event.text ?? "";
  const fallback = () => ctx.bots.find((b) => b.id === ctx.defaultBotId) ?? ctx.bots[0] ?? null;
  const pick = (preferred?: string) =>
    namedBot(text.replace(mentionPattern(ctx.botUserId), " "), ctx.bots) ??
    (preferred ? ctx.bots.find((b) => b.id === preferred) : undefined) ??
    fallback();

  if (event.channel_type === "im") {
    if (event.type !== "message") return null;
    const bot = pick(
      event.thread_ts ? ctx.threads.get(threadKey(event.channel, event.thread_ts)) : undefined,
    );
    return bot
      ? { botId: bot.id, replyThreadTs: event.thread_ts ?? null, followsThread: false }
      : null;
  }

  const thread = event.thread_ts ?? event.ts;
  const inThread = event.thread_ts
    ? ctx.threads.get(threadKey(event.channel, event.thread_ts))
    : undefined;
  if (event.type === "app_mention") {
    const bot = pick(inThread ?? ctx.listeners.get(event.channel));
    return bot ? { botId: bot.id, replyThreadTs: thread, followsThread: true } : null;
  }
  // A plain message that mentions the app also arrives as app_mention; that one answers it.
  if (mentionPattern(ctx.botUserId).test(text)) return null;
  if (inThread) {
    const named = namedBot(text, ctx.bots);
    return { botId: named?.id ?? inThread, replyThreadTs: thread, followsThread: true };
  }
  const listener = event.thread_ts ? undefined : ctx.listeners.get(event.channel);
  if (listener) {
    const named = namedBot(text, ctx.bots);
    return { botId: named?.id ?? listener, replyThreadTs: thread, followsThread: true };
  }
  return null;
}

/** The people a message mentions, so their names can be looked up. */
export const mentionedUsers = (text: string) => [
  ...new Set([...text.matchAll(/<@([A-Z0-9]+)(?:\|[^>]*)?>/g)].map((m) => m[1]!)),
];

/** Slack's markup as plain words: links, channels and other people's mentions. */
export function plainSlackText(
  text: string,
  botUserId: string,
  names: ReadonlyMap<string, string> = new Map(),
): string {
  return text
    .replace(mentionPattern(botUserId), "")
    .replace(/<#[A-Z0-9]+\|([^>]*)>/g, "#$1")
    .replace(
      /<@([A-Z0-9]+)(?:\|([^>]*))?>/g,
      (_, id: string, name?: string) => `@${names.get(id) || name || id}`,
    )
    .replace(/<!(here|channel|everyone)(?:\|[^>]*)?>/g, "@$1")
    .replace(/<(https?:[^|>]+)\|([^>]+)>/g, "$2 ($1)")
    .replace(/<(https?:[^>]+)>/g, "$1")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/[ \t]+\n/g, "\n")
    .trim();
}

/**
 * The words without a leading `rex:`, `rex,` or `@rex` that picked the bot (`namedBot`): it only
 * routed the message, so neither the bot nor the chat showing it needs it. Text that is only the
 * address stays.
 */
export function withoutAddress(text: string, handle: string): string {
  const escaped = handle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const rest = text.replace(
    new RegExp(`^\\s*(?:@${escaped}(?![\\w-])\\s*[:,]?|${escaped}\\s*[:,])\\s*`, "i"),
    "",
  );
  return rest.trim() ? rest : text;
}

/**
 * What the bot reads: the raw text without a textual address to it, then as plain words. The
 * address is matched before Slack's mentions are rendered, as `namedBot` matches it, so a
 * teammate's mention that renders as `@<handle>` is never taken for the address.
 */
export function slackMessageWords(
  text: string,
  botUserId: string,
  handle: string,
  names: ReadonlyMap<string, string> = new Map(),
): string {
  return plainSlackText(
    withoutAddress(text.replace(mentionPattern(botUserId), ""), handle),
    botUserId,
    names,
  );
}

/** Splits a reply into posts Slack accepts, at paragraph or line breaks where it can. */
export function chunkMarkdown(text: string, limit: number): string[] {
  const chunks: string[] = [];
  let rest = text.trim();
  while (rest.length > limit) {
    const window = rest.slice(0, limit);
    const cut = Math.max(window.lastIndexOf("\n\n"), window.lastIndexOf("\n"));
    const at = cut > limit / 2 ? cut : limit;
    chunks.push(rest.slice(0, at).trimEnd());
    rest = rest.slice(at).trimStart();
  }
  if (rest) chunks.push(rest);
  return chunks;
}
