import { matchesLegacyAccount, legacyBinding } from "../connectors/legacyAccount.ts";
import {
  MATTER_BOT_CALENDAR_CONNECT_SERVER,
  type MatterBotCalendarAccess,
  type MatterBotCalendarDiscovery,
  type MatterBotCalendarKind,
  type MatterBotCalendarMode,
  type MatterBotCalendarState,
} from "@t3tools/contracts/matterBotCalendar";
import type { MatterBot } from "@t3tools/contracts/matterNativeBots";
import { hashToolInput } from "@t3tools/provider-core/server/McpProviderSessions";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as SqlClient from "effect/sql/SqlClient";
import * as Addons from "../../../bots/AddonConfigService.ts";
import * as Cards from "../cards/MatterBotCardService.ts";
import * as Store from "../MatterBotStore.ts";
import { MatterRoutineWatchFetch } from "../matterRoutineWatchFetch.ts";
import { isTimeZone } from "./calendarTime.ts";
import { calendarAccount, calendarEvents, createCalendarEvent } from "./calendarConnector.ts";
import { CalendarSources, type CalendarClient, type CalendarSource } from "./calendarSources.ts";
import {
  MatterBotCalendarError,
  calendarError as error,
  type CalendarEvent,
  type CalendarNewEvent,
} from "./calendarTypes.ts";
import { busyRanges, freeSlots } from "./freeSlots.ts";
import { parseIcs, type IcsFeed } from "./icsCalendar.ts";

export { MatterBotCalendarError };

const isCalendarError = Schema.is(MatterBotCalendarError);
const asCalendarError = (cause: unknown) => (isCalendarError(cause) ? cause : error("unavailable"));
const storage = () => error("storage");
const normalize = (email: string) => email.trim().toLowerCase();
const levels = { read: 1, add: 2 } as const;
const MAX_RANGE_MS = 62 * 86_400_000;
const FEED_TTL_MS = 5 * 60_000;

interface AccountRow {
  readonly id: string;
  readonly kind: MatterBotCalendarKind;
  readonly label: string;
  readonly connector: string;
  readonly source: string | null;
  readonly link_id: string | null;
  readonly url: string | null;
  readonly max_mode: MatterBotCalendarMode;
}

export interface GrantedCalendar {
  readonly id: string;
  readonly kind: MatterBotCalendarKind;
  readonly label: string;
  readonly mode: MatterBotCalendarMode;
}

/** webcal is https; a feed's address is a secret, so only its host is ever shown. */
const feedUrl = (raw: string) => {
  try {
    const url = new URL(raw.trim().replace(/^webcal:/i, "https:"));
    return url.protocol === "https:" || url.protocol === "http:" ? url : undefined;
  } catch {
    return undefined;
  }
};

