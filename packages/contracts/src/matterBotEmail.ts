import * as Schema from "effect/Schema";
import { TrimmedNonEmptyString } from "./baseSchemas.ts";

/** A Matter Bot's mailbox, on AgentMail. The API key never leaves the server. */
export const MatterBotEmailInbox = Schema.Struct({
  inboxId: Schema.String,
  address: Schema.String,
  createdAt: Schema.String,
});
export type MatterBotEmailInbox = typeof MatterBotEmailInbox.Type;

export const MatterBotEmailStatus = Schema.Struct({
  /** Whether an AgentMail API key is saved on the host. */
  configured: Schema.Boolean,
  inbox: Schema.NullOr(MatterBotEmailInbox),
});
export type MatterBotEmailStatus = typeof MatterBotEmailStatus.Type;

export const MatterBotEmailAttachment = Schema.Struct({
  attachmentId: Schema.String,
  filename: Schema.NullOr(Schema.String),
  size: Schema.Number,
  contentType: Schema.NullOr(Schema.String),
});
export type MatterBotEmailAttachment = typeof MatterBotEmailAttachment.Type;

export const MatterBotEmailMessageSummary = Schema.Struct({
  messageId: Schema.String,
  threadId: Schema.String,
  from: Schema.String,
  to: Schema.Array(Schema.String),
  subject: Schema.String,
  preview: Schema.String,
  timestamp: Schema.String,
  direction: Schema.Literals(["received", "sent"]),
  attachments: Schema.Array(MatterBotEmailAttachment),
});
export type MatterBotEmailMessageSummary = typeof MatterBotEmailMessageSummary.Type;

export const MatterBotEmailMessage = Schema.Struct({
  ...MatterBotEmailMessageSummary.fields,
  cc: Schema.Array(Schema.String),
  text: Schema.String,
});
export type MatterBotEmailMessage = typeof MatterBotEmailMessage.Type;

export const MatterBotEmailDraft = Schema.Struct({
  draftId: Schema.String,
  to: Schema.Array(Schema.String),
  cc: Schema.Array(Schema.String),
  subject: Schema.String,
  text: Schema.String,
  /** The message this draft answers, when it is a reply. */
  inReplyTo: Schema.NullOr(Schema.String),
  updatedAt: Schema.String,
});
export type MatterBotEmailDraft = typeof MatterBotEmailDraft.Type;

const Address = TrimmedNonEmptyString.check(Schema.isMaxLength(320));
const Recipients = Schema.Array(Address).check(Schema.isMaxLength(50));

/** A new draft or the edits to one. A reply's recipients default to the original's sender. */
export const MatterBotEmailDraftInput = Schema.Struct({
  to: Recipients,
  cc: Schema.optionalKey(Recipients),
  subject: Schema.String.check(Schema.isMaxLength(998)),
  text: Schema.String.check(Schema.isMaxLength(100_000)),
  replyToMessageId: Schema.optionalKey(TrimmedNonEmptyString),
});
export type MatterBotEmailDraftInput = typeof MatterBotEmailDraftInput.Type;

export const MatterBotEmailKeyRequest = Schema.Struct({
  /** An empty string removes the saved key. */
  apiKey: Schema.String.check(Schema.isMaxLength(512)),
});
export type MatterBotEmailKeyRequest = typeof MatterBotEmailKeyRequest.Type;

/** Every inbox on the AgentMail account, with the bot it belongs to, for Settings. */
export const MatterBotEmailAccountInbox = Schema.Struct({
  inboxId: Schema.String,
  address: Schema.String,
  botId: Schema.NullOr(Schema.String),
  botName: Schema.NullOr(Schema.String),
  botRetired: Schema.Boolean,
});
export type MatterBotEmailAccountInbox = typeof MatterBotEmailAccountInbox.Type;

/** AgentMail's free plan: three inboxes on one account. */
export const AGENTMAIL_FREE_INBOX_LIMIT = 3;
