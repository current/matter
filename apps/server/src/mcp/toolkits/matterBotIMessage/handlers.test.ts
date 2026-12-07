import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { sendWithApproval } from "./handlers.ts";

it.effect(
  "holds every send until accepted unless the bot and its ceiling both allow full access",
  () =>
    Effect.gen(function* () {
      for (const decision of [
        "declined",
        "asked",
        "unavailable",
        "unconfirmed",
        "accepted",
      ] as const) {
        let sends = 0;
        const send = Effect.sync(() => {
          sends++;
        });
        const flow = {
          mode: "approval-required" as const,
          ceiling: undefined,
          interaction: "default" as const,
          ask: Effect.succeed(decision),
          send,
        };
        const result = yield* sendWithApproval(flow);
        expect(result.status).toBe(
          decision === "accepted" ? "sent" : decision === "asked" ? "pending" : "declined",
        );
        expect(sends).toBe(decision === "accepted" ? 1 : 0);
        expect(
          (yield* sendWithApproval({ ...flow, mode: "full-access", ceiling: "approval-required" }))
            .status,
        ).toBe(result.status);
        expect(
          (yield* sendWithApproval({ ...flow, mode: "full-access", interaction: "plan" })).status,
        ).toBe(result.status);
      }
      const immediate = yield* sendWithApproval({
        mode: "full-access",
        ceiling: undefined,
        interaction: "default",
        ask: Effect.die("unexpected approval"),
        send: Effect.void,
      });
      expect(immediate.status).toBe("sent");
    }),
);
