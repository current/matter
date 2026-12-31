import type { MatterBotCard } from "@t3tools/contracts/matterBotCards";
import type { MatterBotConnectionTool } from "@t3tools/contracts/matterBotConnections";
import type { OrchestrationV2Run } from "@t3tools/contracts/orchestrationV2";
import * as Option from "effect/Option";
import * as Cause from "effect/Cause";
import * as Schema from "effect/Schema";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import { hashToolInput } from "@t3tools/provider-core/server/McpProviderSessions";

import { ConnectorFailure, connectorMessage, isConnectorFailure } from "./connectorFailure.ts";
import { MatterBotError } from "../MatterBotStore.ts";
import { sendRulesFor } from "../cards/cardRules.ts";
import type { Entry } from "./lazyToolCatalog.ts";

const mutation =
  /(^|[_-])(accept|add|approve|archive|assign|buy|cancel|charge|checkout|close|commit|copy|create|delete|deploy|disable|enable|execute|forward|grant|invite|link|mark|merge|modify|move|patch|pay|post|publish|purchase|put|register|reject|remove|rename|replace|reply|reset|revoke|run|schedule|send|set|share|start|stop|submit|subscribe|trigger|unassign|unlink|unsubscribe|update|upload|upsert|write|and|or|then)([_-]|$)/i;
const json = Schema.fromJsonString(Schema.Unknown);
const encode = Schema.encodeSync(json);
const decode = Schema.decodeUnknownEffect(json);
type Args = Record<string, unknown>;
type Rule = "allow" | "ask" | "deny";
type Policy = { tainted: boolean; trusted?: boolean; approved?: boolean; rule?: Rule };
const safeRead = (tool: MatterBotConnectionTool & { server?: string }) => {
  if (tool.readOnly && tool.server?.startsWith("API/") && tool.description?.startsWith("GET "))
    return true;
  const name = tool.name.replace(/([a-z])([A-Z])/g, "$1_$2").replace(/\W/g, "_");
  return (
    tool.readOnly &&
    !mutation.test(name) &&
    /(^|[_-])(get|list|search|find|read|query)([_-]|$)/i.test(name)
  );
};
export function decision(tool: MatterBotConnectionTool | undefined, policy: Policy) {
  if (!tool || tool.mode === "off" || policy.rule === "deny") return "deny";
  const read = safeRead(tool);
  if (policy.approved || policy.rule === "allow") return read ? "read" : "write";
  if (policy.rule === "ask" || tool.mode === "ask") return "ask";
  if (read) return policy.tainted && !policy.trusted ? "ask" : "read";
  return policy.tainted || tool.readOnly ? "ask" : "write";
}
export function outsideOrigin(
  run: Pick<OrchestrationV2Run, "trigger" | "hiddenPrompt" | "unattended" | "userMessageId">,
) {
  return !!(
    run.unattended ||
    run.hiddenPrompt ||
    (run.trigger && run.trigger !== "user") ||
    /^(scheduled-task|matter-card|matter-bot-(?:channel|event|card|room|watch)):/i.test(
      run.userMessageId,
    )
  );
}
function outsideResult(entry: Entry, result: unknown) {
  if (
    result === null ||
    result === undefined ||
    result === "" ||
    typeof result === "boolean" ||
    typeof result === "number"
  )
    return false;
  if (Array.isArray(result)) return result.length > 0;
  if (typeof result !== "object") return true;
  if (!entry.readOnly && /^(Google|Gmail|Calendar)\//.test(entry.server)) {
    return Object.keys(result).some(
      (key) => !["id", "url", "status", "threadId", "labelIds"].includes(key),
    );
  }
  return Object.entries(result).some(
    ([key, value]) =>
      !(key === "isError" && typeof value === "boolean") &&
      !(key === "content" && Array.isArray(value) && !value.length),
  );
}
type State = "pending_approval" | "executing" | "completed" | "failed" | "uncertain";
type Row = { state: State; card_id: string | null; result: string | null };
type Call = {
  bot: string;
  run: string;
  entry: Entry;
  binding: string;
  args: Args;
  outside: boolean;
  reviewOnly?: boolean;
};
const pendingResult = (card: MatterBotCard) => ({
  status: "awaiting_approval",
  matterCard: { cardId: card.id, kind: card.kind, revision: card.revision },
});
const decodeFailure = Schema.decodeUnknownOption(Schema.fromJsonString(ConnectorFailure));
const storedFailure = (row: Row) =>
  row.state === "failed" || row.state === "uncertain"
    ? Option.getOrUndefined(decodeFailure(row.result))
    : undefined;
