// @effect-diagnostics nodeBuiltinImport:off -- Hashes the exact message the user approves.
import * as NodeCrypto from "node:crypto";
import type * as Addons from "../../../bots/AddonConfigService.ts";
import { OrchestratorMcpFailure, type MatterBot } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Telegram from "../../../matter/bots/telegram/MatterBotTelegramService.ts";
import * as Service from "../../../matter/bots/MatterBotService.ts";
import * as Access from "../../McpToolAccess.ts";
import * as Invocation from "../../McpInvocationContext.ts";
import * as Input from "../../McpClientInput.ts";
import { MatterBotTelegramToolkit, type MatterBotTelegramPostResult } from "./tools.ts";

const deny = (message: string) =>
  new OrchestratorMcpFailure({ code: "capability_denied", message });
const failure = (error: Telegram.MatterBotTelegramError) =>
  new OrchestratorMcpFailure({
    code:
      error.reason === "disabled" || error.reason === "unconfigured"
        ? "provider_unavailable"
        : error.reason === "unauthorized"
          ? "capability_denied"
          : "invalid_request",
    message: `Bot Telegram: ${error.detail ?? error.reason}`,
  });

/** The calling thread's bot, with the telegram grant. */
const own = Effect.gen(function* () {
  const service = yield* Service.MatterBotService;
  const scope = yield* Invocation.McpInvocationContext;
  const { thread } = yield* Invocation.requireThreadScope(scope, "Bot Telegram");
  const bot = yield* service
    .botForThread(thread.threadId)
    .pipe(Effect.mapError(() => deny("Bot Telegram: this bot is unavailable.")));
  if (!bot) return yield* deny("Bot Telegram works only in a Matter Bot's own chats.");
  if (!bot.enabled) return yield* deny("This bot is disabled.");
  if (bot.grants.telegram !== true) return yield* deny("This bot needs the Telegram grant.");
  return { bot, thread };
});

export interface TelegramPostInput {
  readonly conversation: string;
  readonly text: string;
}
const approvalText = (bot: Pick<MatterBot, "handle">, p: TelegramPostInput) =>
  [
    `Allow @${bot.handle} to post this in Telegram?`,
    "",
    `Where: ${p.conversation}`,
    "",
    p.text,
  ].join("\n");
const digest = (p: TelegramPostInput) =>
  NodeCrypto.createHash("sha256")
    .update(JSON.stringify([p.conversation, p.text]))
    .digest("hex");

/** Posts only on the user's approval of the exact message; otherwise nothing is posted. */
const postFlow = Effect.fn("MatterBotTelegram.postFlow")(function* (deps: {
  readonly bot: Pick<MatterBot, "id" | "handle">;
  readonly threadId: string;
  readonly input: TelegramPostInput;
  readonly canAsk: boolean;
  readonly ask: (message: string, state: string) => Effect.Effect<Input.Approval>;
  readonly post: (
    input: TelegramPostInput,
  ) => Effect.Effect<{ id: string; conversationId: string }, Telegram.MatterBotTelegramError>;
}): Effect.fn.Return<typeof MatterBotTelegramPostResult.Type, Telegram.MatterBotTelegramError> {
  if (!deps.canAsk)
    return {
      status: "declined",
      note: "This chat can't show an approval, so nothing was posted. Ask the user to post it, or try from a chat that shows approvals.",
    };
  const state = `matter-bot-telegram/${deps.bot.id}/${deps.threadId}/${digest(deps.input)}`;
  const answer = yield* deps.ask(approvalText(deps.bot, deps.input), state);
  if (answer === "asked") return { status: "pending", note: "Waiting for the user's approval." };
  if (answer !== "accepted")
    return { status: "declined", note: "The user didn't approve it, so nothing was posted." };
  const sent = yield* deps.post(deps.input);
  return {
    status: "posted",
    conversation: sent.conversationId,
    externalId: sent.id,
    note: "Posted.",
  };
});

export const layer = Access.toLayer(MatterBotTelegramToolkit, {
  matter_bot_telegram_post: Access.actsAsCaller((input) =>
    Effect.gen(function* () {
      const { bot, thread } = yield* own;
      const telegram = yield* Telegram.MatterBotTelegramService;
      const sessions = Option.getOrUndefined(
        yield* Effect.serviceOption(Input.McpClientInput),
      )?.sessions;
      const canAsk = sessions
        ? yield* sessions.areApprovalRequestsShown(thread.providerInstanceId)
        : false;
      return yield* postFlow({
        bot,
        threadId: thread.threadId,
        input,
        canAsk,
        ask: (message, state) =>
          Input.askApproval({ key: "matter_bot_telegram_post", state, message }),
        post: (p) => telegram.postAs(bot.id, p.conversation, p.text),
      }).pipe(Effect.mapError(failure));
    }),
  ),
});

export const toolVisible =
  (addons: Pick<Addons.AddonConfigService["Service"], "isEnabled">) => () =>
    Effect.all([addons.isEnabled("matter-bots"), addons.isEnabled("matter-telegram")]).pipe(
      Effect.map(([bots, telegram]) => bots && telegram),
    );
