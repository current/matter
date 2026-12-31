import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  MATTER_BOT_EMAIL_ATTACHMENT_MAX_TOTAL_BYTES,
  MatterBotEmailDraftPayload,
  matterBotEmailDraftSupports,
  MatterBotMessageDraftPayload,
  type MatterBotCard,
  type MatterBotCardActionName,
  type MatterBotCardActionRequest,
  type MatterBotCardOf,
  type MatterBotCardResult,
  type MatterBotRuleChannel,
} from "@t3tools/contracts/matterBotCards";
import type { MatterBot } from "@t3tools/contracts/matterNativeBots";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Email from "../email/MatterBotEmailService.ts";
import * as Gmail from "../gmail/MatterBotGmailService.ts";
import * as IMessage from "../imessage/MatterBotIMessageService.ts";
import * as Slack from "../slack/MatterBotSlackService.ts";
import * as Telegram from "../telegram/MatterBotTelegramService.ts";
import * as Discord from "../discord/MatterBotDiscordService.ts";
import type { CardFiles } from "./cardFiles.ts";

/** The channel services a card can send through; one the host lacks fails the send cleanly. */
export interface CardChannels {
  readonly email: Email.MatterBotEmailService["Service"] | undefined;
  readonly gmail: Gmail.MatterBotGmailService["Service"] | undefined;
  readonly slack: Slack.MatterBotSlackService["Service"] | undefined;
  readonly telegram: Telegram.MatterBotTelegramService["Service"] | undefined;
  readonly discord: Discord.MatterBotDiscordService["Service"] | undefined;
  readonly imessage: IMessage.MatterBotIMessage["Service"] | undefined;
  /** Where email draft files live; a host without it sends no attachments. */
  readonly files: CardFiles | undefined;
}

const decodeEmailDraft = Schema.decodeEffect(MatterBotEmailDraftPayload);
const decodeMessageDraft = Schema.decodeEffect(MatterBotMessageDraftPayload);

export type DraftCard = MatterBotCardOf<"email_draft"> | MatterBotCardOf<"message_draft">;
export const isDraftCard = (card: MatterBotCard): card is DraftCard =>
  card.kind === "email_draft" || card.kind === "message_draft";

/** Why an action was refused, in words for the user. */
export class CardActionRefused extends Schema.TaggedError<CardActionRefused>()(
  "CardActionRefused",
  { message: Schema.String },
) {}
const refuse = (message: string) => Effect.fail(new CardActionRefused({ message }));

/** A send that didn't go through. `uncertain`: it may have gone out anyway. */
export class CardSendFailed extends Schema.TaggedError<CardSendFailed>()("CardSendFailed", {
  message: Schema.String,
  uncertain: Schema.Boolean,
  cause: Schema.optional(Schema.Defect()),
}) {}

// These reasons mean the request may have reached the provider; everything else failed first.
const UNCERTAIN = new Set(["upstream", "storage", "delivery_unknown", "unavailable"]);
const sendFailure = (label: string, error: unknown, before = false) => {
  const reason =
    typeof error === "object" && error !== null && "reason" in error
      ? String((error as { reason: unknown }).reason)
      : "";
  const detail =
    typeof error === "object" && error !== null && "detail" in error
      ? (error as { detail?: unknown }).detail
      : typeof error === "object" && error !== null && "message" in error
        ? (error as { message?: unknown }).message
        : undefined;
  const uncertain = !before && (reason === "" || UNCERTAIN.has(reason));
  return new CardSendFailed({
    message:
      `${label}: ${typeof detail === "string" && detail ? detail : reason || "failed"}`.slice(
        0,
        1000,
      ),
    uncertain,
  });
};
const missing = (label: string) =>
  new CardSendFailed({ message: `${label} isn't available on this host.`, uncertain: false });

