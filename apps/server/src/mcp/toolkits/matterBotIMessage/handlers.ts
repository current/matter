import {
  OrchestratorMcpFailure,
  type RuntimeMode,
  type ProviderInteractionMode,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import {
  MatterBotIMessage,
  digest,
} from "../../../matter/bots/imessage/MatterBotIMessageService.ts";
import { MatterBotService } from "../../../matter/bots/MatterBotService.ts";
import * as Access from "../../McpToolAccess.ts";
import * as Input from "../../McpClientInput.ts";
import { loadCaller } from "../../threadAccess.ts";
import { toolkit } from "./tools.ts";

const deny = (message: string) =>
  new OrchestratorMcpFailure({ code: "capability_denied", message });
export const sendWithApproval = Effect.fn("IMessage.sendWithApproval")(function* (flow: {
  mode: RuntimeMode;
  ceiling: RuntimeMode | undefined;
  interaction: ProviderInteractionMode;
  ask: Effect.Effect<Input.Approval, OrchestratorMcpFailure>;
  send: Effect.Effect<void, OrchestratorMcpFailure>;
}) {
  if (
    flow.mode !== "full-access" ||
    (flow.ceiling ?? "full-access") !== "full-access" ||
    flow.interaction === "plan"
  ) {
    const decision = yield* flow.ask;
    if (decision === "asked") return { status: "pending" as const };
    if (decision !== "accepted") return { status: "declined" as const };
  }
  yield* flow.send;
  return { status: "sent" as const };
});
export const layer = Access.toLayer(toolkit, {
  matter_bot_imessage_send: Access.actsAsCaller((input) =>
    Effect.gen(function* () {
      const { caller, scope } = yield* loadCaller();
      if (!caller?.activeRunId || !scope.thread)
        return yield* deny("Use iMessage in an active Matter Bot chat.");
      const bots = yield* MatterBotService;
      const bot = yield* bots
        .botForThread(caller.id)
        .pipe(Effect.mapError(() => deny("This bot is unavailable.")));
      if (!bot) return yield* deny("Only a Matter Bot can use its iMessage channel.");
      const im = yield* MatterBotIMessage;
      const target = yield* im
        .destination(bot.id, caller.id, input)
        .pipe(Effect.mapError((e) => deny(e.message)));
      const approved = digest(target, input.text);
      const key = digest(bot.id, caller.id, input.replyTo ?? caller.activeRunId, approved);
      const thread = scope.thread;
      return yield* sendWithApproval({
        mode: caller.runtimeMode,
        ceiling: scope.runtimeModeCeiling,
        interaction: caller.interactionMode,
        ask: Effect.gen(function* () {
          const sessions = Option.getOrUndefined(
            yield* Effect.serviceOption(Input.McpClientInput),
          )?.sessions;
          if (!sessions || !(yield* sessions.areApprovalRequestsShown(thread.providerInstanceId)))
            return yield* deny("This chat cannot show the approval to send an iMessage.");
          return yield* Input.askApproval({
            key: "matter_bot_imessage_send",
            state: key,
            message: `Allow @${bot.handle} to send this iMessage?\n\nTo: ${target.participants.join(", ")}${target.chat ? " (original chat)" : ""}\n\n${input.text}`,
          });
        }),
        send: im
          .send(bot.id, caller.id, input, approved, key)
          .pipe(Effect.mapError((e) => deny(e.message))),
      });
    }),
  ),
});
