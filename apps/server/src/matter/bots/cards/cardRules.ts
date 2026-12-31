import { randomUuidV4 } from "@t3tools/provider-core/server/randomUuid";
import type {
  MatterBotRule,
  MatterBotRuleChannel,
  MatterBotRuleKind,
  MatterBotRuleRef,
} from "@t3tools/contracts/matterBotCards";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * Per-bot send rules, in a fork table outside upstream's migrations. A rule names one exact
 * recipient and is looked up again at every send, so a revoked rule stops the next one. Rules are
 * written only by `saveRule`, which the card service calls for the user's own Send on a card;
 * nothing a bot calls reaches it.
 */
export const createRuleTables = Effect.fn("createRuleTables")(function* (sql: SqlClient.SqlClient) {
  yield* sql`CREATE TABLE IF NOT EXISTS matter_bot_rules (
      id TEXT PRIMARY KEY, bot_id TEXT NOT NULL, kind TEXT NOT NULL, channel TEXT NOT NULL,
      recipient TEXT NOT NULL, thread TEXT NOT NULL, label TEXT NOT NULL,
      source_card_id TEXT, created_by TEXT NOT NULL, created_at TEXT NOT NULL,
      revoked_at TEXT, revoked_by TEXT)`;
  yield* sql`CREATE UNIQUE INDEX IF NOT EXISTS matter_bot_rules_active
      ON matter_bot_rules(bot_id,kind,channel,recipient,thread) WHERE revoked_at IS NULL`;
});

interface RuleRow {
  readonly id: string;
  readonly bot_id: string;
  readonly kind: MatterBotRuleKind;
  readonly channel: MatterBotRuleChannel;
  readonly recipient: string;
  readonly thread: string;
  readonly label: string;
  readonly source_card_id: string | null;
  readonly created_at: string;
}

const toRule = (row: RuleRow): MatterBotRule => ({
  id: row.id,
  botId: row.bot_id,
  kind: row.kind,
  channel: row.channel,
  recipient: row.recipient,
  threadTs: row.thread === "" ? null : row.thread,
  label: row.label,
  sourceCardId: row.source_card_id,
  createdAt: row.created_at,
});
export const ruleRef = (rule: MatterBotRule): MatterBotRuleRef => ({
  id: rule.id,
  kind: rule.kind,
  label: rule.label,
});

/** Email addresses compare without case; every other recipient must match exactly. */
const normalizeRecipient = (channel: MatterBotRuleChannel, value: string) =>
  channel === "agentmail" || channel === "gmail" ? value.trim().toLowerCase() : value.trim();

export const listRules = Effect.fn("MatterBotRules.list")(function* (botId: string) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<RuleRow>`SELECT * FROM matter_bot_rules
    WHERE bot_id=${botId} AND revoked_at IS NULL ORDER BY created_at, id`;
  return rows.map(toRule);
});

/**
 * The `send_to` rules that cover every one of `recipients`, or null when any recipient has none.
 * A send to three addresses needs three rules: one never covers another address.
 */
export const sendRulesFor = Effect.fn("MatterBotRules.sendRulesFor")(function* (
  botId: string,
  channel: MatterBotRuleChannel,
  recipients: ReadonlyArray<string>,
) {
  const sql = yield* SqlClient.SqlClient;
  const wanted = [...new Set(recipients.map((value) => normalizeRecipient(channel, value)))];
  if (wanted.length === 0 || wanted.some((value) => value === "")) return null;
  const rows = yield* sql<RuleRow>`SELECT * FROM matter_bot_rules
    WHERE bot_id=${botId} AND kind='send_to' AND channel=${channel} AND thread=''
    AND recipient IN ${sql.in(wanted)} AND revoked_at IS NULL`;
  const found = new Map(rows.map((row) => [row.recipient, row]));
  const rules: MatterBotRule[] = [];
  for (const value of wanted) {
    const row = found.get(value);
    if (!row) return null;
    rules.push(toRule(row));
  }
  return rules;
});

/**
 * The `auto_reply` rule for an incoming message's conversation: one for that Slack thread, or one
 * for the whole conversation.
 */
export const autoReplyRuleFor = Effect.fn("MatterBotRules.autoReplyRuleFor")(function* (
  botId: string,
  channel: MatterBotRuleChannel,
  conversation: string,
  threadTs: string | null,
) {
  const sql = yield* SqlClient.SqlClient;
  const threads = threadTs ? [threadTs, ""] : [""];
  const [row] = yield* sql<RuleRow>`SELECT * FROM matter_bot_rules
    WHERE bot_id=${botId} AND kind='auto_reply' AND channel=${channel}
    AND recipient=${normalizeRecipient(channel, conversation)} AND thread IN ${sql.in(threads)}
    AND revoked_at IS NULL ORDER BY thread DESC LIMIT 1`;
  return row ? toRule(row) : null;
});

export interface RuleInput {
  readonly botId: string;
  readonly kind: MatterBotRuleKind;
  readonly channel: MatterBotRuleChannel;
  readonly recipient: string;
  readonly threadTs: string | null;
  readonly label: string;
  readonly sourceCardId: string;
  /** The authenticated session whose click saved it. */
  readonly createdBy: string;
}

/** Saves a rule the user chose on a card; one already in force is returned as it is. */
export const saveRule = Effect.fn("MatterBotRules.save")(function* (input: RuleInput) {
  const sql = yield* SqlClient.SqlClient;
  const recipient = normalizeRecipient(input.channel, input.recipient);
  const thread = input.threadTs ?? "";
  const at = DateTime.formatIso(yield* DateTime.now);
  const id = `mbr_${(yield* randomUuidV4).replaceAll("-", "")}`;
  yield* sql`INSERT OR IGNORE INTO matter_bot_rules (id, bot_id, kind, channel, recipient, thread,
      label, source_card_id, created_by, created_at)
    VALUES (${id}, ${input.botId}, ${input.kind}, ${input.channel}, ${recipient}, ${thread},
      ${input.label.slice(0, 320)}, ${input.sourceCardId}, ${input.createdBy}, ${at})`;
  const [row] = yield* sql<RuleRow>`SELECT * FROM matter_bot_rules
    WHERE bot_id=${input.botId} AND kind=${input.kind} AND channel=${input.channel}
    AND recipient=${recipient} AND thread=${thread} AND revoked_at IS NULL`;
  return row ? toRule(row) : null;
});

/** Revokes a rule; the next send looks it up and finds nothing. False when it was not in force. */
export const revokeRule = Effect.fn("MatterBotRules.revoke")(function* (
  botId: string,
  ruleId: string,
  by: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const at = DateTime.formatIso(yield* DateTime.now);
  const rows = yield* sql<RuleRow>`UPDATE matter_bot_rules SET revoked_at=${at}, revoked_by=${by}
    WHERE id=${ruleId} AND bot_id=${botId} AND revoked_at IS NULL RETURNING *`;
  const [row] = rows;
  return row ? toRule(row) : null;
});
