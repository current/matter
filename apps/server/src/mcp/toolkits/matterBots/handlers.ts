import type * as Addons from "../../../bots/AddonConfigService.ts";
import { fromJsonStringPretty } from "@t3tools/shared/schemaJson";
import * as Schema from "effect/Schema";
import { MatterBotCreateRequest, OrchestratorMcpFailure } from "@t3tools/contracts";
import * as Option from "effect/Option";
import * as Effect from "effect/Effect";
import * as Service from "../../../matter/bots/MatterBotService.ts";
import * as Store from "../../../matter/bots/MatterBotStore.ts";
import * as Access from "../../McpToolAccess.ts";
import * as Invocation from "../../McpInvocationContext.ts";
import * as Input from "../../McpClientInput.ts";
import { MatterBotsToolkit } from "./tools.ts";

const deny = (message: string) =>
  new OrchestratorMcpFailure({ code: "capability_denied", message });
const failure = (error: Store.MatterBotError) =>
  new OrchestratorMcpFailure({
    code:
      error.reason === "forbidden"
        ? "capability_denied"
        : error.reason === "disabled"
          ? "provider_unavailable"
          : "invalid_request",
    message: `Matter Bot: ${error.reason}.`,
  });
const caller = Effect.gen(function* () {
  const service = yield* Service.MatterBotService;
  yield* service.requireEnabled.pipe(Effect.mapError(failure));
  const scope = yield* Invocation.McpInvocationContext;
  const { thread } = yield* Invocation.requireThreadScope(scope, "Matter Bots");
  const bot = yield* service.botForThread(thread.threadId).pipe(Effect.mapError(failure));
  if (bot && !bot.enabled) return yield* deny("This bot is disabled.");
  return { service, thread, bot, environmentId: scope.environmentId };
});
const own = caller.pipe(
  Effect.flatMap((c) =>
    c.bot
      ? Effect.succeed({ ...c, bot: c.bot })
      : Effect.fail(deny("This operation requires a bot-owned thread.")),
  ),
);
export const layer = Access.toLayer(MatterBotsToolkit, {
  matter_bot_list: Access.reads(() =>
    Effect.gen(function* () {
      const service = yield* Service.MatterBotService;
      return {
        bots: (yield* service.list().pipe(Effect.mapError(failure))).map(
          ({ id, name, handle, mainThreadId, activity }) => ({
            id,
            name,
            handle,
            mainThreadId,
            activity,
          }),
        ),
      };
    }),
  ),
  matter_bot_message: Access.writesThreads(
    ({ botId }) => [Service.mainThreadIdFor(botId)],
    ({ botId, text }) =>
      Effect.gen(function* () {
        const { bot, thread, service } = yield* caller;
        if (bot && !bot.grants.messageBots)
          return yield* deny("This bot needs the messageBots grant.");
        return yield* service
          .message(botId, text, {
            threadId: thread.threadId,
            label: bot ? `@${bot.handle}` : `thread ${thread.threadId}`,
          })
          .pipe(Effect.mapError(failure));
      }),
  ),
  matter_bot_memory_read: Access.readsAsCaller(({ path }) =>
    Effect.gen(function* () {
      const { bot } = yield* own;
      return yield* (yield* Store.MatterBotStore)
        .readMemory(bot.id, path)
        .pipe(Effect.mapError(failure));
    }),
  ),
  matter_bot_memory_write: Access.actsAsCaller((input) =>
    Effect.gen(function* () {
      const { bot } = yield* own;
      return yield* (yield* Store.MatterBotStore)
        .writeMemory(bot.id, input)
        .pipe(Effect.mapError(failure));
    }),
  ),
  matter_bot_create: Access.writes((input) =>
    Effect.gen(function* () {
      const { bot, thread, service, environmentId } = yield* own;
      if (!bot.grants.createBots) return yield* deny("This bot needs the createBots grant.");
      const sessions = Option.getOrUndefined(
        yield* Effect.serviceOption(Input.McpClientInput),
      )?.sessions;
      if (!sessions || !(yield* sessions.areApprovalRequestsShown(thread.providerInstanceId)))
        return yield* deny(
          "This provider cannot show a bot creation approval in the calling thread.",
        );
      const proposal = yield* Schema.encodeEffect(fromJsonStringPretty(MatterBotCreateRequest))(
        input,
      ).pipe(Effect.mapError(() => deny("Invalid bot proposal.")));
      const state = `matter-bot-create/${bot.id}/${thread.threadId}/${proposal}`;
      const answer = yield* Input.askApproval({
        key: "matter_bot_create",
        state,
        message: `Allow @${bot.handle} to create this Matter Bot?\n\n${proposal}`,
      });
      if (answer !== "accepted")
        return yield* deny(
          answer === "asked"
            ? "Waiting for your approval."
            : "Bot creation requires user approval.",
        );
      const current = yield* own;
      if (!current.bot.grants.createBots || current.bot.id !== bot.id)
        return yield* deny("Bot creation permission changed.");
      return {
        bot: yield* service
          .create(input, { environmentId, threadId: thread.threadId })
          .pipe(Effect.mapError(failure)),
      };
    }),
  ),
});

export const toolVisible =
  (addons: Pick<Addons.AddonConfigService["Service"], "isEnabled">) => () =>
    addons.isEnabled("matter-bots");
