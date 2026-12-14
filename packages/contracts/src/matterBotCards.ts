/**
 * Cards a native Matter Bot posts in its chat. A card tool's output names the card
 * (`matterCard`), so clients draw it where the tool ran; the live card comes from
 * `GET /api/mattr/native-bots/:botId/cards` and its `/events` stream (keep the higher revision).
 */
import * as Schema from "effect/Schema";
import { NonBlankString, PositiveInt, TrimmedNonEmptyString } from "./baseSchemas.ts";

export const MatterBotCardId = Schema.String.check(Schema.isPattern(/^mbc_[a-z0-9]{12,40}$/));
export type MatterBotCardId = typeof MatterBotCardId.Type;

export const MatterBotCardKind = Schema.Literals([
  "email_draft",
  "message_draft",
  "choice",
  "form",
  "confirm",
  "event",
  "table",
  "link",
  "file",
  "checklist",
  "connect",
]);
export type MatterBotCardKind = typeof MatterBotCardKind.Type;

/**
 * `sending` blocks every action; `failed` with `result.error.uncertain` may have gone out and is
 * never offered to send again; `expired` is a routine's card after a day, or any open card of a
 * retired bot; `superseded` is reserved.
 */
export const MatterBotCardState = Schema.Literals([
  "open",
  "sending",
  "done",
  "dismissed",
  "expired",
  "failed",
  "superseded",
]);
export type MatterBotCardState = typeof MatterBotCardState.Type;

/** A routine's card never acts by itself and expires to a draft. */
export const MatterBotCardOrigin = Schema.Literals(["chat", "routine"]);
export type MatterBotCardOrigin = typeof MatterBotCardOrigin.Type;

const text = (max: number) => Schema.String.check(Schema.isMaxLength(max));
const label = (max: number) => TrimmedNonEmptyString.check(Schema.isMaxLength(max));
const EmailAddress = Schema.String.check(
  Schema.isMaxLength(320),
  Schema.isPattern(/^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/),
);
const HttpUrl = Schema.String.check(Schema.isMaxLength(2048), Schema.isPattern(/^https?:\/\/\S+$/));
const OptionId = Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_-]{1,40}$/));

/** Where an email goes out from: the bot's AgentMail inbox, or a Gmail account granted to it. */
export const MatterBotEmailDraftSource = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("agentmail"), address: text(320) }),
  Schema.Struct({ kind: Schema.Literal("gmail"), email: EmailAddress }),
]);
export type MatterBotEmailDraftSource = typeof MatterBotEmailDraftSource.Type;

/** Email attachments go out in one AgentMail request of at most 6 MB, base64 included. */
export const MATTER_BOT_EMAIL_ATTACHMENT_MAX_COUNT = 10;
export const MATTER_BOT_EMAIL_ATTACHMENT_MAX_TOTAL_BYTES = 4_000_000;

/**
 * A file on an email draft. The host keeps its bytes under the card by `id` (their SHA-256), so
 * the file the user saw is the one that goes out.
 */
export const MatterBotEmailDraftAttachment = Schema.Struct({
  id: Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/)),
  name: label(255),
  contentType: text(255),
  size: Schema.Int.check(
    Schema.isBetween({ minimum: 0, maximum: MATTER_BOT_EMAIL_ATTACHMENT_MAX_TOTAL_BYTES }),
  ),
});
export type MatterBotEmailDraftAttachment = typeof MatterBotEmailDraftAttachment.Type;

const EmailAttachments = Schema.Array(MatterBotEmailDraftAttachment).check(
  Schema.isMaxLength(MATTER_BOT_EMAIL_ATTACHMENT_MAX_COUNT),
);

/** What a draft's transport can carry. Gmail sends to exactly one `to`, with nothing else. */
export const matterBotEmailDraftSupports = (from: MatterBotEmailDraftSource) =>
  from.kind === "agentmail"
    ? { maxTo: 50, cc: true, bcc: true, attachments: true }
    : { maxTo: 1, cc: false, bcc: false, attachments: false };

