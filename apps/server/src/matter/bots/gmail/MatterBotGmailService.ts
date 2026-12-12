import {
  MatterBotGmailDiscovery,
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
import { makeAsideGmail, MatterBotGmailError, type GmailMessage } from "./asideGmail.ts";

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
const normalize = (email: string) => email.trim().toLowerCase();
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
  const call = yield* makeAsideGmail;
  const enabled = addons.isEnabled("matter-bots");
  const requireEnabled = Effect.gen(function* () {
    if (!(yield* enabled)) return yield* error("disabled");
  });
  yield* sql`CREATE TABLE IF NOT EXISTS matter_gmail_accounts(email TEXT PRIMARY KEY NOT NULL)`;
  yield* sql`CREATE TABLE IF NOT EXISTS matter_gmail_grants(email TEXT NOT NULL REFERENCES matter_gmail_accounts(email) ON DELETE CASCADE, bot_id TEXT NOT NULL, mode TEXT NOT NULL CHECK(mode IN ('read','draft','send')), PRIMARY KEY(email,bot_id))`;
  const state = Effect.gen(function* () {
    const rows = yield* sql<{
      email: string;
      bot_id: string | null;
      mode: MatterBotGmailMode | null;
    }>`SELECT a.email, g.bot_id,g.mode FROM matter_gmail_accounts a LEFT JOIN matter_gmail_grants g ON g.email=a.email ORDER BY a.email,g.bot_id`.pipe(
      Effect.mapError(storage),
    );
    const grouped = new Map<string, Array<{ botId: string; mode: MatterBotGmailMode }>>();
    for (const row of rows) {
      const grants = grouped.get(row.email) ?? [];
      if (row.bot_id && row.mode) grants.push({ botId: row.bot_id, mode: row.mode });
      grouped.set(row.email, grants);
    }
    return {
      accounts: Array.from(grouped, ([email, grants]) => ({ email, grants })),
    } satisfies MatterBotGmailState;
  });
  const discover = requireEnabled.pipe(
    Effect.andThen(call({ op: "discover" }, MatterBotGmailDiscovery)),
  );
  const connect = Effect.fn("MatterBotGmail.connect")(function* (address: string) {
    const email = normalize(address);
    if (!(yield* discover).emails.includes(email)) return yield* error("sign_in");
    yield* sql`INSERT OR IGNORE INTO matter_gmail_accounts(email) VALUES(${email})`.pipe(
      Effect.mapError(storage),
    );
    return yield* state;
  });
  // Serialize revocations with pending deliveries. Once a revocation returns, no earlier
  // approval can begin a delivery with the old grant.
  const writes = yield* Semaphore.make(1);
  const disconnect = Effect.fn("MatterBotGmail.disconnect")(function* (address: string) {
    const email = normalize(address);
    yield* sql
      .withTransaction(
        Effect.gen(function* () {
          yield* sql`DELETE FROM matter_gmail_grants WHERE email=${email}`;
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
      const row = yield* sql`INSERT INTO matter_gmail_grants(email,bot_id,mode)
        SELECT email,${botId},${mode} FROM matter_gmail_accounts WHERE email=${email}
        ON CONFLICT(email,bot_id) DO UPDATE SET mode=excluded.mode RETURNING email`.pipe(
        Effect.mapError(storage),
      );
      if (!row.length) return yield* error("not_found");
    }
    return yield* state;
  }, writes.withPermit);
  const accounts = Effect.fn("MatterBotGmail.accounts")(function* (botId: string) {
    yield* requireEnabled;
    if (!(yield* botFor(botId)).enabled) return yield* error("forbidden");
    const rows = yield* sql<{
      email: string;
      mode: MatterBotGmailMode;
    }>`SELECT email,mode FROM matter_gmail_grants JOIN matter_gmail_accounts USING(email)
        WHERE bot_id=${botId} ORDER BY email`.pipe(Effect.mapError(storage));
    return { accounts: rows };
  });
  const authorize = Effect.fn("MatterBotGmail.authorize")(function* (
    botId: string,
    address: string | undefined,
    operation: MatterBotGmailMode | "search",
  ) {
    const list = (yield* accounts(botId)).accounts;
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
  ) {
    const email = yield* authorize(botId, input.email, "search");
    const offset = input.offset ?? 0;
    if (
      !input.query.trim() ||
      /[\p{Cc}\p{Zl}\p{Zp}]/u.test(input.query) ||
      input.query.length > 2048 ||
      !Number.isSafeInteger(offset) ||
      offset < 0
    )
      return yield* error("invalid_request");
    const page = yield* call({ op: "search", email, offset, query: input.query }, searchResult);
    yield* authorize(botId, email, "read");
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
    const result = yield* call({ op: "read", email, threadId: input.threadId }, threadResult);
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
