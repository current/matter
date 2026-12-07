// @effect-diagnostics nodeBuiltinImport:off -- Hashes the exact message the user approves.
import * as NodeCrypto from "node:crypto";
import type * as Addons from "../../../bots/AddonConfigService.ts";
import { OrchestratorMcpFailure, type MatterBot } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import type * as Api from "../../../matter/bots/email/AgentMailApi.ts";
import * as Email from "../../../matter/bots/email/MatterBotEmailService.ts";
import * as Service from "../../../matter/bots/MatterBotService.ts";
import * as Access from "../../McpToolAccess.ts";
import * as Invocation from "../../McpInvocationContext.ts";
import * as Input from "../../McpClientInput.ts";
import { MatterBotEmailToolkit } from "./tools.ts";

const deny = (message: string) =>
  new OrchestratorMcpFailure({ code: "capability_denied", message });
const failure = (error: Email.MatterBotEmailError) =>
  new OrchestratorMcpFailure({
    code:
      error.reason === "disabled" || error.reason === "unconfigured"
        ? "provider_unavailable"
        : error.reason === "unauthorized"
          ? "capability_denied"
          : "invalid_request",
    message: `Bot Email: ${error.detail ?? error.reason}${
      error.reason === "no_inbox" ? " Ask the user to create one on the bot's Email tab." : ""
    }`,
  });

/** The calling thread's bot, with the email grant. */
const own = Effect.gen(function* () {
  const service = yield* Service.MatterBotService;
  const scope = yield* Invocation.McpInvocationContext;
  const { thread } = yield* Invocation.requireThreadScope(scope, "Bot Email");
  const bot = yield* service
    .botForThread(thread.threadId)
    .pipe(Effect.mapError(() => deny("Bot Email: this bot is unavailable.")));
  if (!bot) return yield* deny("Bot Email works only in a Matter Bot's own chats.");
  if (!bot.enabled) return yield* deny("This bot is disabled.");
  if (bot.grants.email !== true) return yield* deny("This bot needs the email grant.");
  return { bot, thread };
});

const approvalText = (bot: Pick<MatterBot, "handle">, address: string, f: Api.DraftFields) =>
  [
    `Allow @${bot.handle} to send this email from ${address}?`,
    "",
    `To: ${(f.to ?? []).join(", ")}`,
    ...(f.cc?.length ? [`Cc: ${f.cc.join(", ")}`] : []),
    `Subject: ${f.subject ?? ""}`,
    "",
    f.text ?? "",
  ].join("\n");
const digest = (f: Api.DraftFields) =>
  NodeCrypto.createHash("sha256")
    .update(JSON.stringify([f.to, f.cc ?? [], f.subject, f.text, f.in_reply_to ?? null]))
    .digest("hex");

/**
 * Sends only on the user's approval of the exact message. A decline, or a provider that can't
 * ask, leaves a draft the user can edit and send from the bot's Email tab. Nothing is created
 * while the request waits, so a sessionless client's call-back doesn't make a second draft.
 */
export const sendFlow = Effect.fn("MatterBotEmail.sendFlow")(function* (deps: {
  readonly bot: Pick<MatterBot, "id" | "handle">;
  readonly threadId: string;
  readonly address: string;
  readonly fields: Api.DraftFields;
  /** Present when sending a saved draft: it is sent as it stands, after a check it didn't change. */
  readonly draftId?: string;
  readonly currentDraft?: Effect.Effect<Api.DraftFields, Email.MatterBotEmailError>;
  readonly canAsk: boolean;
  readonly ask: (message: string, state: string) => Effect.Effect<Input.Approval>;
  readonly createDraft: (
    fields: Api.DraftFields,
  ) => Effect.Effect<{ draftId: string }, Email.MatterBotEmailError>;
  readonly sendDraft: (
    draftId: string,
  ) => Effect.Effect<{ message_id: string }, Email.MatterBotEmailError>;
}) {
  const keep = Effect.fn("MatterBotEmail.keepDraft")(function* (note: string) {
    const draftId = deps.draftId ?? (yield* deps.createDraft(deps.fields)).draftId;
    return { status: "draft" as const, draftId, note };
  });
  if (!deps.canAsk)
    return yield* keep(
      "This chat can't show an approval, so the email was saved as a draft. The user can review and send it from the bot's Email tab.",
    );
  const state = `matter-bot-email/${deps.bot.id}/${deps.threadId}/${deps.draftId ?? "new"}/${digest(deps.fields)}`;
  const answer = yield* deps.ask(approvalText(deps.bot, deps.address, deps.fields), state);
  if (answer === "asked")
    return { status: "pending" as const, note: "Waiting for the user's approval." };
  if (answer !== "accepted")
    return yield* keep(
      "The user didn't approve sending. The email is a draft they can edit and send from the bot's Email tab.",
    );
  if (deps.draftId && deps.currentDraft) {
    const now = yield* deps.currentDraft;
    if (digest(now) !== digest(deps.fields))
      return {
        status: "draft" as const,
        draftId: deps.draftId,
        note: "The draft changed after it was approved, so it was not sent. Ask again to send the new version.",
      };
  }
  const draftId = deps.draftId ?? (yield* deps.createDraft(deps.fields)).draftId;
  const sent = yield* deps.sendDraft(draftId);
  return { status: "sent" as const, messageId: sent.message_id, note: "Sent." };
});

