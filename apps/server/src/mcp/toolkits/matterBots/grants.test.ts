import { expect, it } from "@effect/vitest";
import { EnvironmentId, ProviderInstanceId, ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Service from "../../../matter/bots/MatterBotService.ts";
import * as Invocation from "../../McpInvocationContext.ts";
import * as Grants from "./grants.ts";

it.effect("refuses memory upkeep every tool its turn may not use, at the call", () =>
  Effect.gen(function* () {
    const asked: string[] = [];
    const gate = yield* Grants.check.pipe(
      Effect.provide(
        Layer.mock(Service.MatterBotService)({
          botForThread: () => Effect.succeed(null),
          upkeepRefusesTool: (_thread, tool) =>
            Effect.sync(() => (asked.push(tool), !Service.UPKEEP_TOOLS.has(tool))),
        }),
      ),
    );
    const call = (target: string, method = "tools/call") =>
      gate({ target, method }).pipe(
        Effect.provideService(
          Invocation.McpInvocationContext,
          Invocation.McpInvocationContext.of({
            environmentId: EnvironmentId.make("host"),
            capabilities: new Set(["orchestration"]),
            issuedAt: 0,
            requestNamespace: "test",
            client: undefined,
            thread: {
              threadId: ThreadId.make("matter-bot-scout"),
              providerSessionId: "session",
              providerInstanceId: ProviderInstanceId.make("claudeAgent"),
            },
          }),
        ),
      );
    expect(yield* call("schedule_task")).toBe(false);
    expect(yield* call("t3_thread_send")).toBe(false);
    expect(yield* call("matter_bot_memory_write")).toBe(true);
    // tool_call's own call comes back through this check under the tool's name.
    expect(yield* call("tool_call")).toBe(true);
    expect(yield* call("tool_search")).toBe(true);
    expect(yield* call("schedule_task", "tools/list")).toBe(true);
    expect(asked).toEqual(["schedule_task", "t3_thread_send", "matter_bot_memory_write"]);
  }),
);
