import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import {
  AccountRegistry,
  pendingApproval,
} from "../../../matter/bots/connectors/accountRegistry.ts";
import * as Schema from "effect/Schema";
import type * as Bots from "../../../matter/bots/MatterBotService.ts";
import * as Invocation from "../../McpInvocationContext.ts";
import * as Access from "../../McpToolAccess.ts";

import { own } from "../matterBots/handlers.ts";
import { toolkit } from "./tools.ts";

const decodeSearch = Schema.decodeUnknownEffect(
  toolkit.tools.matter_bot_gmail_search.successSchema,
);
const decodeRead = Schema.decodeUnknownEffect(toolkit.tools.matter_bot_gmail_read.successSchema);
const decodeDraft = Schema.decodeUnknownEffect(toolkit.tools.matter_bot_gmail_draft.successSchema);
const granted = Effect.gen(function* () {
  const { bot, thread } = yield* own;
  const registry = yield* AccountRegistry;
  const { mailbox } = yield* registry.accounts(bot);
  return { bot, thread, registry, mailbox };
});
const denied = () =>
  new OrchestratorMcpFailure({
    code: "capability_denied",
    message: "This Gmail account or operation is unavailable.",
  });
const prepareEmail = Effect.fn("MatterBotGmailMcp.prepareEmail")(function* (
  input: typeof toolkit.tools.matter_bot_gmail_draft_email.parametersSchema.Type,
  reviewOnly: boolean,
) {
  const { bot, thread, registry, mailbox } = yield* granted;
  const email =
    input.email?.toLowerCase() ?? (mailbox.length === 1 ? mailbox[0]?.email : undefined);
  const account = mailbox.find((a) => a.email === email);
  if (!email || !account || account.mode === "read" || (!reviewOnly && account.mode !== "send"))
    return yield* denied();
  const value = yield* registry.call(
    bot,
    thread.threadId,
    { ...input, email, op: account.mode === "draft" ? "gmail_create_draft" : "gmail_send_email" },
    {
      title: null,
      reviewOnly,
      content: {
        kind: "email_draft",
        payload: {
          from: { kind: "gmail", email },
          to: [input.to],
          cc: [],
          subject: input.subject,
          text: input.text,
          ...(input.replyToThreadId ? { replyToThreadId: input.replyToThreadId } : {}),
          ...(account.mode === "draft" ? { draftOnly: true as const } : {}),
        },
      },
    },
  );
  if (Schema.is(pendingApproval)(value))
    return {
      status: "draft_card" as const,
      cardId: value.matterCard.cardId,
      matterCard: value.matterCard,
    };
  if (value && typeof value === "object" && "status" in value && value.status === "draft")
    return { status: "draft" as const };
  return { status: "sent" as const };
});

export const layer = Access.toLayer(toolkit, {
  matter_bot_gmail_accounts: Access.readsAsCaller(() =>
    granted.pipe(Effect.map(({ mailbox }) => ({ accounts: mailbox }))),
  ),
  matter_bot_gmail_search: Access.readsAsCaller((input) =>
    Effect.gen(function* () {
      const { bot, thread, registry, mailbox } = yield* granted;
      const email =
        input.email?.toLowerCase() ?? (mailbox.length === 1 ? mailbox[0]?.email : undefined);
      if (!email) return yield* denied();
      const value = yield* registry.call(bot, thread.threadId, {
        op: "gmail_search_messages",
        email,
        query: input.query,
        offset: input.offset ?? 0,
      });
      return yield* decodeSearch(value).pipe(Effect.mapError(denied));
    }),
  ),
  matter_bot_gmail_read: Access.readsAsCaller((input) =>
    Effect.gen(function* () {
      const { bot, thread, registry } = yield* granted;
      const value = yield* registry.call(bot, thread.threadId, {
        ...input,
        op: "gmail_read_thread",
        email: input.email.toLowerCase(),
      });
      return yield* decodeRead(value).pipe(Effect.mapError(denied));
    }),
  ),
  matter_bot_gmail_draft: Access.actsAsCaller((input) =>
    Effect.gen(function* () {
      const { bot, thread, registry } = yield* granted;
      const value = yield* registry.call(bot, thread.threadId, {
        ...input,
        op: "gmail_create_draft",
        email: input.email.toLowerCase(),
      });
      return yield* decodeDraft(value).pipe(Effect.mapError(denied));
    }),
  ),
  matter_bot_gmail_draft_email: Access.actsAsCaller((input) =>
    prepareEmail(input, true).pipe(
      Effect.filterOrFail((result) => result.status === "draft_card", denied),
    ),
  ),
  matter_bot_gmail_send: Access.actsAsCaller((input) => prepareEmail(input, false)),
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