/** A user's edit of a draft, checked against the draft's own bounds. The target never changes. */
export const editDraft = (
  card: DraftCard,
  edit: NonNullable<MatterBotCardActionRequest["draft"]>,
): Effect.Effect<DraftCard["payload"], CardActionRefused> => {
  if (card.kind === "email_draft") {
    const bcc = edit.bcc ?? card.payload.bcc ?? [];
    const attachments = edit.attachments ?? card.payload.attachments ?? [];
    const { bcc: _bcc, attachments: _attachments, ...rest } = card.payload;
    const next = {
      ...rest,
      to: edit.to ?? card.payload.to,
      cc: edit.cc ?? card.payload.cc,
      ...(bcc.length ? { bcc } : {}),
      subject: edit.subject ?? card.payload.subject,
      text: edit.text,
      ...(attachments.length ? { attachments } : {}),
    };
    const supports = matterBotEmailDraftSupports(next.from);
    if (
      next.to.length > supports.maxTo ||
      (!supports.cc && next.cc.length > 0) ||
      (!supports.bcc && bcc.length > 0) ||
      (!supports.attachments && attachments.length > 0)
    )
      return refuse("Gmail sends to one recipient, with no Cc, Bcc or attachments.");
    if (new Set(attachments.map((file) => file.id)).size !== attachments.length)
      return refuse("That file is already attached.");
    if (
      attachments.reduce((sum, file) => sum + file.size, 0) >
      MATTER_BOT_EMAIL_ATTACHMENT_MAX_TOTAL_BYTES
    )
      return refuse("Attachments can be 4 MB in all.");
    return decodeEmailDraft(next).pipe(
      Effect.mapError(
        // oxlint-disable-next-line t3code/require-error-cause -- wire error with no cause field; the message is what the card shows
        () => new CardActionRefused({ message: "Check the recipients and subject." }),
      ),
    );
  }
  if (edit.to !== undefined || edit.cc !== undefined || edit.subject !== undefined)
    return refuse("Only the text of a message can change.");
  return decodeMessageDraft({
    ...card.payload,
    text: edit.text.trim(),
  }).pipe(
    Effect.mapError(
      // oxlint-disable-next-line t3code/require-error-cause -- wire error with no cause field; the message is what the card shows
      () => new CardActionRefused({ message: "The message is too long." }),
    ),
  );
};

export type AnswerCard =
  | MatterBotCardOf<"choice">
  | MatterBotCardOf<"form">
  | MatterBotCardOf<"time_slots">
  | MatterBotCardOf<"product">
  | MatterBotCardOf<"places">
  | MatterBotCardOf<"comparison">;
export const isAnswerCard = (card: MatterBotCard): card is AnswerCard =>
  card.kind === "choice" ||
  card.kind === "form" ||
  card.kind === "time_slots" ||
  card.kind === "product" ||
  card.kind === "places" ||
  card.kind === "comparison";

const pickOptions = (
  card: MatterBotCardOf<"product"> | MatterBotCardOf<"places"> | MatterBotCardOf<"comparison">,
): ReadonlyArray<{ readonly id: string; readonly name: string }> =>
  card.kind === "comparison" ? card.payload.options : card.payload.items;

/** A product, places or comparison card that asks the user to pick one. */
export const isPickCard = (card: MatterBotCard) =>
  (card.kind === "product" || card.kind === "places" || card.kind === "comparison") &&
  card.payload.pickable === true;

