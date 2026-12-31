import { TrimmedNonEmptyString } from "@t3tools/contracts/baseSchemas";
import {
  PhoneCallOutcome,
  PhoneCallStatus,
  PhoneTranscriptLine,
} from "@t3tools/contracts/matterPhone";
import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import * as Schema from "effect/Schema";
import * as McpSchema from "effect/ai/McpSchema";
import * as Tool from "effect/ai/Tool";
import * as Toolkit from "effect/ai/Toolkit";

import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as MatterBotService from "../../../matter/bots/MatterBotService.ts";
import * as Phone from "../../../matter/phone/PhoneCallService.ts";
import * as Invocation from "../../McpInvocationContext.ts";

const shared = {
  failure: OrchestratorMcpFailure,
  failureMode: "return" as const,
  dependencies: [
    Phone.PhoneCallService,
    MatterBotService.MatterBotService,
    ThreadManagementService.ThreadManagementService,
    Invocation.McpInvocationContext,
  ],
};

const CallId = TrimmedNonEmptyString.annotate({
  description: "The callId phone_call_place returned.",
});

const CallState = Schema.Struct({
  callId: Schema.String,
  status: PhoneCallStatus,
  recipientName: Schema.String,
  to: Schema.String,
  pendingQuestion: Schema.NullOr(Schema.String),
  summary: Schema.NullOr(Schema.String),
  outcome: Schema.NullOr(PhoneCallOutcome),
  transcript: Schema.Array(PhoneTranscriptLine),
});

export const MatterPhoneToolkit = Toolkit.make(
  Tool.make("phone_call_place", {
    ...shared,
    description:
      "Place a real phone call for the user after they approve it in this thread. A voice assistant discloses it's a virtual assistant, talks, navigates phone menus, waits on hold and hangs up with a summary. Returns callId once dialing; the result (outcome, summary, transcript) arrives in this thread as a message when the call ends, so don't poll. US numbers only.",
    parameters: Schema.Struct({
      to: TrimmedNonEmptyString.annotate({ description: "Number to call, e.g. +16085551234." }),
      recipientName: TrimmedNonEmptyString.check(Schema.isMaxLength(120)).annotate({
        description: "Who you're calling, e.g. 'Acme Internet billing'.",
      }),
      objective: TrimmedNonEmptyString.check(Schema.isMaxLength(2000)).annotate({
        description: "What the call must achieve, in one or two sentences.",
      }),
      context: Schema.optionalKey(
        Schema.String.check(Schema.isMaxLength(6000)).annotate({
          description: "Facts the assistant may share: names, account numbers, dates.",
        }),
      ),
      constraints: Schema.optionalKey(
        Schema.String.check(Schema.isMaxLength(2000)).annotate({
          description: "Limits: what it must not agree to or share.",
        }),
      ),
      callerId: Schema.optionalKey(
        Schema.String.annotate({
          description:
            "One of the user's verified numbers to show as caller ID; defaults to the Matter number.",
        }),
      ),
    }),
    success: Schema.Struct({
      callId: Schema.String,
      status: PhoneCallStatus,
      message: Schema.String,
    }),
  }).annotate(McpSchema.EnabledWhen, Invocation.hiddenFromOutsideClients),
  Tool.make("phone_call_status", {
    ...shared,
    description: "A call's status, any question it's waiting on, and the transcript so far.",
    parameters: Schema.Struct({ callId: CallId }),
    success: CallState,
  })
    .annotate(Tool.Readonly, true)
    .annotate(McpSchema.EnabledWhen, Invocation.hiddenFromOutsideClients),
  Tool.make("phone_call_instruct", {
    ...shared,
    description:
      "Give the live call's voice assistant a private instruction or an answer to its question. The other party doesn't hear it; the assistant applies it from its next turn.",
    parameters: Schema.Struct({
      callId: CallId,
      text: TrimmedNonEmptyString.check(Schema.isMaxLength(2000)),
    }),
    success: CallState,
  }).annotate(McpSchema.EnabledWhen, Invocation.hiddenFromOutsideClients),
  Tool.make("phone_call_hangup", {
    ...shared,
    description: "Hang up a live call now.",
    parameters: Schema.Struct({ callId: CallId }),
    success: CallState,
  }).annotate(McpSchema.EnabledWhen, Invocation.hiddenFromOutsideClients),
);