/** An email the user reviews, edits and sends. Gmail takes exactly one `to` and no `cc`. */
export const MatterBotEmailDraftPayload = Schema.Struct({
  from: MatterBotEmailDraftSource,
  to: Schema.Array(EmailAddress).check(Schema.isMinLength(1), Schema.isMaxLength(50)),
  cc: Schema.Array(EmailAddress).check(Schema.isMaxLength(50)),
  /** AgentMail only; absent on drafts from older hosts. */
  bcc: Schema.optionalKey(Schema.Array(EmailAddress).check(Schema.isMaxLength(50))),
  subject: text(998),
  text: text(100_000),
  /** AgentMail only. */
  attachments: Schema.optionalKey(EmailAttachments),
  /** AgentMail: the message this answers. */
  inReplyTo: Schema.optionalKey(text(512)),
  /** Gmail: the thread this answers. */
  replyToThreadId: Schema.optionalKey(text(200)),
});
export type MatterBotEmailDraftPayload = typeof MatterBotEmailDraftPayload.Type;

export const MatterBotMessageChannel = Schema.Literals([
  "slack",
  "telegram",
  "discord",
  "imessage",
]);
export type MatterBotMessageChannel = typeof MatterBotMessageChannel.Type;

/** A chat message the user reviews, edits and sends. `where` is for display only. */
export const MatterBotMessageDraftPayload = Schema.Union([
  Schema.Struct({
    channel: Schema.Literal("slack"),
    conversation: label(80),
    threadTs: Schema.optionalKey(text(32)),
    where: label(200),
    text: label(40_000),
  }),
  Schema.Struct({
    channel: Schema.Literal("telegram"),
    conversation: label(80),
    where: label(200),
    text: label(40_000),
  }),
  Schema.Struct({
    channel: Schema.Literal("discord"),
    conversation: label(80),
    where: label(200),
    text: label(40_000),
  }),
  Schema.Struct({
    channel: Schema.Literal("imessage"),
    /** Exactly one of `handle` (a new conversation) and `replyTo` (an incoming message). */
    handle: Schema.optionalKey(label(254)),
    replyTo: Schema.optionalKey(Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/))),
    where: label(200),
    text: label(28_000),
  }),
]);
export type MatterBotMessageDraftPayload = typeof MatterBotMessageDraftPayload.Type;

export const MatterBotChoicePayload = Schema.Struct({
  question: label(2000),
  options: Schema.Array(
    Schema.Struct({ id: OptionId, label: label(200), detail: Schema.optionalKey(text(500)) }),
  ).check(Schema.isMinLength(2), Schema.isMaxLength(12)),
  multi: Schema.Boolean,
  allowOther: Schema.Boolean,
  recommendedId: Schema.optionalKey(OptionId),
});
export type MatterBotChoicePayload = typeof MatterBotChoicePayload.Type;

export const MatterBotFormFieldKind = Schema.Literals([
  "text",
  "textarea",
  "number",
  "date",
  "time",
  "datetime",
  "select",
  "checkbox",
  "email",
  "url",
  "phone",
]);
export type MatterBotFormFieldKind = typeof MatterBotFormFieldKind.Type;

// Secrets belong in `request_secret`, which never shows them to the model.
const SECRETISH =
  /pass(word|code|phrase)|secret|token|api[\s_-]?key|private[\s_-]?key|\bssn\b|social security|credit[\s_-]?card|card number|\bcvv\b|\bcvc\b|\bpin\b/i;
const notSecret = Schema.makeFilter((field: { readonly name: string; readonly label: string }) =>
  SECRETISH.test(`${field.name} ${field.label}`)
    ? "Forms never ask for secrets. Use request_secret for passwords, keys and card numbers."
    : true,
);