/** The user's answer to a choice, form or time slots, or their pick, checked against the card. */
export const answerOf = (
  card: AnswerCard,
  request: MatterBotCardActionRequest,
): Effect.Effect<Pick<MatterBotCardResult, "ids" | "other" | "values">, CardActionRefused> => {
  if (card.kind === "time_slots") {
    // One slot, or none of them (with or without a note).
    const ids = [...new Set(request.ids ?? [])];
    const note = request.other?.trim() ?? "";
    if (ids.length > 1) return refuse("Pick one time.");
    if (ids.length === 1 && note) return refuse("Pick a time or say none of them work.");
    if (ids.some((id) => !card.payload.slots.some((slot) => slot.id === id)))
      return refuse("That time isn't on this card.");
    return Effect.succeed({ ids, ...(note ? { other: note } : {}) });
  }
  if (card.kind === "product" || card.kind === "places" || card.kind === "comparison") {
    const options = pickOptions(card);
    const [id, ...more] = request.ids ?? [];
    if (card.payload.pickable !== true) return refuse("This card isn't asking for a pick.");
    if (!id || more.length > 0 || request.other) return refuse("Pick one.");
    if (!options.some((option) => option.id === id))
      return refuse("That option isn't on this card.");
    return Effect.succeed({ ids: [id] });
  }
  if (card.kind === "choice") {
    const ids = [...new Set(request.ids ?? [])];
    const other = request.other?.trim() ?? "";
    const known = new Set(card.payload.options.map((option) => option.id));
    if (ids.some((id) => !known.has(id))) return refuse("That option isn't on this card.");
    if (other && !card.payload.allowOther) return refuse("This card takes only its options.");
    if (!card.payload.multi && ids.length + (other ? 1 : 0) > 1) return refuse("Pick one.");
    if (ids.length === 0 && !other) return refuse("Pick an option.");
    return Effect.succeed({ ids, ...(other ? { other } : {}) });
  }
  const values: Record<string, string | number | boolean> = {};
  const given = request.values ?? {};
  for (const name of Object.keys(given))
    if (!card.payload.fields.some((field) => field.name === name))
      return refuse(`This form has no field ${name}.`);
  for (const field of card.payload.fields) {
    const value = given[field.name];
    const empty = value === undefined || (typeof value === "string" && value.trim() === "");
    if (empty) {
      if (field.required && field.kind !== "checkbox") return refuse(`${field.label} is required.`);
      if (field.kind === "checkbox") values[field.name] = false;
      continue;
    }
    if (field.kind === "checkbox") {
      if (typeof value !== "boolean") return refuse(`${field.label} is yes or no.`);
    } else if (field.kind === "number") {
      if (typeof value !== "number" || !Number.isFinite(value))
        return refuse(`${field.label} is a number.`);
    } else if (typeof value !== "string") {
      return refuse(`${field.label} is text.`);
    } else if (field.kind === "select" && !(field.options ?? []).includes(value)) {
      return refuse(`Choose one of the options for ${field.label}.`);
    }
    values[field.name] = typeof value === "string" ? value.trim() : value;
  }
  return Effect.succeed({ values });
};

/** Who a send resolved to, just before it leaves: the recipients a rule must name. */
export interface SendRecipients {
  readonly channel: MatterBotRuleChannel;
  readonly recipients: ReadonlyArray<string>;
}
/** Runs right before anything leaves; failing it stops the send with nothing sent. */
export type SendGate = (to: SendRecipients) => Effect.Effect<unknown, CardSendFailed>;

/** The AgentMail fields for this exact revision, its files read back from the host. */
const agentMailFields = Effect.fnUntraced(function* (
  card: MatterBotCardOf<"email_draft">,
  bot: MatterBot,
  channels: CardChannels,
) {
  const p = card.payload;
  const files = p.attachments ?? [];
  const attachments: { filename: string; content_type: string; content: string }[] = [];
  for (const file of files) {
    const bytes = channels.files
      ? yield* channels.files.read(bot.id, file.id).pipe(Effect.orElseSucceed(() => null))
      : null;
    if (!bytes || bytes.byteLength !== file.size)
      return yield* new CardSendFailed({
        message: `The attachment ${file.name} is missing on this host. Nothing was sent.`,
        uncertain: false,
      });
    attachments.push({
      filename: file.name,
      content_type: file.contentType || "application/octet-stream",
      content: Buffer.from(bytes).toString("base64"),
    });
  }
  return {
    to: p.to,
    cc: p.cc,
    ...(p.bcc?.length ? { bcc: p.bcc } : {}),
    subject: p.subject,
    text: p.text,
    ...(p.inReplyTo ? { in_reply_to: p.inReplyTo } : {}),
    ...(attachments.length ? { attachments } : {}),
  };
});

const checkActive = (bot: MatterBot) =>
  !bot.enabled || bot.archivedAt
    ? Effect.fail(new CardSendFailed({ message: "This bot is paused.", uncertain: false }))
    : Effect.void;

/** The bot's email service, once the draft's inbox is still its own and it may still use it. */
const draftInbox = Effect.fnUntraced(function* (
  address: string,
  bot: MatterBot,
  channels: CardChannels,
) {
  if (!bot.grants.email)
    return yield* new CardSendFailed({
      message: "This bot no longer has the email grant.",
      uncertain: false,
    });
  const email = channels.email;
  if (!email) return yield* missing("Bot Email");
  const status = yield* email
    .status(bot.id)
    .pipe(Effect.mapError((e) => sendFailure("Bot Email", e, true)));
  if (status.inbox?.address !== address)
    return yield* new CardSendFailed({
      message: "The bot's inbox changed since this draft was written.",
      uncertain: false,
    });
  return email;
});

