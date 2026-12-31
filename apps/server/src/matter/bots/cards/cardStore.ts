import { MatterBotCard, type MatterBotCardResult } from "@t3tools/contracts/matterBotCards";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import { createRuleTables } from "./cardRules.ts";

/**
 * Cards live in a fork table, outside upstream's migrations. `effect_json` is the host's own:
 * what a confirm card does when confirmed (create a routine, hatch a bot); it never reaches a
 * client. `matter_bot_card_actions` keys every user action by the id its client chose, so a
 * retried request changes nothing.
 */
export const createCardTables = Effect.fn("createCardTables")(function* (sql: SqlClient.SqlClient) {
  yield* sql`CREATE TABLE IF NOT EXISTS matter_bot_cards (
      id TEXT PRIMARY KEY, bot_id TEXT NOT NULL, thread_id TEXT NOT NULL, run_id TEXT,
      kind TEXT NOT NULL, revision INTEGER NOT NULL, state TEXT NOT NULL, title TEXT,
      payload_json TEXT NOT NULL, result_json TEXT, effect_json TEXT, origin TEXT NOT NULL,
      edited_by TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, expires_at TEXT)`;
  yield* sql`CREATE INDEX IF NOT EXISTS matter_bot_cards_by_thread ON matter_bot_cards(bot_id,thread_id)`;
  yield* sql`CREATE TABLE IF NOT EXISTS matter_bot_card_actions (
      action_id TEXT PRIMARY KEY, card_id TEXT NOT NULL, revision INTEGER NOT NULL,
      action TEXT NOT NULL, viewer TEXT NOT NULL, at TEXT NOT NULL)`;
  yield* createRuleTables(sql);
});

export interface CardRow {
  readonly id: string;
  readonly bot_id: string;
  readonly thread_id: string;
  readonly run_id: string | null;
  readonly kind: string;
  readonly revision: number;
  readonly state: string;
  readonly title: string | null;
  readonly payload_json: string;
  readonly result_json: string | null;
  readonly effect_json: string | null;
  readonly origin: string;
  readonly edited_by: string;
  readonly created_at: string;
  readonly updated_at: string;
  readonly expires_at: string | null;
}

const decodeCard = Schema.decodeUnknownOption(MatterBotCard);
const parse = (json: string | null): unknown => {
  if (json === null) return null;
  try {
    return JSON.parse(json);
  } catch {
    return undefined;
  }
};

/** Draft-only cards posted before the payload said so still say it, from the host's own record. */
const payloadOf = (row: CardRow): unknown => {
  const payload = parse(row.payload_json);
  if (row.kind !== "email_draft" || typeof payload !== "object" || payload === null) return payload;
  const input = effectOf(row)?.input as { readonly args?: { readonly op?: unknown } } | undefined;
  return input?.args?.op === "gmail_create_draft" ? { ...payload, draftOnly: true } : payload;
};

/** A row the current contract can't read (a newer host's kind) is left out, not an error. */
export const rowToCard = (row: CardRow): MatterBotCard | undefined =>
  Option.getOrUndefined(
    decodeCard({
      id: row.id,
      botId: row.bot_id,
      threadId: row.thread_id,
      runId: row.run_id,
      kind: row.kind,
      revision: row.revision,
      state: row.state,
      title: row.title,
      payload: payloadOf(row),
      result: parse(row.result_json),
      origin: row.origin,
      editedBy: row.edited_by,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      expiresAt: row.expires_at,
    }),
  );

export const resultJson = (result: MatterBotCardResult | null) =>
  result === null ? null : JSON.stringify(result);

export const toJson = (value: unknown) => JSON.stringify(value);

/**
 * What a confirm card does on the host once the user confirms it. Stored with the card and never
 * sent to a client. Handlers are registered by the feature that owns the effect.
 */
export interface CardEffect {
  readonly type: string;
  readonly input: unknown;
}
export const effectOf = (row: Pick<CardRow, "effect_json">): CardEffect | null => {
  const value = parse(row.effect_json);
  return typeof value === "object" &&
    value !== null &&
    typeof (value as CardEffect).type === "string"
    ? (value as CardEffect)
    : null;
};