export const MatterBotFormField = Schema.Struct({
  name: Schema.String.check(Schema.isPattern(/^[A-Za-z][A-Za-z0-9_]{0,39}$/)),
  label: label(200),
  kind: MatterBotFormFieldKind,
  required: Schema.Boolean,
  /** `select` only. */
  options: Schema.optionalKey(Schema.Array(label(200)).check(Schema.isMaxLength(30))),
  default: Schema.optionalKey(Schema.Union([text(2000), Schema.Number, Schema.Boolean])),
  help: Schema.optionalKey(text(500)),
}).check(notSecret);
export type MatterBotFormField = typeof MatterBotFormField.Type;

export const MatterBotFormPayload = Schema.Struct({
  fields: Schema.Array(MatterBotFormField).check(Schema.isMinLength(1), Schema.isMaxLength(20)),
  submitLabel: Schema.optionalKey(label(40)),
});
export type MatterBotFormPayload = typeof MatterBotFormPayload.Type;

/** Labelled rows a confirm card shows above its buttons (a routine's schedule, a bot's grants). */
export const MatterBotCardPreviewRow = Schema.Struct({ label: label(80), value: text(4000) });
export type MatterBotCardPreviewRow = typeof MatterBotCardPreviewRow.Type;

export const MatterBotConfirmPayload = Schema.Struct({
  /** Markdown. */
  body: text(8000),
  confirmLabel: label(40),
  cancelLabel: label(40),
  tone: Schema.Literals(["default", "danger"]),
  preview: Schema.optionalKey(Schema.Array(MatterBotCardPreviewRow).check(Schema.isMaxLength(20))),
});
export type MatterBotConfirmPayload = typeof MatterBotConfirmPayload.Type;

/** `start` and `end` are ISO 8601 date-times; `timeZone` is an IANA name. */
export const MatterBotEventPayload = Schema.Struct({
  start: text(40),
  end: text(40),
  timeZone: label(64),
  location: Schema.optionalKey(text(500)),
  attendees: Schema.Array(EmailAddress).check(Schema.isMaxLength(50)),
  description: Schema.optionalKey(text(8000)),
});
export type MatterBotEventPayload = typeof MatterBotEventPayload.Type;

export const MatterBotTableColumn = Schema.Struct({
  key: Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_]{1,40}$/)),
  label: label(80),
  kind: Schema.Literals(["text", "number", "money", "date", "link"]),
});
export type MatterBotTableColumn = typeof MatterBotTableColumn.Type;

export const MatterBotTablePayload = Schema.Struct({
  caption: Schema.optionalKey(text(500)),
  columns: Schema.Array(MatterBotTableColumn).check(Schema.isMinLength(1), Schema.isMaxLength(20)),
  rows: Schema.Array(
    Schema.Record(Schema.String, Schema.NullOr(Schema.Union([text(2000), Schema.Number]))),
  ).check(Schema.isMaxLength(200)),
});
export type MatterBotTablePayload = typeof MatterBotTablePayload.Type;

export const MatterBotLinkPayload = Schema.Struct({
  url: HttpUrl,
  description: Schema.optionalKey(text(1000)),
  siteName: Schema.optionalKey(text(200)),
});
export type MatterBotLinkPayload = typeof MatterBotLinkPayload.Type;

/** A saved artifact of the bot (latest version unless one is named) or a file in its Documents. */
export const MatterBotFileRef = Schema.Union([
  Schema.Struct({ artifactId: label(80), version: Schema.optionalKey(PositiveInt) }),
  Schema.Struct({ documentPath: label(1000) }),
]);
export type MatterBotFileRef = typeof MatterBotFileRef.Type;

export const MatterBotFilePayload = Schema.Struct({
  ref: MatterBotFileRef,
  note: Schema.optionalKey(text(1000)),
});
export type MatterBotFilePayload = typeof MatterBotFilePayload.Type;