/**
 * Sends this exact revision through the draft's channel, checking the bot may still use it.
 * `gate` sees the recipients as resolved for this send (a Slack channel's id, an iMessage reply's
 * participants), so a rule is checked against where the message really goes. Nothing here
 * retries a send whose outcome is unknown.
 */
export const sendDraftCard = Effect.fn("MatterBotCards.send")(function* (
  card: DraftCard,
  bot: MatterBot,
  channels: CardChannels,
  gate: SendGate = () => Effect.void,
) {
  yield* checkActive(bot);
  if (card.kind === "email_draft") {
    const p = card.payload;
    if (p.from.kind === "agentmail") {
      const email = yield* draftInbox(p.from.address, bot, channels);
      const to = {
        channel: "agentmail",
        recipients: [...p.to, ...p.cc, ...(p.bcc ?? [])],
      } as const;
      yield* gate(to);
      const draft = yield* email
        .createPreparedDraft(bot.id, yield* agentMailFields(card, bot, channels))
        .pipe(Effect.mapError((e) => sendFailure("Bot Email", e, true)));
      const sent = yield* email
        .sendDraft(bot.id, draft.draftId)
        .pipe(Effect.mapError((e) => sendFailure("Bot Email", e)));
      return { externalId: sent.message_id, to };
    }
    const gmail = channels.gmail;
    if (!gmail) return yield* missing("Gmail");
    const [to] = p.to;
    if (!to || p.to.length !== 1 || p.cc.length || p.bcc?.length || p.attachments?.length)
      return yield* new CardSendFailed({
        message: "Gmail sends to one recipient, with no Cc, Bcc or attachments.",
        uncertain: false,
      });
    const sentTo = { channel: "gmail", recipients: [to] } as const;
    yield* gate(sentTo);
    yield* gmail
      .send(bot.id, {
        email: p.from.email,
        to,
        subject: p.subject,
        text: p.text,
        ...(p.replyToThreadId ? { replyToThreadId: p.replyToThreadId } : {}),
      })
      .pipe(Effect.mapError((e) => sendFailure("Gmail", e)));
    return { to: sentTo };
  }
  const p = card.payload;
  switch (p.channel) {
    case "slack": {
      const slack = channels.slack;
      if (!slack) return yield* missing("Bot Slack");
      if (!bot.grants.slack)
        return yield* new CardSendFailed({
          message: "This bot no longer has the Slack grant.",
          uncertain: false,
        });
      const channel = yield* slack
        .channelIdOf(p.conversation)
        .pipe(Effect.mapError((e) => sendFailure("Slack", e, true)));
      const to = { channel: "slack", recipients: [channel] } as const;
      yield* gate(to);
      const sent = yield* slack
        .postAs(bot.id, channel, p.text, p.threadTs)
        .pipe(Effect.mapError((e) => sendFailure("Slack", e)));
      return { externalId: sent.ts, to };
    }
    case "telegram":
    case "discord": {
      const grant = p.channel === "telegram" ? bot.grants.telegram : bot.grants.discord;
      if (grant !== true)
        return yield* new CardSendFailed({
          message: `This bot no longer has the ${p.channel === "telegram" ? "Telegram" : "Discord"} grant.`,
          uncertain: false,
        });
      const service = p.channel === "telegram" ? channels.telegram : channels.discord;
      const label = p.channel === "telegram" ? "Telegram" : "Discord";
      if (!service) return yield* missing(label);
      const to = { channel: p.channel, recipients: [p.conversation] } as const;
      yield* gate(to);
      const sent = yield* service
        .postAs(bot.id, p.conversation, p.text)
        .pipe(Effect.mapError((e) => sendFailure(label, e)));
      return { externalId: sent.id, to };
    }
    case "imessage": {
      const im = channels.imessage;
      if (!im) return yield* missing("iMessage");
      const input = {
        ...(p.handle ? { handle: p.handle } : {}),
        ...(p.replyTo ? { replyTo: p.replyTo } : {}),
        text: p.text,
      };
      const threadId = card.threadId as ThreadId;
      const target = yield* im
        .destination(bot.id, threadId, input)
        .pipe(Effect.mapError((e) => sendFailure("iMessage", e, true)));
      if (iMessageWhere(target) !== p.where)
        return yield* new CardSendFailed({
          message: "The recipients changed since this draft was made. Nothing was sent.",
          uncertain: false,
        });
      const to = { channel: "imessage", recipients: target.participants } as const;
      yield* gate(to);
      const approved = IMessage.digest(target, p.text);
      // The bridge drops a second send under the same key.
      const key = IMessage.digest(bot.id, threadId, `card:${card.id}:${card.revision}`, approved);
      yield* im
        .send(bot.id, threadId, input, approved, key)
        .pipe(Effect.mapError((e) => sendFailure("iMessage", e)));
      return { to };
    }
  }
});