const denied = () => new MatterBotError({ reason: "forbidden" });
export const makeRunProvenance = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE IF NOT EXISTS matter_bot_effects (key TEXT PRIMARY KEY)`;
  const mark = (key: string) => sql`INSERT OR IGNORE INTO matter_bot_effects(key) VALUES(${key})`;
  const has = (key: string) =>
    sql`SELECT 1 FROM matter_bot_effects WHERE key=${key}`.pipe(
      Effect.map((rows) => !!rows.length),
    );
  const outside = (run: string) => has("external:" + run);
  // A private read guards later writes and memory without prompting on every subsequent read.
  const tainted = (run: string) =>
    has("read:" + run).pipe(Effect.flatMap((read) => (read ? Effect.succeed(true) : outside(run))));
  const taint = (run: string) => mark("external:" + run);
  return { mark, has, taint, tainted, outside };
});

// Recovery belongs to the card service's single gate, never to per-turn provenance writes.
export const makeGate = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const { mark, has, taint, tainted, outside } = yield* makeRunProvenance;
  yield* sql`CREATE TABLE IF NOT EXISTS matter_bot_connector_effects (key TEXT PRIMARY KEY,state TEXT NOT NULL,card_id TEXT UNIQUE,result TEXT)`;
  yield* sql`CREATE TABLE IF NOT EXISTS matter_bot_connector_rules (bot TEXT,server TEXT,tool TEXT,site TEXT,binding TEXT,policy TEXT NOT NULL,PRIMARY KEY(bot,server,tool,site,binding))`;
  yield* sql`UPDATE matter_bot_connector_effects SET state='uncertain' WHERE state='executing'`;
  yield* sql`CREATE TABLE IF NOT EXISTS matter_bot_connector_approvals (card_id TEXT PRIMARY KEY, action TEXT NOT NULL)`;
  const attempts = new Map<string, { id: string; counts: Map<string, number> }>();
  function occurrence(thread: string, attempt: string, run: string, id: string, args: Args) {
    const base = hashToolInput({ run, id, args });
    let current = attempts.get(thread);
    if (current?.id !== attempt) {
      current = { id: attempt, counts: new Map() };
      attempts.set(thread, current);
    }
    const index = current.counts.get(base) ?? 0;
    current.counts.set(base, index + 1);
    return index ? hashToolInput({ base, index }) : base;
  }
  const saveRule = (
    bot: string,
    server: string,
    tool: string,
    site: string,
    binding: string,
    policy: Rule,
  ) =>
    sql`INSERT OR REPLACE INTO matter_bot_connector_rules VALUES(${bot},${server},${tool},${site},${binding},${policy})`;
  const policy = Effect.fn("BotToolGate.policy")(function* (call: Call, approved = false) {
    const { entry, run, bot, args, binding } = call;
    const site =
      typeof args.url === "string" && URL.canParse(args.url) ? new URL(args.url).origin : "";
    const [rule] = yield* sql<{
      policy: Rule;
    }>`SELECT policy FROM matter_bot_connector_rules WHERE bot=${bot} AND server=${entry.server}
     AND tool IN ('',${entry.name}) AND site IN ('',${site}) AND binding IN ('',${binding})
     ORDER BY (policy='deny') DESC,(site!='') DESC,(tool!='') DESC,(policy='ask') DESC LIMIT 1`;
    const trust = hashToolInput({ bot, run, server: entry.server, site });
    const checkOrigin = safeRead(entry) ? outside : tainted;
    const untrusted = call.outside || (yield* checkOrigin(run));
    const recipientAllowed =
      !untrusted &&
      !rule &&
      entry.name === "gmail_send_email" &&
      /^(Google\/gmail|Gmail)\//.test(entry.server) &&
      typeof args.to === "string" &&
      !!(yield* sendRulesFor(bot, "gmail", [args.to]).pipe(
        Effect.provideService(SqlClient.SqlClient, sql),
      ));
    const action = decision(entry, {
      tainted: untrusted,
      trusted: yield* has(trust),
      approved: approved || recipientAllowed,
      ...(rule ? { rule: rule.policy } : {}),
    });
    return {
      action: call.reviewOnly && action !== "deny" ? ("ask" as const) : action,
      trust,
      site,
    };
  });
  const lookup = (key: string) =>
    sql<Row>`SELECT * FROM matter_bot_connector_effects WHERE key=${key}`.pipe(
      Effect.map((rows) => rows[0]),
    );
  const reserve = Effect.fn("BotToolGate.reserve")(function* (key: string, ask: boolean) {
    if (yield* has(key)) return false;
    const rows =
      yield* sql`INSERT INTO matter_bot_connector_effects(key,state) VALUES(${key},${ask ? "pending_approval" : "executing"}) ON CONFLICT DO NOTHING RETURNING key`;
    return rows.length === 1;
  });
  const finish = (key: string, state: State, result: unknown = null) =>
    sql`UPDATE matter_bot_connector_effects SET state=${state},result=${encode(result ?? null)} WHERE key=${key} AND state='executing'`;
  const execute = Effect.fn("BotToolGate.execute")(function* <E, F>(
    call: Call,
    key: string,
    invoke: Effect.Effect<unknown, E>,
    ask: (key: string) => Effect.Effect<MatterBotCard, F>,
    approval?: { cardId: string; always: boolean },
  ) {
    const { action, trust, site } = yield* policy(call, !!approval);
    if (action === "deny") return yield* denied();
    const { bot, entry, binding, run } = call;
    const pending = yield* sql.withTransaction(
      Effect.gen(function* () {
        if (approval) {
          const claimed =
            yield* sql`UPDATE matter_bot_connector_effects SET state='executing' WHERE key=${key} AND card_id=${approval.cardId} AND state='pending_approval' RETURNING key`;
          if (!claimed.length) return yield* denied();
          if (approval.always)
            yield* saveRule(bot, entry.server, entry.name, site, binding, "allow");
          return;
        }
        const existing = yield* lookup(key);
        if (existing) {
          if (existing.state === "completed" || existing.state === "pending_approval")
            return { value: yield* decode(existing.result ?? "null") };
          const failure = storedFailure(existing) ?? denied();
          return yield* failure;
        }
        const actionKey = hashToolInput({
          bot,
          run,
          server: entry.server,
          tool: entry.name,
          binding,
        });
        if (yield* has("denied:" + actionKey)) return yield* denied();
        if (action === "read") return;
        if (!(yield* reserve(key, action === "ask"))) return yield* denied();
        if (action === "ask") {
          const card = yield* ask(key);
          yield* sql`INSERT INTO matter_bot_connector_approvals(card_id,action) VALUES(${card.id},${actionKey})`;
          const value = pendingResult(card);
          yield* sql`UPDATE matter_bot_connector_effects SET card_id=${card.id},result=${encode(value)} WHERE key=${key}`;
          return { value };
        }
      }),
    );
    if (pending) return pending.value;
    const tracked = action !== "read" || !!approval;
    const response = yield* invoke.pipe(
      Effect.onError((cause) => {
        if (!tracked) return Effect.void;
        const failure = Cause.squash(cause);
        if (isConnectorFailure(failure))
          return finish(
            key,
            failure.uncertain ? "uncertain" : "failed",
            new ConnectorFailure({ message: failure.message, uncertain: failure.uncertain }),
          ).pipe(Effect.orDie);
        return finish(key, entry.readOnly ? "failed" : "uncertain").pipe(Effect.orDie);
      }),
    );
    const failed =
      !!response &&
      typeof response === "object" &&
      "isError" in response &&
      response.isError === true;
    const failure = failed
      ? new ConnectorFailure({ message: connectorMessage(response), uncertain: false })
      : undefined;
    yield* sql.withTransaction(
      Effect.gen(function* () {
        if (!failed) yield* mark(trust);
        if (outsideResult(entry, response)) {
          if (!call.outside && safeRead(entry)) yield* mark("read:" + run);
          else yield* taint(run);
        }
        if (tracked) yield* finish(key, failed ? "failed" : "completed", failure ?? response);
      }),
    );
    if (failure) return yield* failure;
    return response;
  });
  const cardOutcome = (cardId: string) =>
    sql<Row>`SELECT * FROM matter_bot_connector_effects WHERE card_id=${cardId}`.pipe(
      Effect.map(([row]) => row && { ...row, failure: storedFailure(row) }),
    );
  const refresh = (card: MatterBotCard, reopen = false) =>
    sql`UPDATE matter_bot_connector_effects SET result=${encode(pendingResult(card))},state='pending_approval'
      WHERE card_id=${card.id} AND (state='pending_approval' OR (${reopen ? 1 : 0}=1 AND state='failed' AND result='expired'))`;
  const expire = (cardId: string) =>
    sql`UPDATE matter_bot_connector_effects SET state='failed',result='expired' WHERE card_id=${cardId} AND state='pending_approval'`;
  const close = Effect.fn("BotToolGate.close")(function* (cardId: string, dismissed = false) {
    const [approval] = yield* sql<{
      action: string;
    }>`DELETE FROM matter_bot_connector_approvals WHERE card_id=${cardId} RETURNING action`;
    if (dismissed && approval) yield* mark("denied:" + approval.action);
    yield* sql`UPDATE matter_bot_connector_effects SET state='failed' WHERE card_id=${cardId} AND state='pending_approval'`;
  });
  return {
    execute,
    policy,
    saveRule,
    occurrence,
    lookup,
    reserve,
    tainted: outside,
    close,
    expire,
    refresh,
    cardOutcome,
  };
});