export const MatterBotChecklistItemState = Schema.Literals([
  "pending",
  "active",
  "done",
  "skipped",
  "failed",
]);
export type MatterBotChecklistItemState = typeof MatterBotChecklistItemState.Type;

export const MatterBotChecklistPayload = Schema.Struct({
  items: Schema.Array(
    Schema.Struct({
      id: OptionId,
      label: label(300),
      state: MatterBotChecklistItemState,
      detail: Schema.optionalKey(text(500)),
    }),
  ).check(Schema.isMinLength(1), Schema.isMaxLength(50)),
});
export type MatterBotChecklistPayload = typeof MatterBotChecklistPayload.Type;

/** Asks the user to connect an MCP server the bot needs; opens the bot's Connections. */
export const MatterBotConnectPayload = Schema.Struct({
  server: label(120),
  reason: label(1000),
});
export type MatterBotConnectPayload = typeof MatterBotConnectPayload.Type;

export const MatterBotCardActionName = Schema.Literals([
  /** Drafts: replace the content with the user's edit (a new revision). */
  "edit",
  /** Drafts: send this revision exactly. */
  "send",
  /** Email drafts: keep it as a draft in the mailbox instead. */
  "save_draft",
  /** Drafts: drop it. */
  "discard",
  /** Choice and form: the user's answer. */
  "submit",
  "confirm",
  "cancel",
  /** Event: added to the user's calendar (or downloaded as .ics). */
  "add",
  /** Event: the user proposes another time in words. */
  "suggest_time",
  /** Any open card: the user waves it away. */
  "dismiss",
  /** An expired draft: open it again. */
  "reopen",
]);
export type MatterBotCardActionName = typeof MatterBotCardActionName.Type;

/**
 * Where a send rule applies: the bot's AgentMail inbox, a Gmail account, or a chat channel. A rule
 * names one exact recipient on one of them (an address, a channel or chat id, a handle).
 */
export const MatterBotRuleChannel = Schema.Literals([
  "agentmail",
  "gmail",
  "slack",
  "telegram",
  "discord",
  "imessage",
]);
export type MatterBotRuleChannel = typeof MatterBotRuleChannel.Type;

/**
 * `send_to`: the bot's drafts to this recipient send without a click. `auto_reply`: the bot's
 * final answer to a message from this conversation is posted back there (Slack, Telegram,
 * Discord). Only the user's click on a card writes one; only an access manager revokes one.
 */
export const MatterBotRuleKind = Schema.Literals(["send_to", "auto_reply"]);
export type MatterBotRuleKind = typeof MatterBotRuleKind.Type;

export const MatterBotRuleRef = Schema.Struct({
  id: TrimmedNonEmptyString,
  kind: MatterBotRuleKind,
  label: text(320),
});
export type MatterBotRuleRef = typeof MatterBotRuleRef.Type;

export const MatterBotRule = Schema.Struct({
  ...MatterBotRuleRef.fields,
  botId: TrimmedNonEmptyString,
  channel: MatterBotRuleChannel,
  recipient: TrimmedNonEmptyString,
  /** Slack `auto_reply` scoped to one thread; null covers the whole conversation. */
  threadTs: Schema.NullOr(Schema.String),
  /** The card whose Send saved it. */
  sourceCardId: Schema.NullOr(Schema.String),
  createdAt: Schema.String,
});
export type MatterBotRule = typeof MatterBotRule.Type;

/** `GET /api/mattr/native-bots/:id/rules`: the bot's rules in force. */
export const MatterBotRulesResponse = Schema.Struct({ rules: Schema.Array(MatterBotRule) });
export type MatterBotRulesResponse = typeof MatterBotRulesResponse.Type;

const FormValue = Schema.Union([text(4000), Schema.Number, Schema.Boolean]);