/** Who an iMessage draft goes to, as its card shows it; Send refuses if this has changed. */
export const iMessageWhere = (target: { participants: readonly string[]; chat: unknown }) => {
  const where = `${target.participants.join(", ")}${target.chat ? " (original chat)" : ""}`;
  return where.length > 200 ? `${where.slice(0, 199)}…` : where;
};

/** Keeps an email draft in the mailbox instead of sending it. */
export const saveEmailDraft = Effect.fn("MatterBotCards.saveDraft")(function* (
  card: MatterBotCardOf<"email_draft">,
  bot: MatterBot,
  channels: CardChannels,
) {
  yield* checkActive(bot);
  const p = card.payload;
  if (p.from.kind === "agentmail") {
    const email = yield* draftInbox(p.from.address, bot, channels);
    const draft = yield* email
      .createPreparedDraft(bot.id, yield* agentMailFields(card, bot, channels))
      .pipe(Effect.mapError((e) => sendFailure("Bot Email", e, true)));
    return { draftId: draft.draftId };
  }
  const gmail = channels.gmail;
  if (!gmail) return yield* missing("Gmail");
  const [to] = p.to;
  if (!to) return yield* new CardSendFailed({ message: "Add a recipient.", uncertain: false });
  if (p.to.length !== 1 || p.cc.length || p.bcc?.length || p.attachments?.length)
    return yield* new CardSendFailed({
      message: "Gmail sends to one recipient, with no Cc, Bcc or attachments.",
      uncertain: false,
    });
  yield* gmail
    .draft(bot.id, {
      email: p.from.email,
      to,
      subject: p.subject,
      text: p.text,
      ...(p.replyToThreadId ? { replyToThreadId: p.replyToThreadId } : {}),
    })
    .pipe(Effect.mapError((e) => sendFailure("Gmail", e, true)));
  return {};
});

const quote = (value: string, max = 200) => {
  const line = value.replace(/\s+/g, " ").trim();
  return `"${line.length > max ? `${line.slice(0, max - 1)}…` : line}"`;
};

const sentWhere = (card: DraftCard) => {
  if (card.kind !== "email_draft") return `in ${card.payload.where}`;
  const p = card.payload;
  const files = p.attachments ?? [];
  return [
    `from ${p.from.kind === "agentmail" ? p.from.address : p.from.email} to ${p.to.join(", ")}`,
    ...(p.cc.length ? [`Cc ${p.cc.join(", ")}`] : []),
    ...(p.bcc?.length ? [`Bcc ${p.bcc.join(", ")}`] : []),
    `Subject ${quote(p.subject)}`,
    ...(files.length
      ? [`with ${files.map((file) => quote(file.name, 80)).join(", ")} attached`]
      : []),
  ].join(" · ");
};

/**
 * The journal feeds memory upkeep, and the source a forgotten file line came from may still say
 * it: upkeep reads the words here so it doesn't learn them again. A forgotten chat message stays
 * out of recall, so its words are never repeated.
 */
const forgotten = (card: MatterBotCard, result: MatterBotCardResult | null) => {
  if (card.kind !== "learned" && card.kind !== "memory") return "The user forgot lines.";
  const ids = new Set(result?.ids ?? []);
  const lines = card.payload.items
    .filter((i) => ids.has(i.id) && !i.path.startsWith("message/"))
    .map((i) => `${i.path}: ${quote(i.line.trim(), 300)}`);
  return lines.length
    ? `The user had the bot forget ${lines.join("; ")}. Don't record it again.`
    : "The user had the bot forget a chat message.";
};

