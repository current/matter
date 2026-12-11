import { OrchestratorMcpFailure } from "@t3tools/contracts";
import { hashToolInput } from "@t3tools/provider-core/server/McpProviderSessions";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Gmail from "../../../matter/bots/gmail/MatterBotGmailService.ts";
import type * as Bots from "../../../matter/bots/MatterBotService.ts";
import * as Input from "../../McpClientInput.ts";
import * as Invocation from "../../McpInvocationContext.ts";
import * as Access from "../../McpToolAccess.ts";
import { own } from "../matterBots/handlers.ts";
import { toolkit } from "./tools.ts";

const failure = ({ reason }: Gmail.MatterBotGmailError) =>
  new OrchestratorMcpFailure({
    code:
      reason === "forbidden"
        ? "capability_denied"
        : reason === "invalid_request" || reason === "not_found"
          ? "invalid_request"
          : "provider_unavailable",
    message:
      reason === "delivery_unknown"
        ? "Gmail delivery is uncertain. Do not retry. Ask the user to check Sent."
        : `Gmail: ${reason}.`,
  });

export const layer = Access.toLayer(toolkit, {
  matter_bot_gmail_accounts: Access.readsAsCaller(() =>
    Effect.gen(function* () {
      const { bot } = yield* own;
      return yield* (yield* Gmail.MatterBotGmailService)
        .accounts(bot.id)
        .pipe(Effect.mapError(failure));
    }),
  ),
  matter_bot_gmail_search: Access.readsAsCaller((input) =>
    Effect.gen(function* () {
      const { bot } = yield* own;
      return yield* (yield* Gmail.MatterBotGmailService)
        .search(bot.id, input)
        .pipe(Effect.mapError(failure));
    }),
  ),
  matter_bot_gmail_read: Access.readsAsCaller((input) =>
    Effect.gen(function* () {
      const { bot } = yield* own;
      return yield* (yield* Gmail.MatterBotGmailService)
        .read(bot.id, input)
        .pipe(Effect.mapError(failure));
    }),
  ),
  matter_bot_gmail_draft: Access.actsAsCaller((input) =>
    Effect.gen(function* () {
      const { bot } = yield* own;
      return yield* (yield* Gmail.MatterBotGmailService)
        .draft(bot.id, input)
        .pipe(Effect.mapError(failure));
    }),
  ),
  matter_bot_gmail_send: Access.actsAsCaller((input) =>
    Effect.gen(function* () {
      const { bot, thread } = yield* own;
      const gmail = yield* Gmail.MatterBotGmailService;
      const { accounts } = yield* gmail.accounts(bot.id).pipe(Effect.mapError(failure));
      if (
        !accounts.some(
          (account) => account.email === input.email.toLowerCase() && account.mode === "send",
        )
      )
        return yield* new OrchestratorMcpFailure({
          code: "capability_denied",
          message: "This bot cannot send from that Gmail account.",
        });
      const sessions = Option.getOrUndefined(
        yield* Effect.serviceOption(Input.McpClientInput),
      )?.sessions;
      if (!sessions || !(yield* sessions.areApprovalRequestsShown(thread.providerInstanceId))) {
        return { status: "declined" as const };
      }
      const answer = yield* Input.askApproval({
        key: "matter_bot_gmail_send",
        state: `matter-bot-gmail/${hashToolInput({ botId: bot.id, threadId: thread.threadId, input })}`,
        message: [
          `Allow @${bot.handle} to send this Gmail message?`,
          "",
          `From: ${input.email}`,
          `To: ${input.to}`,
          `Subject: ${input.subject}`,
          ...(input.replyToThreadId ? [`Reply to thread: ${input.replyToThreadId}`] : []),
          "",
          input.text,
        ].join("\n"),
      });
      if (answer === "asked") return { status: "pending" as const };
      if (answer !== "accepted" || (yield* own).bot.id !== bot.id)
        return { status: "declined" as const };
      return yield* gmail.send(bot.id, input).pipe(Effect.mapError(failure));
    }),
  ),
});

export const visible = Effect.fn("MatterBotGmailMcp.visible")(function* (
  bots: Bots.MatterBotService["Service"],
) {
  const thread = Option.getOrUndefined(
    yield* Effect.serviceOption(Invocation.McpInvocationContext),
  )?.thread;
  if (!thread) return false;
  const bot = yield* bots.botForThread(thread.threadId).pipe(Effect.orElseSucceed(() => null));
  return bot?.enabled === true && !bot.archivedAt;
});
