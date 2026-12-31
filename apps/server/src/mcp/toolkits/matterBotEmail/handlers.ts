import type * as Addons from "../../../bots/AddonConfigService.ts";
import {
  MATTER_BOT_EMAIL_ATTACHMENT_MAX_TOTAL_BYTES,
  type MatterBotEmailDraftAttachment,
} from "@t3tools/contracts/matterBotCards";
import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import * as Effect from "effect/Effect";
import type * as Api from "../../../matter/bots/email/AgentMailApi.ts";
import * as Email from "../../../matter/bots/email/MatterBotEmailService.ts";
import * as Service from "../../../matter/bots/MatterBotService.ts";
import * as Access from "../../McpToolAccess.ts";
import * as Invocation from "../../McpInvocationContext.ts";
import * as CardService from "../../../matter/bots/cards/MatterBotCardService.ts";
import { prepareArtifact } from "../matterBots/replyFile.ts";
import * as Cards from "../matterBotCards/handlers.ts";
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

/** AgentMail can hand back "Name <address>"; a card holds the bare address. */
const bare = (value: string) => /<([^<>\s]+@[^<>\s]+)>\s*$/.exec(value)?.[1] ?? value.trim();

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
      const { bot } = yield* own;
      const email = yield* Email.MatterBotEmailService;
      const status = yield* email.status(bot.id).pipe(Effect.mapError(failure));
      const address = status.inbox?.address;
      if (!address) return yield* failure(new Email.MatterBotEmailError({ reason: "no_inbox" }));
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
      // Each file is kept on the host as the card shows it, so what the user reviews is what sends.
      const attachments: MatterBotEmailDraftAttachment[] = [];
      let total = 0;
      for (const ref of input.attachments ?? []) {
        const file = yield* prepareArtifact(bot.id, ref.artifactId, ref.version, ref.format);
        total += file.bytes.byteLength;
        if (total > MATTER_BOT_EMAIL_ATTACHMENT_MAX_TOTAL_BYTES)
          return yield* new OrchestratorMcpFailure({
            code: "invalid_request",
            message: "Attachments can be 4 MB in all. Nothing was drafted.",
          });
        const id = yield* (yield* CardService.MatterBotCardService)
          .storeFile(bot.id, file.bytes)
          .pipe(
            Effect.mapError(
              (error) =>
                new OrchestratorMcpFailure({ code: "orchestration_error", message: error.message }),
            ),
          );
        attachments.push({
          id,
          name: file.name,
          contentType: file.mimeType,
          size: file.bytes.byteLength,
        });
      }
      const bcc = (input.bcc ?? []).map(bare);
      return yield* Cards.postDraft({
        kind: "email_draft",
        payload: {
          from: { kind: "agentmail", address },
          to: (fields.to ?? []).map(bare),
          cc: (fields.cc ?? []).map(bare),
          ...(bcc.length ? { bcc } : {}),
          subject: fields.subject ?? "",
          text: fields.text ?? "",
          ...(fields.in_reply_to ? { inReplyTo: fields.in_reply_to } : {}),
          ...(attachments.length ? { attachments } : {}),
        },
      });
    }),
  ),
});

export const toolVisible =
  (addons: Pick<Addons.AddonConfigService["Service"], "isEnabled">) => () =>
    Effect.all([addons.isEnabled("matter-bots"), addons.isEnabled("matter-email")]).pipe(
      Effect.map(([bots, email]) => bots && email),
    );