/** What happened to a card. Present once the user acted (or a send failed). */
export const MatterBotCardResult = Schema.Struct({
  action: MatterBotCardActionName,
  revision: PositiveInt,
  at: Schema.String,
  /** Choice. */
  ids: Schema.optionalKey(Schema.Array(OptionId)),
  other: Schema.optionalKey(text(2000)),
  /** Form. */
  values: Schema.optionalKey(Schema.Record(Schema.String, FormValue)),
  /** Suggest time. */
  note: Schema.optionalKey(text(2000)),
  /** A send: the channel's id for what went out, when it gave one. */
  externalId: Schema.optionalKey(text(512)),
  /** Save draft: the mailbox draft's id. */
  draftId: Schema.optionalKey(text(512)),
  /** A failed send. `uncertain`: it may have gone out, so check before sending again. */
  error: Schema.optionalKey(Schema.Struct({ message: text(2000), uncertain: Schema.Boolean })),
  /** A send nobody clicked: the rules that allowed it. */
  allowedBy: Schema.optionalKey(Schema.Array(MatterBotRuleRef)),
  /** Rules the user's Send saved along with it. */
  savedRules: Schema.optionalKey(Schema.Array(MatterBotRuleRef)),
});
export type MatterBotCardResult = typeof MatterBotCardResult.Type;

const cardFields = {
  id: MatterBotCardId,
  botId: TrimmedNonEmptyString,
  /** The chat the card is in; the user's decisions are queued to it. */
  threadId: TrimmedNonEmptyString,
  runId: Schema.NullOr(Schema.String),
  /** Starts at 1; every edit, by the bot or the user, adds one. */
  revision: PositiveInt,
  state: MatterBotCardState,
  title: Schema.NullOr(text(200)),
  result: Schema.NullOr(MatterBotCardResult),
  origin: MatterBotCardOrigin,
  /** Who wrote the current revision. */
  editedBy: Schema.Literals(["bot", "user"]),
  createdAt: Schema.String,
  updatedAt: Schema.String,
  expiresAt: Schema.NullOr(Schema.String),
};

const card = <K extends MatterBotCardKind, P extends Schema.Top>(kind: K, payload: P) =>
  Schema.Struct({ ...cardFields, kind: Schema.Literal(kind), payload });

export const MatterBotCard = Schema.Union([
  card("email_draft", MatterBotEmailDraftPayload),
  card("message_draft", MatterBotMessageDraftPayload),
  card("choice", MatterBotChoicePayload),
  card("form", MatterBotFormPayload),
  card("confirm", MatterBotConfirmPayload),
  card("event", MatterBotEventPayload),
  card("table", MatterBotTablePayload),
  card("link", MatterBotLinkPayload),
  card("file", MatterBotFilePayload),
  card("checklist", MatterBotChecklistPayload),
  card("connect", MatterBotConnectPayload),
]);
export type MatterBotCard = typeof MatterBotCard.Type;
export type MatterBotCardOf<K extends MatterBotCardKind> = Extract<MatterBotCard, { kind: K }>;

/** The kind and content of a card, as a bot writes or revises it. */
export const MatterBotCardContent = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("email_draft"), payload: MatterBotEmailDraftPayload }),
  Schema.Struct({ kind: Schema.Literal("message_draft"), payload: MatterBotMessageDraftPayload }),
  Schema.Struct({ kind: Schema.Literal("choice"), payload: MatterBotChoicePayload }),
  Schema.Struct({ kind: Schema.Literal("form"), payload: MatterBotFormPayload }),
  Schema.Struct({ kind: Schema.Literal("confirm"), payload: MatterBotConfirmPayload }),
  Schema.Struct({ kind: Schema.Literal("event"), payload: MatterBotEventPayload }),
  Schema.Struct({ kind: Schema.Literal("table"), payload: MatterBotTablePayload }),
  Schema.Struct({ kind: Schema.Literal("link"), payload: MatterBotLinkPayload }),
  Schema.Struct({ kind: Schema.Literal("file"), payload: MatterBotFilePayload }),
  Schema.Struct({ kind: Schema.Literal("checklist"), payload: MatterBotChecklistPayload }),
  Schema.Struct({ kind: Schema.Literal("connect"), payload: MatterBotConnectPayload }),
]);
export type MatterBotCardContent = typeof MatterBotCardContent.Type;