const linesIn = (card: MatterBotCard, result: MatterBotCardResult | null) => {
  if (card.kind !== "learned" && card.kind !== "memory") return "lines";
  const ids = new Set(result?.ids ?? []);
  const files = [
    ...new Set(card.payload.items.filter((i) => ids.has(i.id)).map((i) => i.path)),
  ].map((path) => (path.startsWith("message/") ? "a chat message" : path));
  return `${ids.size === 1 ? "1 line" : `${ids.size} lines`} in ${files.join(", ") || "memory"}`;
};

/**
 * What the bot is told, as the first line of a queued message. It starts with the card so the
 * bot can tell it apart from the user's own words, and says what the user did in plain terms.
 */
export const receiptText = (
  card: MatterBotCard,
  action: MatterBotCardActionName,
  result: MatterBotCardResult | null,
  summary?: string,
) => {
  const head = `[card ${card.kind} ${card.id}${card.title ? ` ${quote(card.title, 80)}` : ""}]`;
  const edited =
    card.editedBy === "user"
      ? " The user edited it first; matter_bot_card_read has the final text."
      : "";
  const body = (() => {
    switch (action) {
      case "send":
        if (result?.error)
          return `Sending failed: ${result.error.message}.${result.error.uncertain ? " It may have gone out; don't send it again." : ""}`;
        return isDraftCard(card) ? `The user sent it ${sentWhere(card)}.${edited}` : "Sent.";
      case "save_draft":
        if (result?.error) return result.error.message;
        return `The user saved it as a draft in the mailbox instead of sending.${edited}`;
      case "discard":
        return "The user discarded the draft. Nothing was sent.";
      case "submit":
        if (card.kind === "time_slots") {
          const slot = card.payload.slots.find((s) => s.id === result?.ids?.[0]);
          if (!slot)
            return `The user said none of these times work${result?.other ? `: ${quote(result.other, 600)}` : "."}`;
          return `The user picked ${slot.id}: ${slot.start}${slot.end ? ` to ${slot.end}` : ""} (event time zone ${card.payload.timeZone}).`;
        }
        if (card.kind === "product" || card.kind === "places" || card.kind === "comparison") {
          const id = result?.ids?.[0] ?? "";
          const options = pickOptions(card);
          return `The user picked ${id} (${quote(options.find((o) => o.id === id)?.name ?? id, 200)}).`;
        }
        if (card.kind === "choice") {
          const labels = (result?.ids ?? []).map(
            (id) => `${id} (${card.payload.options.find((o) => o.id === id)?.label ?? id})`,
          );
          if (result?.other) labels.push(`their own answer ${quote(result.other, 600)}`);
          return `The user chose: ${labels.join(", ")}.`;
        }
        return `The user submitted: ${Object.entries(result?.values ?? {})
          .map(
            ([name, value]) =>
              `${name}=${typeof value === "string" ? quote(value, 400) : String(value)}`,
          )
          .join("; ")}.`;
      case "confirm":
        if (card.kind === "connect") return `The user connected it.${summary ? ` ${summary}` : ""}`;
        if (result?.error)
          return `The user confirmed, but the action failed. ${result.error.message}${result.error.uncertain ? " Check the outcome before retrying." : ""}`;
        return `The user confirmed.${summary ? ` ${summary}` : ""}`;
      case "cancel":
        return "The user cancelled.";
      case "add":
        if (result?.error)
          return `Adding the event failed: ${result.error.message}${result.error.uncertain ? " It may have been added; don't add it again." : ""}`;
        return card.kind === "event" && card.payload.calendar
          ? `The user added the event to ${card.payload.calendar.label}${card.payload.attendees.length ? ", which invites the guests" : ""}.`
          : "The user downloaded the event to add to their calendar.";
      case "suggest_time":
        return `The user suggested another time: ${quote(result?.note ?? "", 600)}.`;
      case "dismiss":
        return isPickCard(card) ? "The user picked none of these." : "The user dismissed the card.";
      case "keep":
        return `The user kept ${linesIn(card, result)} the bot had learned.`;
      case "forget":
        return forgotten(card, result);
      case "undo":
        return `The user took back their choice for ${linesIn(card, result)}; a forgotten line is back and may be recorded again.`;
      default:
        return `The user chose ${action}.`;
    }
  })();
  return `${head} ${body}`;
};
