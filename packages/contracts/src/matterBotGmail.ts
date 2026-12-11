import * as Schema from "effect/Schema";
import { TrimmedNonEmptyString } from "./baseSchemas.ts";

const Email = TrimmedNonEmptyString.check(
  Schema.isMaxLength(320),
  Schema.isPattern(/^[^\s<>,;@]+@[^\s<>,;@]+$/),
);
export const MatterBotGmailAccount = Schema.Struct({ email: Email });
export const MatterBotGmailMode = Schema.Literals(["read", "draft", "send"]);
export type MatterBotGmailMode = typeof MatterBotGmailMode.Type;

export const MatterBotGmailAccess = Schema.Struct({
  email: Email,
  botId: TrimmedNonEmptyString,
  mode: Schema.Literals(["off", ...MatterBotGmailMode.literals]),
});
export type MatterBotGmailAccess = typeof MatterBotGmailAccess.Type;

export const MatterBotGmailState = Schema.Struct({
  accounts: Schema.Array(
    Schema.Struct({
      email: Email,
      grants: Schema.Array(Schema.Struct({ botId: Schema.String, mode: MatterBotGmailMode })),
    }),
  ),
});
export type MatterBotGmailState = typeof MatterBotGmailState.Type;
export const MatterBotGmailDiscovery = Schema.Struct({ emails: Schema.Array(Email) });
export type MatterBotGmailDiscovery = typeof MatterBotGmailDiscovery.Type;