export const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const bots = yield* Store.MatterBotStore;
  const addons = yield* Addons.AddonConfigService;
  const sources = yield* CalendarSources;
  // Optional: a host without cards still keeps calendar access.
  const cards = yield* Effect.serviceOption(Cards.MatterBotCardService);
  const enabled = addons.isEnabled("matter-bots");
  const requireEnabled = Effect.gen(function* () {
    if (!(yield* enabled)) return yield* error("disabled");
  });
  yield* sql`CREATE TABLE IF NOT EXISTS matter_calendar_accounts(
    id TEXT PRIMARY KEY NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('google','ics')),
    label TEXT NOT NULL, connector TEXT NOT NULL, source TEXT, link_id TEXT, url TEXT,
    max_mode TEXT NOT NULL CHECK(max_mode IN ('read','add')), created_at TEXT NOT NULL)`;
  yield* sql`CREATE TABLE IF NOT EXISTS matter_calendar_grants(
    account_id TEXT NOT NULL REFERENCES matter_calendar_accounts(id) ON DELETE CASCADE,
    bot_id TEXT NOT NULL, mode TEXT NOT NULL CHECK(mode IN ('read','add')),
    PRIMARY KEY(account_id, bot_id))`;
  const writes = yield* Semaphore.make(1);
  const feeds = new Map<
    string,
    { at: number; feed: IcsFeed; etag: string | null; lastModified: string | null }
  >();
  const fetchWatch = yield* MatterRoutineWatchFetch;
  const now = DateTime.now.pipe(Effect.map(DateTime.toEpochMillis));
  const nowIso = DateTime.now.pipe(Effect.map(DateTime.formatIso));

  const state = Effect.gen(function* () {
    const rows = yield* sql<
      AccountRow & { bot_id: string | null; mode: MatterBotCalendarMode | null }
    >`SELECT a.*, g.bot_id, g.mode FROM matter_calendar_accounts a
      LEFT JOIN matter_calendar_grants g ON g.account_id=a.id ORDER BY a.kind, a.label, g.bot_id`.pipe(
      Effect.mapError(storage),
    );
    const accounts = new Map<string, MatterBotCalendarState["accounts"][number]>();
    for (const row of rows) {
      const account = accounts.get(row.id) ?? {
        id: row.id,
        kind: row.kind,
        label: row.label,
        connector: row.connector,
        maxMode: row.max_mode,
        grants: [],
      };
      const grants = row.bot_id && row.mode ? [{ botId: row.bot_id, mode: row.mode }] : [];
      accounts.set(row.id, { ...account, grants: [...account.grants, ...grants] });
    }
    return { accounts: [...accounts.values()] } satisfies MatterBotCalendarState;
  });

  const profiles = Effect.fn("MatterBotCalendar.profiles")(
    function* (source: CalendarSource) {
      const use = yield* source.open();
      return yield* Effect.tryPromise({
        try: (signal) =>
          use(signal, async (clients) => {
            const found: Array<{ email: string; canAdd: boolean; linkId?: string }> = [];
            for (const client of clients) {
              const account = await calendarAccount(client).catch((cause: unknown) => {
                // One account the connector can't verify doesn't hide the others.
                if (clients.length > 1) return undefined;
                throw cause;
              });
              if (account)
                found.push({ ...account, ...(client.linkId ? { linkId: client.linkId } : {}) });
            }
            return found;
          }),
        catch: asCalendarError,
      });
    },
    Effect.timeoutOrElse({
      duration: "25 seconds",
      orElse: () => Effect.fail(error("unavailable")),
    }),
  );

  const discover = Effect.gen(function* () {
    yield* requireEnabled;
    const all = yield* sources.list();
    const results = yield* Effect.forEach(all, (source) => profiles(source).pipe(Effect.result), {
      concurrency: 4,
    });
    const accounts: MatterBotCalendarDiscovery["accounts"][number][] = [];
    let incomplete = false;
    for (const [i, result] of results.entries()) {
      const source = all[i];
      if (!source || result._tag === "Failure") {
        incomplete = true;
        continue;
      }
      for (const profile of result.success)
        accounts.push({
          email: profile.email,
          source: source.source,
          connector: source.connector,
          maxMode: profile.canAdd ? "add" : "read",
        });
    }
    return { accounts, incomplete } satisfies MatterBotCalendarDiscovery;
  });

  const connect = Effect.fn("MatterBotCalendar.connect")(function* (
    address: string,
    sourceId: string,
  ) {
    yield* requireEnabled;
    const email = normalize(address);
    const source = (yield* sources.list()).find((s) => s.source === sourceId);
    if (!source) return yield* error("sign_in");
    const matches = (yield* profiles(source)).filter((p) => p.email === email);
    const [profile] = matches;
    if (!profile || matches.length !== 1) return yield* error("sign_in");
    const id = `google:${email}`;
    return yield* writes.withPermit(
      Effect.gen(function* () {
        const [existing] = yield* sql<{
          source: string | null;
          link_id: string | null;
        }>`SELECT source, link_id FROM matter_calendar_accounts WHERE id=${id}`.pipe(
          Effect.mapError(storage),
        );
        if (existing) {
          if (existing.source !== source.source || !matchesLegacyAccount(existing, profile))
            return yield* error("invalid_request");
        } else {
          const at = yield* nowIso;
          yield* sql`INSERT INTO matter_calendar_accounts(id, kind, label, connector, source, link_id, url, max_mode, created_at)
            VALUES(${id}, 'google', ${email}, ${source.connector}, ${source.source}, ${profile.linkId ?? null}, NULL,
            ${profile.canAdd ? "add" : "read"}, ${at})`.pipe(Effect.mapError(storage));
        }
        return yield* state;
      }),
    );
  });

  const loadFeed = Effect.fn("MatterBotCalendar.feed")(function* (url: string, fresh = false) {
    const cached = feeds.get(url);
    const at = yield* now;
    if (cached && !fresh && at - cached.at < FEED_TTL_MS) return cached.feed;
    const response = yield* fetchWatch({
      url,
      etag: cached?.etag ?? null,
      lastModified: cached?.lastModified ?? null,
    });
    if (response.status === "not_modified" && cached) {
      feeds.set(url, { ...cached, at });
      return cached.feed;
    }
    if (response.status !== "ok") return yield* error("unavailable");
    const feed = yield* Effect.try({
      try: () => parseIcs(response.body),
      catch: () => error("invalid_request"),
    });
    feeds.set(url, { at, feed, etag: response.etag, lastModified: response.lastModified });
    return feed;
  });

  const subscribe = Effect.fn("MatterBotCalendar.subscribe")(function* (
    raw: string,
    name?: string,
  ) {
    yield* requireEnabled;
    const url = feedUrl(raw);
    if (!url) return yield* error("invalid_request");
    const feed = yield* loadFeed(url.href, true);
    const id = `ics:${hashToolInput({ url: url.href }).slice(0, 24)}`;
    const label = (name?.trim() || feed.name || url.hostname).slice(0, 120);
    return yield* writes.withPermit(
      Effect.gen(function* () {
        const at = yield* nowIso;
        yield* sql`INSERT INTO matter_calendar_accounts(id, kind, label, connector, source, link_id, url, max_mode, created_at)
          VALUES(${id}, 'ics', ${label}, ${url.hostname}, NULL, NULL, ${url.href}, 'read', ${at})
          ON CONFLICT(id) DO UPDATE SET label=excluded.label`.pipe(Effect.mapError(storage));
        return yield* state;
      }),
    );
  });

  const disconnect = Effect.fn("MatterBotCalendar.disconnect")(function* (id: string) {
    yield* sql
      .withTransaction(
        Effect.gen(function* () {
          yield* sql`DELETE FROM matter_calendar_grants WHERE account_id=${id}`;
          yield* sql`DELETE FROM matter_calendar_accounts WHERE id=${id}`;
        }),
      )
      .pipe(Effect.mapError(storage));
    return yield* state;
  }, writes.withPermit);

  const botFor = Effect.fn("MatterBotCalendar.bot")(function* (botId: string) {
    const bot = yield* bots
      .get(botId)
      .pipe(Effect.mapError((e) => error(e.reason === "not_found" ? "not_found" : "storage")));
    return bot;
  });

  const access = Effect.fn("MatterBotCalendar.access")(function* (input: MatterBotCalendarAccess) {
    yield* requireEnabled;
    const { id, botId, mode } = input;
    if (mode === "off") {
      yield* sql`DELETE FROM matter_calendar_grants WHERE account_id=${id} AND bot_id=${botId}`.pipe(
        Effect.mapError(storage),
      );
      return yield* state;
    }
    yield* botFor(botId);
    const [row] = yield* sql<{
      max_mode: MatterBotCalendarMode;
    }>`SELECT max_mode FROM matter_calendar_accounts WHERE id=${id}`.pipe(Effect.mapError(storage));
    if (!row) return yield* error("not_found");
    if (levels[mode] > levels[row.max_mode]) return yield* error("forbidden");
    yield* sql`INSERT INTO matter_calendar_grants(account_id, bot_id, mode) VALUES(${id}, ${botId}, ${mode})
      ON CONFLICT(account_id, bot_id) DO UPDATE SET mode=excluded.mode`.pipe(
      Effect.mapError(storage),
    );
    // A connect card that asked for a calendar is answered; the bot carries on.
    if (Option.isSome(cards))
      yield* cards.value
        .settleConnect(
          botId,
          MATTER_BOT_CALENDAR_CONNECT_SERVER,
          `They shared a calendar with ${mode === "add" ? "Add events" : "Read"} access; continue with matter_bot_calendar_list or matter_bot_calendar_find_free.`,
        )
        .pipe(
          Effect.catchCause((cause) =>
            Effect.logWarning("Could not close a calendar connect card", { botId, cause }),
          ),
        );
    return yield* state;
  }, writes.withPermit);

  /** The calendars this bot may read now: a paused or retired bot has none. */
  const granted = Effect.fn("MatterBotCalendar.granted")(function* (botId: string) {
    yield* requireEnabled;
    const bot = yield* botFor(botId);
    if (!bot.enabled || bot.archivedAt) return yield* error("forbidden");
    const rows = yield* sql<AccountRow & { mode: MatterBotCalendarMode }>`
      SELECT a.*, g.mode FROM matter_calendar_grants g JOIN matter_calendar_accounts a ON a.id=g.account_id
      WHERE g.bot_id=${botId} ORDER BY a.kind, a.label`.pipe(Effect.mapError(storage));
    return { bot, rows };
  });

  const accounts = Effect.fn("MatterBotCalendar.accounts")(function* (botId: string) {
    const { rows } = yield* granted(botId);
    return rows.map((row): GrantedCalendar => ({
      id: row.id,
      kind: row.kind,
      label: row.label,
      // An add grant on a connector that lost its write tool only reads.
      mode: levels[row.mode] > levels[row.max_mode] ? row.max_mode : row.mode,
    }));
  });

  const withClient = Effect.fn("MatterBotCalendar.withClient")(function* <A>(
    row: AccountRow,
    bot: MatterBot,
    operation: (client: CalendarClient) => Promise<A>,
    write = false,
  ) {
    const source = (yield* sources.list()).find((s) => s.source === row.source);
    if (!source) return yield* error("sign_in");
    const use = yield* source.open(bot).pipe(
      Effect.timeoutOrElse({
        duration: "25 seconds",
        orElse: () => Effect.fail(error("unavailable")),
      }),
    );
    return yield* Effect.tryPromise({
      try: (signal) =>
        use(signal, async (clients) => {
          const client = clients.find((c) => matchesLegacyAccount(row, c));
          if (!client) throw error("sign_in");
          // Each use checks the account is still the one bound, never the first one listed.
          const account = await calendarAccount(client);
          if (account.email !== row.label) throw error("sign_in");
          return operation(client);
        }),
      catch: asCalendarError,
    }).pipe(
      Effect.timeoutOrElse({
        duration: "60 seconds",
        orElse: () => Effect.fail(error(write ? "delivery_unknown" : "unavailable")),
      }),
    );
  });

  const readOne = (
    row: AccountRow,
    bot: MatterBot,
    from: number,
    to: number,
  ): Effect.Effect<CalendarEvent[], MatterBotCalendarError> =>
    row.kind === "ics"
      ? row.url
        ? loadFeed(row.url).pipe(Effect.map((feed) => feed.events(from, to)))
        : Effect.fail(error("not_found"))
      : withClient(row, bot, (client) => calendarEvents(client, row.label, from, to));

  /** Events in [from, to) from the bot's calendars (or the ones named), each read on its own. */
  const events = Effect.fn("MatterBotCalendar.events")(function* (
    botId: string,
    input: { readonly from: number; readonly to: number; readonly ids?: ReadonlyArray<string> },
  ) {
    if (!(input.to > input.from) || input.to - input.from > MAX_RANGE_MS)
      return yield* error("invalid_request");
    const { bot, rows } = yield* granted(botId);
    const chosen = input.ids ? rows.filter((row) => input.ids?.includes(row.id)) : rows;
    if (input.ids && chosen.length !== input.ids.length) return yield* error("forbidden");
    const results = yield* Effect.forEach(
      chosen,
      (row) => readOne(row, bot, input.from, input.to).pipe(Effect.result),
      { concurrency: 4 },
    );
    const out: Array<CalendarEvent & { calendar: string }> = [];
    const unavailable: Array<{ id: string; reason: MatterBotCalendarError["reason"] }> = [];
    for (const [i, result] of results.entries()) {
      const row = chosen[i];
      if (!row) continue;
      if (result._tag === "Failure")
        unavailable.push({ id: row.id, reason: result.failure.reason });
      else for (const event of result.success) out.push({ ...event, calendar: row.id });
    }
    out.sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
    return {
      calendars: chosen.map((row) => ({ id: row.id, label: row.label, kind: row.kind })),
      events: out,
      unavailable,
    };
  });

  const free = Effect.fn("MatterBotCalendar.free")(function* (
    botId: string,
    input: {
      readonly from: number;
      readonly to: number;
      readonly durationMinutes: number;
      readonly timeZone: string;
      readonly dayStart: string;
      readonly dayEnd: string;
      readonly weekdaysOnly: boolean;
      readonly limit: number;
      readonly ids?: ReadonlyArray<string>;
    },
  ) {
    if (!isTimeZone(input.timeZone) || input.dayEnd <= input.dayStart)
      return yield* error("invalid_request");
    const read = yield* events(botId, input);
    if (read.calendars.length === 0) return yield* error("forbidden");
    if (read.unavailable.length === read.calendars.length) return yield* error("unavailable");
    const slots = freeSlots(busyRanges(read.events, input.timeZone), input);
    return {
      slots,
      checked: read.calendars
        .filter((c) => !read.unavailable.some((u) => u.id === c.id))
        .map((c) => c.id),
      unavailable: read.unavailable,
    };
  });

  /** Creates an event in one calendar the bot may add to. Only a user's Add on a card calls it. */
  const addEvent = Effect.fn("MatterBotCalendar.addEvent")(function* (
    botId: string,
    id: string,
    event: CalendarNewEvent,
  ) {
    const { bot, rows } = yield* granted(botId);
    const row = rows.find((candidate) => candidate.id === id);
    if (!row || row.kind !== "google" || row.mode !== "add" || row.max_mode !== "add")
      return yield* error("forbidden");
    const created = yield* writes.withPermit(
      withClient(row, bot, (client) => createCalendarEvent(client, row.label, event), true),
    );
    return { ...created, label: row.label };
  });

  return {
    enabled,
    state,
    discover,
    connect,
    subscribe,
    disconnect,
    access,
    accounts,
    accountKey: Effect.fn("MatterBotCalendar.accountKey")(function* (botId: string, id: string) {
      const { rows } = yield* granted(botId);
      const row = rows.find((candidate) => candidate.id === id);
      if (!row) return yield* error("forbidden");
      return legacyBinding(row);
    }),
    events,
    free,
    addEvent,
  };
});

export class MatterBotCalendarService extends Context.Service<
  MatterBotCalendarService,
  Effect.Success<typeof make>
>()("t3/matter/bots/calendar/MatterBotCalendarService") {}
export const layer = Layer.effect(MatterBotCalendarService, make);
