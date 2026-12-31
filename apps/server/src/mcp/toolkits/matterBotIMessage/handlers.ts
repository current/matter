import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import * as Effect from "effect/Effect";
import { MatterBotIMessage } from "../../../matter/bots/imessage/MatterBotIMessageService.ts";
import { MatterBotService } from "../../../matter/bots/MatterBotService.ts";
import * as Access from "../../McpToolAccess.ts";
import { loadCaller } from "../../threadAccess.ts";
import { iMessageWhere } from "../../../matter/bots/cards/cardActions.ts";
import * as Cards from "../matterBotCards/handlers.ts";
import { toolkit } from "./tools.ts";

const deny = (message: string) =>
  new OrchestratorMcpFailure({ code: "capability_denied", message });

export const layer = Access.toLayer(toolkit, {
  matter_bot_imessage_send: Access.actsAsCaller((input) =>
    Effect.gen(function* () {
      const { caller, scope } = yield* loadCaller();
      if (!caller?.activeRunId || !scope.thread)
        return yield* deny("Use iMessage in an active Matter Bot chat.");
      const bot = yield* (yield* MatterBotService)
        .botForThread(caller.id)
        .pipe(Effect.mapError(() => deny("This bot is unavailable.")));
      if (!bot) return yield* deny("Only a Matter Bot can use its iMessage channel.");
      const target = yield* (yield* MatterBotIMessage)
        .destination(bot.id, caller.id, input)
        .pipe(Effect.mapError((e) => deny(e.message)));
      // Whatever the chat's access, the user sends from the card; this call sends nothing.
      return yield* Cards.postDraft({
        kind: "message_draft",
        payload: {
          channel: "imessage",
          ...(input.handle ? { handle: input.handle } : {}),
          ...(input.replyTo ? { replyTo: input.replyTo } : {}),
          where: iMessageWhere(target),
          text: input.text,
        },
      });
    }),
  ),
});
