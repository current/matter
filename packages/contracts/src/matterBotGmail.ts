import * as Schema from "effect/Schema";
import { TrimmedNonEmptyString } from "./baseSchemas.ts";

const Email = TrimmedNonEmptyString.check(
  Schema.isMaxLength(320),
  Schema.isPattern(/^[^\s<>,;@]+@[^\s<>,;@]+$/),
);
export const MatterBotGmailAccount = Schema.Struct({ email: Email });
export const MatterBotGmailConnect = Schema.Struct({
  email: Email,
  source: TrimmedNonEmptyString.check(Schema.isMaxLength(256)),
});
export const MatterBotGmailMode = Schema.Literals(["read", "draft", "send"]);
export type MatterBotGmailMode = typeof MatterBotGmailMode.Type;

export const MatterBotGmailAccess = Schema.Struct({
  email: Email,
  botId: TrimmedNonEmptyString,
  mode: Schema.Literals(["off", ...MatterBotGmailMode.literals]),
});
export type MatterBotGmailAccess = typeof MatterBotGmailAccess.Type;

export const MatterBotGmailState = Schema.Struct({
  mcp: Schema.Literal(true),
  accounts: Schema.Array(
    Schema.Struct({
      email: Email,
      connector: Schema.optionalKey(Schema.String),
      maxMode: Schema.optionalKey(MatterBotGmailMode),
      botId: Schema.optionalKey(Schema.String),
      grants: Schema.Array(Schema.Struct({ botId: Schema.String, mode: MatterBotGmailMode })),
    }),
  ),
});
export type MatterBotGmailState = typeof MatterBotGmailState.Type;
export const MatterBotGmailDiscovery = Schema.Struct({
  accounts: Schema.Array(
    Schema.Struct({
      email: Email,
      source: Schema.String,
      connector: Schema.String,
      maxMode: MatterBotGmailMode,
      botId: Schema.optionalKey(Schema.String),
    }),
  ),
  incomplete: Schema.Boolean,
});
export type MatterBotGmailDiscovery = typeof MatterBotGmailDiscovery.Type;
