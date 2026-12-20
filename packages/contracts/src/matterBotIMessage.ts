import * as Schema from "effect/Schema";
import { EnvironmentId } from "./baseSchemas.ts";

export const IMessageHandles = Schema.Array(Schema.String.check(Schema.isMaxLength(254))).check(
  Schema.isMaxLength(64),
);
export const IMessageSettings = Schema.Struct({
  bridgeId: Schema.NullOr(EnvironmentId),
  handles: IMessageHandles,
  ownerHandles: Schema.optionalKey(IMessageHandles),
  error: Schema.NullOr(Schema.String),
});
export type IMessageSettings = typeof IMessageSettings.Type;
export const IMessagePane = Schema.Literals(["disk", "automation"]);
export const IMessageBinding = Schema.Struct({
  botId: Schema.String.check(Schema.isUUID()),
  generation: Schema.String.check(Schema.isUUID()),
});
export const IMessageEnrollment = Schema.Struct({
  ...IMessageBinding.fields,
  session: Schema.String,
  handles: IMessageHandles,
  ownerHandles: Schema.optionalKey(IMessageHandles),
});
export type IMessageEnrollment = typeof IMessageEnrollment.Type;
export const IMessageEntry = Schema.Struct({
  row: Schema.Int,
  guid: Schema.String,
  chat: Schema.String,
  sender: Schema.String,
  participants: IMessageHandles,
  text: Schema.String,
  /** True only when the bridge Mac verified a 1-on-1 DM from its own signed-in iMessage account. */
  ownerVerified: Schema.optionalKey(Schema.Boolean),
});
export type IMessageEntry = typeof IMessageEntry.Type;
