import type { AgentFeedbackMode } from "@t3tools/contracts/settings";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";

/** Matter sends no telemetry, so a report would reach nobody: agents never hear of the tool. */
export const AgentFeedbackDelivers = Context.Reference<boolean>("t3/matter/AgentFeedbackDelivers", {
  defaultValue: () => false,
});

export const deliverableAgentFeedbackMode = <E, R>(mode: Effect.Effect<AgentFeedbackMode, E, R>) =>
  Effect.flatMap(AgentFeedbackDelivers, (delivers) =>
    delivers ? mode : Effect.succeed<AgentFeedbackMode>("off"),
  );
