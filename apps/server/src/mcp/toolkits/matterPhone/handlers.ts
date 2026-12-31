import type { PhoneCall } from "@t3tools/contracts/matterPhone";
import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import * as MatterBotService from "../../../matter/bots/MatterBotService.ts";
import * as Phone from "../../../matter/phone/PhoneCallService.ts";
import * as Input from "../../McpClientInput.ts";
import * as Invocation from "../../McpInvocationContext.ts";
import * as Access from "../../McpToolAccess.ts";
import { MatterPhoneToolkit } from "./tools.ts";

const deny = (message: string) =>
  new OrchestratorMcpFailure({ code: "capability_denied", message });

const toFailure = (error: Phone.PhoneError) =>
  new OrchestratorMcpFailure({
    code:
      error.reason === "disabled" || error.reason === "consent_required"
        ? "capability_denied"
        : error.reason === "provider" || error.reason === "not_configured"
          ? "provider_unavailable"
          : "invalid_request",
    message: error.message,
  });

/** The calling thread, refused for a bot without the phoneCalls grant. */
const caller = Effect.gen(function* () {
  const phone = yield* Phone.PhoneCallService;
  if (!(yield* phone.enabled))
    return yield* deny(
      "The Phone Calls add-on is off. The user can turn it on in Settings → Bots and add-ons.",
    );
  const scope = yield* Invocation.McpInvocationContext;
  const { thread } = yield* Invocation.requireThreadScope(scope, "Phone calls");
  const bot = yield* (yield* MatterBotService.MatterBotService)
    .botForThread(thread.threadId)
    .pipe(Effect.orElseSucceed(() => null));
  if (bot && (!bot.enabled || bot.grants.phoneCalls !== true))
    return yield* deny("This bot needs the Place phone calls permission.");
  return { phone, thread, bot };
});

const state = (call: PhoneCall) => ({
  callId: call.id,
  status: call.status,
  recipientName: call.recipientName,
  to: call.to,
  pendingQuestion: call.pendingQuestion,
  summary: call.summary,
  outcome: call.outcome,
  transcript: call.transcript,
});

/** A call this thread placed. */
const ownCall = Effect.fn("MatterPhone.ownCall")(function* (callId: string) {
  const { phone, thread } = yield* caller;
  const call = yield* phone.get(callId).pipe(Effect.mapError(toFailure));
  if (call.threadId !== thread.threadId) return yield* deny("That call belongs to another thread.");
  return { phone, call };
});

function approvalMessage(input: {
  readonly recipientName: string;
  readonly to: string;
  readonly callerId: string;
  readonly objective: string;
  readonly constraints?: string | undefined;
  readonly botHandle?: string | undefined;
}) {
  return [
    `${input.botHandle ? `Allow @${input.botHandle} to call` : "Place a phone call to"} ${input.recipientName} at ${input.to}?`,
    "",
    `Purpose: ${input.objective}`,
    input.constraints ? `Limits: ${input.constraints}` : "",
    `Caller ID: ${input.callerId}`,
    "",
    "A voice assistant talks for you, says it's a virtual assistant, and the call is recorded.",
  ]
    .filter((line, index, all) => line !== "" || (all[index - 1] ?? "") !== "")
    .join("\n");
}

export const layer = Access.toLayer(MatterPhoneToolkit, {
  phone_call_place: Access.actsAsCaller((input) =>
    Effect.gen(function* () {
      const { phone, thread, bot } = yield* caller;
      const request = {
        threadId: thread.threadId,
        botId: bot?.id ?? null,
        to: input.to,
        recipientName: input.recipientName,
        objective: input.objective,
        context: input.context,
        constraints: input.constraints,
        callerId: input.callerId,
      };
      const checked = yield* phone.preflight(request).pipe(Effect.mapError(toFailure));
      const sessions = Option.getOrUndefined(
        yield* Effect.serviceOption(Input.McpClientInput),
      )?.sessions;
      if (!sessions || !(yield* sessions.areApprovalRequestsShown(thread.providerInstanceId)))
        return yield* deny("This provider can't show a call approval in the calling thread.");
      const message = approvalMessage({
        recipientName: input.recipientName,
        to: checked.to,
        callerId: checked.callerId,
        objective: input.objective,
        constraints: input.constraints,
        botHandle: bot?.handle,
      });
      const answer = yield* Input.askApproval({
        key: "phone_call_place",
        state: [
          "matter-phone",
          thread.threadId,
          checked.to,
          checked.callerId,
          input.objective,
          input.context ?? "",
          input.constraints ?? "",
        ].join("\u001f"),
        message,
      });
      if (answer !== "accepted")
        return yield* deny(
          answer === "asked"
            ? "Waiting for the user to approve the call."
            : "The user didn't approve the call.",
        );
      // Grants and settings may have changed while the approval was open.
      yield* caller;
      const call = yield* phone.place(request).pipe(Effect.mapError(toFailure));
      return {
        callId: call.id,
        status: call.status,
        message:
          "Dialing. The result arrives in this thread as a message when the call ends; end your turn instead of polling. Questions the assistant asks during the call also arrive here; answer them with phone_call_instruct.",
      };
    }),
  ),
  phone_call_status: Access.readsAsCaller(({ callId }) =>
    ownCall(callId).pipe(Effect.map(({ call }) => state(call))),
  ),
  phone_call_instruct: Access.actsAsCaller(({ callId, text }) =>
    Effect.gen(function* () {
      const { phone, call } = yield* ownCall(callId);
      return state(yield* phone.instruct(call.id, text).pipe(Effect.mapError(toFailure)));
    }),
  ),
  phone_call_hangup: Access.actsAsCaller(({ callId }) =>
    Effect.gen(function* () {
      const { phone, call } = yield* ownCall(callId);
      return state(yield* phone.hangup(call.id, "agent").pipe(Effect.mapError(toFailure)));
    }),
  ),
});

/** Listed only while the add-on is on, and to a bot only with its phoneCalls grant. */
export const toolVisible = Effect.gen(function* () {
  const phone = yield* Phone.PhoneCallService;
  const bots = yield* MatterBotService.MatterBotService;
  return () =>
    Effect.gen(function* () {
      if (!(yield* phone.enabled)) return false;
      const thread = Option.getOrUndefined(
        yield* Effect.serviceOption(Invocation.McpInvocationContext),
      )?.thread;
      if (!thread) return true;
      const bot = yield* bots.botForThread(thread.threadId).pipe(Effect.orElseSucceed(() => null));
      return bot === null || (bot.enabled && bot.grants.phoneCalls === true);
    });
});