/** What a card tool's output names. The card's live state is read from the host. */
export const MatterBotCardRef = Schema.Struct({
  cardId: MatterBotCardId,
  kind: MatterBotCardKind,
  revision: PositiveInt,
});
export type MatterBotCardRef = typeof MatterBotCardRef.Type;

const isCardRef = Schema.is(MatterBotCardRef);
/** The card a tool output places, if any; tolerant of anything else. */
export const readMatterBotCardRef = (value: unknown): MatterBotCardRef | undefined =>
  isCardRef(value)
    ? { cardId: value.cardId, kind: value.kind, revision: value.revision }
    : undefined;

/**
 * The user's edit of a draft. Email drafts take every field (`attachments` lists the files to
 * keep, each uploaded to or already on this card); message drafts take `text`.
 */
export const MatterBotCardDraftEdit = Schema.Struct({
  to: Schema.optionalKey(Schema.Array(EmailAddress).check(Schema.isMaxLength(50))),
  cc: Schema.optionalKey(Schema.Array(EmailAddress).check(Schema.isMaxLength(50))),
  bcc: Schema.optionalKey(Schema.Array(EmailAddress).check(Schema.isMaxLength(50))),
  subject: Schema.optionalKey(text(998)),
  attachments: Schema.optionalKey(EmailAttachments),
  text: NonBlankString.check(Schema.isMaxLength(100_000)),
});
export type MatterBotCardDraftEdit = typeof MatterBotCardDraftEdit.Type;

/**
 * `POST …/cards/:cardId/actions`. A stale `expectedRevision` answers 409 `{ error, card }`; a
 * repeated `actionId` changes nothing. Sending a draft approves that exact revision.
 */
export const MatterBotCardActionRequest = Schema.Struct({
  action: MatterBotCardActionName,
  /** The revision on screen. A newer one on the host answers 409 with the current card. */
  expectedRevision: PositiveInt,
  /** A fresh id per click; a retried request with the same id changes nothing. */
  actionId: Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_-]{8,80}$/)),
  /** `edit`. */
  draft: Schema.optionalKey(MatterBotCardDraftEdit),
  /** `submit` on a choice. */
  ids: Schema.optionalKey(Schema.Array(OptionId).check(Schema.isMaxLength(12))),
  other: Schema.optionalKey(text(2000)),
  /** `submit` on a form. */
  values: Schema.optionalKey(Schema.Record(Schema.String, FormValue)),
  /** `suggest_time`. */
  note: Schema.optionalKey(text(2000)),
  /**
   * `send`: once it has gone out, let the bot send to these recipients without asking. Needs
   * access-management rights; see `matterBotCardRuleOffers`.
   */
  alwaysAllow: Schema.optionalKey(Schema.Boolean),
  /** `send` on a Slack, Telegram or Discord draft: post the bot's replies here without asking. */
  autoReply: Schema.optionalKey(Schema.Boolean),
});
export type MatterBotCardActionRequest = typeof MatterBotCardActionRequest.Type;

/**
 * `POST …/cards/:cardId/attachments`: a file the user adds to an open email draft. It joins the
 * draft only with the next `edit` that lists it; `GET …/attachments/:id` returns a file's bytes.
 */
export const MatterBotCardAttachmentUpload = Schema.Struct({
  name: label(255),
  contentType: text(255),
  contentBase64: Schema.String.check(
    Schema.isMaxLength(Math.ceil(MATTER_BOT_EMAIL_ATTACHMENT_MAX_TOTAL_BYTES / 3) * 4),
  ),
});
export type MatterBotCardAttachmentUpload = typeof MatterBotCardAttachmentUpload.Type;

