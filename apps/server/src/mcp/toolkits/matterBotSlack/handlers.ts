// @effect-diagnostics nodeBuiltinImport:off -- Hashes the exact message the user approves.
import * as NodeCrypto from "node:crypto";
import type * as Addons from "../../../bots/AddonConfigService.ts";
import { OrchestratorMcpFailure, type MatterBot } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Slack from "../../../matter/bots/slack/MatterBotSlackService.ts";
import * as Service from "../../../matter/bots/MatterBotService.ts";
import * as Access from "../../McpToolAccess.ts";
import * as Invocation from "../../McpInvocationContext.ts";
import * as Input from "../../McpClientInput.ts";
import { MatterBotSlackToolkit, type MatterBotSlackPostResult } from "./tools.ts";

const deny = (message: string) =>
  new OrchestratorMcpFailure({ code: "capability_denied", message });
const failure = (error: Slack.MatterBotSlackError) =>
  new OrchestratorMcpFailure({
    code:
      error.reason === "disabled" || error.reason === "unconfigured"
        ? "provider_unavailable"
        : error.reason === "unauthorized"
          ? "capability_denied"
          : "invalid_request",
    message: `Bot Slack: ${error.detail ?? error.reason}`,
  });

/** The calling thread's bot, with the slack grant. */
const own = Effect.gen(function* () {
  const service = yield* Service.MatterBotService;
  const scope = yield* Invocation.McpInvocationContext;
  const { thread } = yield* Invocation.requireThreadScope(scope, "Bot Slack");
  const bot = yield* service
    .botForThread(thread.threadId)
    .pipe(Effect.mapError(() => deny("Bot Slack: this bot is unavailable.")));
  if (!bot) return yield* deny("Bot Slack works only in a Matter Bot's own chats.");
  if (!bot.enabled) return yield* deny("This bot is disabled.");
  if (bot.grants.slack !== true) return yield* deny("This bot needs the Slack grant.");
  return { bot, thread };
});

export interface SlackPostInput {
  readonly channel: string;
  readonly text: string;
  readonly threadTs?: string;
}
const approvalText = (bot: Pick<MatterBot, "handle">, p: SlackPostInput) =>
  [
    `Allow @${bot.handle} to post this in Slack?`,
    "",
    `Where: ${p.channel.startsWith("#") || /^[CGD][A-Z0-9]+$/.test(p.channel) ? p.channel : `#${p.channel}`}${p.threadTs ? " (in a thread)" : ""}`,
    "",
    p.text,
  ].join("\n");
const digest = (p: SlackPostInput) =>
  NodeCrypto.createHash("sha256")
    .update(JSON.stringify([p.channel, p.threadTs ?? null, p.text]))
    .digest("hex");

/** Posts only on the user's approval of the exact message; otherwise nothing is posted. */
export const postFlow = Effect.fn("MatterBotSlack.postFlow")(function* (deps: {
  readonly bot: Pick<MatterBot, "id" | "handle">;
  readonly threadId: string;
  readonly input: SlackPostInput;
  readonly canAsk: boolean;
  readonly ask: (message: string, state: string) => Effect.Effect<Input.Approval>;
  readonly post: (
    input: SlackPostInput,
  ) => Effect.Effect<{ ts: string; channel: string }, Slack.MatterBotSlackError>;
}): Effect.fn.Return<typeof MatterBotSlackPostResult.Type, Slack.MatterBotSlackError> {
  if (!deps.canAsk)
    return {
      status: "declined",
      note: "This chat can't show an approval, so nothing was posted. Ask the user to post it, or try from a chat that shows approvals.",
    };
  const state = `matter-bot-slack/${deps.bot.id}/${deps.threadId}/${digest(deps.input)}`;
  const answer = yield* deps.ask(approvalText(deps.bot, deps.input), state);
  if (answer === "asked") return { status: "pending", note: "Waiting for the user's approval." };
  if (answer !== "accepted")
    return { status: "declined", note: "The user didn't approve it, so nothing was posted." };
  const sent = yield* deps.post(deps.input);
  return { status: "posted", channel: sent.channel, ts: sent.ts, note: "Posted." };
});

export const layer = Access.toLayer(MatterBotSlackToolkit, {
  matter_bot_slack_post: Access.actsAsCaller((input) =>
    Effect.gen(function* () {
      const { bot, thread } = yield* own;
      const slack = yield* Slack.MatterBotSlackService;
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
          Input.askApproval({ key: "matter_bot_slack_post", state, message }),
        post: (p) => slack.postAs(bot.id, p.channel, p.text, p.threadTs),
      }).pipe(Effect.mapError(failure));
    }),
  ),
});

export const toolVisible =
  (addons: Pick<Addons.AddonConfigService["Service"], "isEnabled">) => () =>
    Effect.all([addons.isEnabled("matter-bots"), addons.isEnabled("matter-slack")]).pipe(
      Effect.map(([bots, slack]) => bots && slack),
    );
