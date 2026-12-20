import { legacyId, matchesLegacyAccount, legacyBinding } from "../connectors/legacyAccount.ts";
import {
  type MatterBotGmailDiscovery,
  type MatterBotGmailAccess,
  type MatterBotGmailMode,
  type MatterBotGmailState,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as SqlClient from "effect/sql/SqlClient";
import * as Addons from "../../../bots/AddonConfigService.ts";
import * as Store from "../MatterBotStore.ts";
import { MatterBotGmailError, type GmailMessage, type GmailRequest } from "./gmailTypes.ts";
import { GmailSources, type GmailSource } from "./gmailSources.ts";
import { callGmail, discoverGmail } from "./gmailConnector.ts";

export { MatterBotGmailError };
const threadIdPattern = /^thread-[a-z]:[a-zA-Z0-9_-]{1,128}$/;
const threadId = Schema.String.check(Schema.isPattern(threadIdPattern));
const searchResult = Schema.Struct({
  email: Schema.String,
  results: Schema.Array(
    Schema.Struct({
      threadId,
      subject: Schema.String,
      timestamp: Schema.String,
      isUnread: Schema.Boolean,
    }),
  ),
  nextOffset: Schema.NullOr(Schema.Int),
});
const threadResult = Schema.Struct({
  email: Schema.String,
  threadId,
  subject: Schema.String,
  messages: Schema.Array(
    Schema.Struct({
      messageId: Schema.NonEmptyString,
      from: Schema.String,
      to: Schema.Array(Schema.String),
      timestamp: Schema.String,
      body: Schema.String,
    }),
  ),
});
const error = (reason: MatterBotGmailError["reason"]) => new MatterBotGmailError({ reason });
const storage = () => error("storage");
const isGmailError = Schema.is(MatterBotGmailError);
const asGmailError = (cause: unknown) => (isGmailError(cause) ? cause : error("unavailable"));
const normalize = (email: string) => email.trim().toLowerCase();
type GmailContext = "chat" | "watch";
const levels = { read: 1, draft: 2, send: 3 } as const;
const validMessage = (m: GmailMessage) =>
  /^[^\s<>,;@"\\]+@[^\s<>,;@"\\]+\.[^\s<>,;@"\\]+$/.test(m.to) &&
  m.to.length <= 320 &&
  !/[\p{Cc}\p{Zl}\p{Zp}]/u.test(m.to + m.subject) &&
  m.subject.trim().length > 0 &&
  m.subject.length <= 998 &&
  m.text.trim().length > 0 &&
  m.text.length <= 100000 &&
  /^(?:[^\p{Cc}]|\n)+$/u.test(m.text) &&
  (m.replyToThreadId === undefined || threadIdPattern.test(m.replyToThreadId));

export const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const bots = yield* Store.MatterBotStore;
  const addons = yield* Addons.AddonConfigService;
  const sources = yield* GmailSources;
  const enabled = addons.isEnabled("matter-bots");
  const requireEnabled = Effect.gen(function* () {
    if (!(yield* enabled)) return yield* error("disabled");
  });
  yield* sql`CREATE TABLE IF NOT EXISTS matter_gmail_accounts(email TEXT PRIMARY KEY NOT NULL)`;
  yield* sql`CREATE TABLE IF NOT EXISTS matter_gmail_grants(email TEXT NOT NULL REFERENCES matter_gmail_accounts(email) ON DELETE CASCADE, bot_id TEXT NOT NULL, mode TEXT NOT NULL CHECK(mode IN ('read','draft','send')), PRIMARY KEY(email,bot_id))`;

  // Old browser-backed rows have no binding. Keep them visible for reconnect, but
  // their grants cannot transfer to a different connector, even for the same address.
  yield* sql`CREATE TABLE IF NOT EXISTS matter_gmail_mcp (
    email TEXT PRIMARY KEY REFERENCES matter_gmail_accounts(email) ON DELETE CASCADE,
    source TEXT NOT NULL, label TEXT NOT NULL, link_id TEXT, owner TEXT,
    max_mode TEXT NOT NULL CHECK(max_mode IN ('read','draft','send')))`;
  const writes = yield* Semaphore.make(1);
  const state = Effect.gen(function* () {
    const rows = yield* sql<{
      email: string;
      label: string | null;
      owner: string | null;
      max_mode: MatterBotGmailMode | null;
      bot_id: string | null;
      mode: MatterBotGmailMode | null;
    }>`SELECT a.email, m.label, m.owner, m.max_mode, g.bot_id,g.mode FROM matter_gmail_accounts a
      LEFT JOIN matter_gmail_mcp m ON m.email=a.email
      LEFT JOIN matter_gmail_grants g ON g.email=m.email
      ORDER BY a.email,g.bot_id`.pipe(Effect.mapError(storage));
    const grouped = new Map<
      string,
      {
        email: string;
        connector?: string;
        maxMode?: MatterBotGmailMode;
        botId?: string;
        grants: Array<{ botId: string; mode: MatterBotGmailMode }>;
      }
    >();
    for (const row of rows) {
      const account = grouped.get(row.email) ?? {
        email: row.email,
        grants: [] as Array<{ botId: string; mode: MatterBotGmailMode }>,
        ...(row.label && row.max_mode ? { connector: row.label, maxMode: row.max_mode } : {}),
        ...(row.owner ? { botId: row.owner } : {}),
      };
      if (row.bot_id && row.mode) account.grants.push({ botId: row.bot_id, mode: row.mode });
      grouped.set(row.email, account);
    }
    return { mcp: true, accounts: [...grouped.values()] } satisfies MatterBotGmailState;
  });
  const profiles = Effect.fn("MatterBotGmail.profiles")(
    function* (source: GmailSource) {
      const use = yield* source.open();
      return yield* Effect.tryPromise({
        try: (signal) => use(signal, discoverGmail),
        catch: asGmailError,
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
    const accounts: MatterBotGmailDiscovery["accounts"][number][] = [];
    let incomplete = false;
    for (const [i, result] of results.entries()) {
      const source = all[i];
      if (!source || result._tag === "Failure") {
        incomplete = true;
        continue;
      }
      for (const profile of result.success) {
        accounts.push({
          email: normalize(profile.email),
          source: source.source,
          connector: source.connector,
          maxMode: profile.mode,
          ...(source.botId ? { botId: source.botId } : {}),
        });
      }
    }
    return { accounts, incomplete };
  });
  const connect = Effect.fn("MatterBotGmail.connect")(function* (
    address: string,
    sourceId: string,
  ) {
    yield* requireEnabled;
    const email = normalize(address);
    const source = (yield* sources.list()).find((s) => s.source === sourceId);
    if (!source) return yield* error("sign_in");
    const matches = (yield* profiles(source)).filter((p) => normalize(p.email) === email);
    const profile = matches[0];
    if (!profile || matches.length !== 1) return yield* error("sign_in");
    return yield* writes.withPermit(
      Effect.gen(function* () {
        yield* requireEnabled;
        yield* sql
          .withTransaction(
            Effect.gen(function* () {
              const rows = yield* sql<{
                source: string;
                link_id: string | null;
              }>`SELECT source,link_id FROM matter_gmail_mcp WHERE email=${email}`;
              if (rows[0]) {
                if (rows[0].source !== source.source || !matchesLegacyAccount(rows[0], profile))
                  return yield* error("invalid_request");
                return;
              }
              yield* sql`INSERT OR IGNORE INTO matter_gmail_accounts(email) VALUES(${email})`;
              yield* sql`DELETE FROM matter_gmail_grants WHERE email=${email}`;
              yield* sql`INSERT INTO matter_gmail_mcp(email,source,label,link_id,owner,max_mode) VALUES(${email},${source.source},${source.connector},${profile.linkId ?? null},${source.botId ?? null},${profile.mode})`;
            }),
          )
          .pipe(Effect.mapError((e) => (isGmailError(e) ? e : storage())));
        return yield* state;
      }),
    );
  });
  // Serialize revocations with pending deliveries so a completed revocation is final.
  const disconnect = Effect.fn("MatterBotGmail.disconnect")(function* (address: string) {
    const email = normalize(address);
    yield* sql
      .withTransaction(
        Effect.gen(function* () {
          yield* sql`DELETE FROM matter_gmail_grants WHERE email=${email}`;
          yield* sql`DELETE FROM matter_gmail_mcp WHERE email=${email}`;
          yield* sql`DELETE FROM matter_gmail_accounts WHERE email=${email}`;
        }),
      )
      .pipe(Effect.mapError(storage));
    return yield* state;
  }, writes.withPermit);
  const botFor = (id: string) =>
    bots
      .get(id)
      .pipe(Effect.mapError((e) => error(e.reason === "not_found" ? "not_found" : "storage")));
  const binding = Effect.fn("MatterBotGmail.binding")(function* (email: string, botId: string) {
    const [record] = yield* sql<{
      source: string;
      max_mode: MatterBotGmailMode;
      link_id: string | null;
      owner: string | null;
    }>`SELECT source,max_mode,link_id,owner FROM matter_gmail_mcp WHERE email=${email}`.pipe(
      Effect.mapError(storage),
    );
    if (!record) return yield* error("sign_in");
    if (record.owner !== null && record.owner !== botId) return yield* error("forbidden");
    return record;
  });
  const call = Effect.fn("MatterBotGmail.call")(function* <A, I>(
    botId: string,
    request: GmailRequest,
    schema: Schema.Codec<A, I>,
    context: GmailContext = "chat",
  ) {
    const bound = yield* binding(request.email, botId);
    if (context === "watch" && bound.owner !== null) return yield* error("forbidden");
    const bot = yield* botFor(botId);
    const source = (yield* sources.list(bot)).find((s) => s.source === bound.source);
    if (!source) return yield* error("sign_in");
    if (context === "watch" && source.botId) return yield* error("forbidden");
    const use = yield* source.open(bot).pipe(
      Effect.timeoutOrElse({
        duration: "25 seconds",
        orElse: () => Effect.fail(error("unavailable")),
      }),
    );
    const result = yield* Effect.tryPromise({
      try: (signal) => use(signal, (client) => callGmail(client, request, legacyId(bound))),
      catch: asGmailError,
    }).pipe(
      Effect.timeoutOrElse({
        duration: "60 seconds",
        orElse: () =>
          Effect.fail(error(request.op === "send" ? "delivery_unknown" : "unavailable")),
      }),
    );
    return yield* Schema.decodeUnknownEffect(schema)(result).pipe(
      Effect.mapError(() => error(request.op === "send" ? "delivery_unknown" : "unavailable")),
    );
  });
  const access = Effect.fn("MatterBotGmail.access")(function* (input: MatterBotGmailAccess) {
    const email = normalize(input.email);
    const { botId, mode } = input;
    yield* requireEnabled;
    if (mode === "off") {
      yield* sql`DELETE FROM matter_gmail_grants WHERE email=${email} AND bot_id=${botId}`.pipe(
        Effect.mapError(storage),
      );
    } else {
      yield* botFor(botId);
      const bound = yield* binding(email, botId);
      if (levels[mode] > levels[bound.max_mode]) return yield* error("forbidden");
      const row = yield* sql`INSERT INTO matter_gmail_grants(email,bot_id,mode)
        SELECT email,${botId},${mode} FROM matter_gmail_accounts WHERE email=${email}
        ON CONFLICT(email,bot_id) DO UPDATE SET mode=excluded.mode RETURNING email`.pipe(
        Effect.mapError(storage),
      );
      if (!row.length) return yield* error("not_found");
    }
    return yield* state;
  }, writes.withPermit);
  const accounts = Effect.fn("MatterBotGmail.accounts")(function* (
    botId: string,
    context: GmailContext = "chat",
  ) {
    yield* requireEnabled;
    if (!(yield* botFor(botId)).enabled) return yield* error("forbidden");
    const rows = yield* sql<{
      email: string;
      mode: MatterBotGmailMode;
    }>`SELECT email,mode FROM matter_gmail_grants JOIN matter_gmail_mcp USING(email)
        WHERE bot_id=${botId} AND (owner IS NULL OR owner=${context === "chat" ? botId : null}) ORDER BY email`.pipe(
      Effect.mapError(storage),
    );
    return { accounts: rows };
  });
  const authorize = Effect.fn("MatterBotGmail.authorize")(function* (
    botId: string,
    address: string | undefined,
    operation: MatterBotGmailMode | "search",
    context: GmailContext = "chat",
  ) {
    const list = (yield* accounts(botId, context)).accounts;
    if (address === undefined && (operation !== "search" || list.length > 1))
      return yield* error("invalid_request");
    const mode = operation === "search" ? "read" : operation;
    const allowed =
      address === undefined ? list[0] : list.find((row) => row.email === normalize(address));
    if (!allowed || !(levels[allowed.mode] >= levels[mode])) return yield* error("forbidden");
    return allowed.email;
  });
  const search = Effect.fn("MatterBotGmail.search")(function* (
    botId: string,
    input: { readonly email?: string; readonly query: string; readonly offset?: number },
    context: GmailContext = "chat",
  ) {
    const email = yield* authorize(botId, input.email, "search", context);
    const offset = input.offset ?? 0;
    if (
      !input.query.trim() ||
      /[\p{Cc}\p{Zl}\p{Zp}]/u.test(input.query) ||
      input.query.length > 2048 ||
      !Number.isSafeInteger(offset) ||
      offset < 0
    )
      return yield* error("invalid_request");
    const page = yield* call(
      botId,
      { op: "search", email, offset, query: input.query },
      searchResult,
      context,
    );
    yield* authorize(botId, email, "read", context);
    if (page.email !== email || (page.nextOffset !== null && page.nextOffset <= offset))
      return yield* error("unavailable");
    return page;
  });
  const read = Effect.fn("MatterBotGmail.read")(function* (
    botId: string,
    input: { readonly email: string; readonly threadId: string },
  ) {
    const email = yield* authorize(botId, input.email, "read");
    if (!threadIdPattern.test(input.threadId)) return yield* error("invalid_request");
    const result = yield* call(
      botId,
      { op: "read", email, threadId: input.threadId },
      threadResult,
    );
    yield* authorize(botId, email, "read");
    if (result.email !== email || result.threadId !== input.threadId)
      return yield* error("unavailable");
    if (result.messages.length === 0) return yield* error("not_found");
    return result;
  });
  const compose = <S extends "draft" | "sent">(op: "draft" | "send", status: S) =>
    Effect.fn("MatterBotGmail.compose")(function* (botId: string, input: GmailMessage) {
      const email = yield* authorize(botId, input.email, op);
      if (!validMessage(input)) return yield* error("invalid_request");
      return yield* call(
        botId,
        { ...input, op, email },
        Schema.Struct({ status: Schema.Literal(status) }),
      );
    }, writes.withPermit);
  return {
    enabled,
    state,
    discover,
    connect,
    disconnect,
    access,
    accounts,
    accountKey: (botId: string, email: string) =>
      binding(email, botId).pipe(Effect.map(legacyBinding)),
    search,
    read,
    draft: compose("draft", "draft"),
    send: compose("send", "sent"),
  };
});
export class MatterBotGmailService extends Context.Service<
  MatterBotGmailService,
  Effect.Success<typeof make>
>()("t3/matter/bots/gmail/MatterBotGmailService") {}
export const layer = Layer.effect(MatterBotGmailService, make);
