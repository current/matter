import * as Schema from "effect/Schema";

/** Bot Slack's Socket Mode link. The tokens never leave the server. */
export const MatterBotSlackConnectionState = Schema.Literals([
  "needs_tokens",
  "connecting",
  "connected",
  "error",
]);
export type MatterBotSlackConnectionState = typeof MatterBotSlackConnectionState.Type;

export const MatterBotSlackStatus = Schema.Struct({
  /** Which tokens are saved on the host. */
  botToken: Schema.Boolean,
  appToken: Schema.Boolean,
  state: MatterBotSlackConnectionState,
  /** The workspace and the app's bot user, once Slack has said who they are. */
  team: Schema.NullOr(Schema.String),
  botUser: Schema.NullOr(Schema.String),
  /** Safe to show: Slack's own error code or a short note, never a token. */
  detail: Schema.NullOr(Schema.String),
  /** The bot that answers DMs and mentions that name no bot. Null: the oldest bot. */
  defaultBotId: Schema.NullOr(Schema.String),
});
export type MatterBotSlackStatus = typeof MatterBotSlackStatus.Type;

const Token = (prefix: string) =>
  Schema.String.check(
    Schema.isMaxLength(512),
    Schema.makeFilter(
      (value: string) =>
        value === "" ||
        value.trim().startsWith(prefix) ||
        `Expected a token that starts with ${prefix}`,
    ),
  );

/** An empty string removes that token; a missing key leaves it as it is. */
export const MatterBotSlackTokensRequest = Schema.Struct({
  botToken: Schema.optionalKey(Token("xoxb-")),
  appToken: Schema.optionalKey(Token("xapp-")),
});
export type MatterBotSlackTokensRequest = typeof MatterBotSlackTokensRequest.Type;

export const MatterBotSlackDefaultBotRequest = Schema.Struct({
  botId: Schema.NullOr(Schema.String),
});
export type MatterBotSlackDefaultBotRequest = typeof MatterBotSlackDefaultBotRequest.Type;

/** A channel the app is in, for the per-bot channel picker. */
export const MatterBotSlackChannel = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  isPrivate: Schema.Boolean,
  /** The bot that reads every message here, if one does. A channel has at most one. */
  listenerBotId: Schema.optionalKey(Schema.NullOr(Schema.String)),
});
export type MatterBotSlackChannel = typeof MatterBotSlackChannel.Type;

/**
 * Where one bot listens. Every bot answers DMs that name it and @mentions that name it; a channel
 * it listens in is one where it also reads every new message without being mentioned.
 */
export const MatterBotSlackChannelChange = Schema.Struct({
  channel: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(32)),
  listen: Schema.Boolean,
});
export type MatterBotSlackChannelChange = typeof MatterBotSlackChannelChange.Type;

/** Scopes and events Bot Slack uses; the manifest below asks for exactly these. */
const MATTER_SLACK_BOT_SCOPES = [
  "app_mentions:read",
  "channels:history",
  "channels:read",
  "chat:write",
  "chat:write.customize",
  "groups:history",
  "groups:read",
  "im:history",
  "im:read",
  "mpim:history",
  "mpim:read",
  "users:read",
] as const;
const MATTER_SLACK_BOT_EVENTS = [
  "app_mention",
  "message.channels",
  "message.groups",
  "message.im",
  "message.mpim",
] as const;

/** Paste into api.slack.com/apps → Create New App → From a manifest. Socket Mode: no public URL. */
export const MATTER_SLACK_APP_MANIFEST = {
  display_information: {
    name: "Matter Bots",
    description: "Talk to your Matter Bots from Slack.",
  },
  features: {
    app_home: {
      home_tab_enabled: false,
      messages_tab_enabled: true,
      messages_tab_read_only_enabled: false,
    },
    bot_user: { display_name: "Matter", always_online: true },
  },
  oauth_config: { scopes: { bot: [...MATTER_SLACK_BOT_SCOPES] } },
  settings: {
    event_subscriptions: { bot_events: [...MATTER_SLACK_BOT_EVENTS] },
    interactivity: { is_enabled: false },
    org_deploy_enabled: false,
    socket_mode_enabled: true,
    token_rotation_enabled: false,
  },
};
