import * as Schema from "effect/Schema";

import { TrimmedNonEmptyString } from "./baseSchemas.ts";

/** A per-bot Telegram or Discord link. Tokens are write-only and never leave the host. */
export const MatterBotChannelKind = Schema.Literals(["telegram", "discord"]);
export type MatterBotChannelKind = typeof MatterBotChannelKind.Type;

export const MatterBotChannelConnectionState = Schema.Literals([
  "needs_token",
  "connecting",
  "connected",
  "error",
]);
export type MatterBotChannelConnectionState = typeof MatterBotChannelConnectionState.Type;

export const MatterBotChannelAccount = Schema.Struct({
  id: Schema.String,
  username: Schema.NullOr(Schema.String),
  name: Schema.NullOr(Schema.String),
});
export type MatterBotChannelAccount = typeof MatterBotChannelAccount.Type;

export const MatterBotChannelStatus = Schema.Struct({
  botId: Schema.String,
  /** Whether a token is saved on the host; the token itself is never returned. */
  token: Schema.Boolean,
  state: MatterBotChannelConnectionState,
  /** The external bot account once the platform has identified it. */
  account: Schema.NullOr(MatterBotChannelAccount),
  /** Safe to show: the platform's short error, never a token. */
  detail: Schema.NullOr(Schema.String),
  /** User ids or handles allowed to talk to this bot. Empty means nobody. */
  allowlist: Schema.Array(Schema.String),
  /** Telegram only: the public base URL that enables webhook delivery; null means long polling. */
  webhookUrl: Schema.NullOr(Schema.String),
  webhookActive: Schema.Boolean,
});
export type MatterBotChannelStatus = typeof MatterBotChannelStatus.Type;

export const MatterBotChannelTokenRequest = Schema.Struct({
  token: TrimmedNonEmptyString.check(Schema.isMaxLength(512)),
});
export type MatterBotChannelTokenRequest = typeof MatterBotChannelTokenRequest.Type;

export const MatterBotChannelSettingsRequest = Schema.Struct({
  allowlist: Schema.Array(TrimmedNonEmptyString.check(Schema.isMaxLength(128))).check(
    Schema.isMaxLength(100),
  ),
  /** Telegram only: a public http(s) base URL, or null/empty for long polling. */
  webhookUrl: Schema.optionalKey(Schema.NullOr(Schema.String.check(Schema.isMaxLength(512)))),
});
export type MatterBotChannelSettingsRequest = typeof MatterBotChannelSettingsRequest.Type;