const fieldsOf = (d: {
  to: readonly string[];
  cc: readonly string[];
  subject: string;
  text: string;
  inReplyTo: string | null;
}): Api.DraftFields => ({
  to: d.to,
  cc: d.cc,
  subject: d.subject,
  text: d.text,
  ...(d.inReplyTo ? { in_reply_to: d.inReplyTo } : {}),
});

export const layer = Access.toLayer(MatterBotEmailToolkit, {
  matter_bot_email_list: Access.readsAsCaller(({ limit }) =>
    Effect.gen(function* () {
      const { bot } = yield* own;
      const email = yield* Email.MatterBotEmailService;
      const status = yield* email.status(bot.id).pipe(Effect.mapError(failure));
      const page = yield* email
        .listMessages(bot.id, { limit: limit ?? 20 })
        .pipe(Effect.mapError(failure));
      return { address: status.inbox?.address ?? "", messages: page.messages };
    }),
  ),
  matter_bot_email_read: Access.readsAsCaller(({ messageId }) =>
    Effect.gen(function* () {
      const { bot } = yield* own;
      const email = yield* Email.MatterBotEmailService;
      return {
        message: yield* email.readMessage(bot.id, messageId).pipe(Effect.mapError(failure)),
      };
    }),
  ),
  matter_bot_email_draft: Access.actsAsCaller((input) =>
    Effect.gen(function* () {
      const { bot } = yield* own;
      const email = yield* Email.MatterBotEmailService;
      return { draft: yield* email.createDraft(bot.id, input).pipe(Effect.mapError(failure)) };
    }),
  ),
  matter_bot_email_send: Access.actsAsCaller((input) =>
    Effect.gen(function* () {
      const { bot, thread } = yield* own;
      const email = yield* Email.MatterBotEmailService;
      const status = yield* email.status(bot.id).pipe(Effect.mapError(failure));
      const address = status.inbox?.address ?? "";
      let fields: Api.DraftFields;
      if (input.draftId) {
        fields = fieldsOf(
          yield* email.getDraft(bot.id, input.draftId).pipe(Effect.mapError(failure)),
        );
      } else {
        if (input.text === undefined || (!input.replyToMessageId && !input.to?.length))
          return yield* new OrchestratorMcpFailure({
            code: "invalid_request",
            message: "Give draftId, or text with to (or replyToMessageId).",
          });
        fields = (yield* email
          .prepareDraft(bot.id, {
            to: input.to ?? [],
            subject: input.subject ?? "",
            text: input.text,
            ...(input.cc ? { cc: input.cc } : {}),
            ...(input.replyToMessageId ? { replyToMessageId: input.replyToMessageId } : {}),
          })
          .pipe(Effect.mapError(failure))).fields;
      }
      const sessions = Option.getOrUndefined(
        yield* Effect.serviceOption(Input.McpClientInput),
      )?.sessions;
      const canAsk = sessions
        ? yield* sessions.areApprovalRequestsShown(thread.providerInstanceId)
        : false;
      return yield* sendFlow({
        bot,
        threadId: thread.threadId,
        address,
        fields,
        ...(input.draftId
          ? {
              draftId: input.draftId,
              currentDraft: email.getDraft(bot.id, input.draftId).pipe(Effect.map(fieldsOf)),
            }
          : {}),
        canAsk,
        ask: (message, state) =>
          Input.askApproval({ key: "matter_bot_email_send", state, message }),
        createDraft: (f) => email.createPreparedDraft(bot.id, f),
        sendDraft: (draftId) => email.sendDraft(bot.id, draftId),
      }).pipe(Effect.mapError(failure));
    }),
  ),
});

export const toolVisible =
  (addons: Pick<Addons.AddonConfigService["Service"], "isEnabled">) => () =>
    Effect.all([addons.isEnabled("matter-bots"), addons.isEnabled("matter-email")]).pipe(
      Effect.map(([bots, email]) => bots && email),
    );