export const MatterBotCardAttachmentResponse = Schema.Struct({
  attachment: MatterBotEmailDraftAttachment,
});
export type MatterBotCardAttachmentResponse = typeof MatterBotCardAttachmentResponse.Type;

export const MatterBotCardResponse = Schema.Struct({ card: MatterBotCard });
export type MatterBotCardResponse = typeof MatterBotCardResponse.Type;

export const MatterBotCardsResponse = Schema.Struct({ cards: Schema.Array(MatterBotCard) });
export type MatterBotCardsResponse = typeof MatterBotCardsResponse.Type;

/** On the card stream. Clients keep the copy with the higher revision. */
export const MatterBotCardEvent = Schema.Struct({
  type: Schema.Literal("card.updated"),
  card: MatterBotCard,
});
export type MatterBotCardEvent = typeof MatterBotCardEvent.Type;

/** The actions a card offers in its current state. A host refuses any other. */
export const matterBotCardActions = (
  card: Pick<MatterBotCard, "kind" | "state" | "origin" | "result">,
): readonly MatterBotCardActionName[] => {
  if (card.state === "expired")
    return card.kind === "email_draft" || card.kind === "message_draft" ? ["reopen"] : [];
  if (card.state === "failed")
    return card.result?.error?.uncertain === true
      ? ["edit", "discard"]
      : ["send", "edit", "discard"];
  if (card.state !== "open") return [];
  switch (card.kind) {
    case "email_draft":
      return ["send", "edit", "save_draft", "discard"];
    case "message_draft":
      return ["send", "edit", "discard"];
    case "choice":
    case "form":
      return ["submit", "dismiss"];
    case "confirm":
      return ["confirm", "cancel"];
    case "event":
      return ["add", "suggest_time", "dismiss"];
    default:
      return ["dismiss"];
  }
};

/**
 * The rules a draft's Send can save. A group iMessage never takes one: its recipients can change
 * under the same chat.
 */
export const matterBotCardRuleOffers = (
  card: MatterBotCard,
): { readonly alwaysAllow: boolean; readonly autoReply: boolean } => {
  if (!matterBotCardActions(card).includes("send")) return { alwaysAllow: false, autoReply: false };
  if (card.kind === "email_draft") return { alwaysAllow: true, autoReply: false };
  if (card.kind !== "message_draft") return { alwaysAllow: false, autoReply: false };
  const channel = card.payload.channel;
  return {
    alwaysAllow: channel !== "imessage" || card.payload.handle !== undefined,
    autoReply: channel === "slack" || channel === "telegram" || channel === "discord",
  };
};

const RECEIPT_PREFIX = "matter-card:";

/**
 * The id of the queued message that tells the bot what the user did. Clients draw that message
 * as a receipt under its card, not as a user bubble.
 */
export const matterBotCardReceiptId = (
  cardId: string,
  revision: number,
  action: MatterBotCardActionName,
) => `${RECEIPT_PREFIX}${cardId}:${revision}:${action}`;

const isActionName = Schema.is(MatterBotCardActionName);
/** The card a receipt message answers, from its message id; null for any other message. */
export const parseMatterBotCardReceiptId = (
  messageId: string,
): {
  readonly cardId: MatterBotCardId;
  readonly revision: number;
  readonly action: MatterBotCardActionName;
} | null => {
  if (!messageId.startsWith(RECEIPT_PREFIX)) return null;
  const [cardId, revision, action] = messageId.slice(RECEIPT_PREFIX.length).split(":");
  const n = Number(revision);
  if (!cardId || !/^mbc_[a-z0-9]{12,40}$/.test(cardId) || !Number.isSafeInteger(n) || n < 1)
    return null;
  return isActionName(action) ? { cardId, revision: n, action } : null;
};
