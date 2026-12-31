import { expect, it } from "@effect/vitest";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { MatterBot } from "@t3tools/contracts/matterNativeBots";
import { checkPhoneNumber } from "@t3tools/contracts/matterPhone";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as Service from "../../../matter/bots/MatterBotService.ts";
import * as Phone from "../../../matter/phone/PhoneCallService.ts";
import * as Threads from "../../../orchestration-v2/ThreadManagementService.ts";
import * as Invocation from "../../McpInvocationContext.ts";
import * as Access from "../../McpToolAccess.ts";
import { liveThreadsLayer } from "../../McpToolAccess.testkit.ts";
import * as Handlers from "./handlers.ts";
import { MatterPhoneToolkit } from "./tools.ts";

const threadId = ThreadId.make("caller");
const scope = Invocation.McpInvocationContext.of({
  environmentId: EnvironmentId.make("host"),
  capabilities: new Set(["orchestration"]),
  issuedAt: 0,
  requestNamespace: "test",
  client: undefined,
  thread: {
    threadId,
    providerSessionId: "session",
    providerInstanceId: ProviderInstanceId.make("codex"),
  },
});

it.effect(
  "phone_call_place needs the add-on, the bot's grant, an allowed number and the user's approval",
  () =>
    Effect.gen(function* () {
      let enabled = false;
      let bot: MatterBot | null = null;
      let placed = 0;
      const layers = Layer.mergeAll(
        liveThreadsLayer,
        Layer.succeed(Invocation.McpInvocationContext, scope),
        Layer.mock(Service.MatterBotService)({
          botForThread: () => Effect.succeed(bot),
        }),
        Layer.mock(Phone.PhoneCallService)({
          enabled: Effect.sync(() => enabled),
          preflight: (input) => {
            const checked = checkPhoneNumber(input.to);
            return checked.ok
              ? Effect.succeed({ to: checked.e164, callerId: "+12025550142", callerName: "Alex" })
              : Effect.fail(
                  new Phone.PhoneError({
                    reason: "blocked",
                    message: `Blocked: ${checked.reason}`,
                  }),
                );
          },
          place: () =>
            Effect.sync(() => {
              placed += 1;
            }).pipe(Effect.andThen(Effect.die("placed without approval"))),
        }),
      );
      yield* Effect.gen(function* () {
        const toolkit = yield* MatterPhoneToolkit;
        const deps = yield* Effect.context<
          | Phone.PhoneCallService
          | Service.MatterBotService
          | Invocation.McpInvocationContext
          | Threads.ThreadManagementService
        >();
        const place = (to: string) =>
          toolkit
            .handle("phone_call_place", {
              to,
              recipientName: "Acme billing",
              objective: "Ask to waive a late fee",
            })
            .pipe(
              Stream.unwrap,
              Stream.runCollect,
              Effect.map((parts) => parts.at(-1)?.result),
              Effect.provide(deps),
            );

        expect(yield* place("+12025550142")).toMatchObject({
          code: "capability_denied",
          message: expect.stringContaining("add-on is off"),
        });
        enabled = true;
        bot = {
          id: "b1",
          handle: "scout",
          enabled: true,
          grants: { createBots: false },
        } as unknown as MatterBot;
        expect(yield* place("+12025550142")).toMatchObject({
          code: "capability_denied",
          message: expect.stringContaining("Place phone calls"),
        });
        bot = { ...bot, grants: { phoneCalls: true } } as unknown as MatterBot;
        expect(yield* place("911")).toMatchObject({
          code: "invalid_request",
          message: expect.stringContaining("emergency"),
        });
        expect(yield* place("+44 20 7946 0958")).toMatchObject({ code: "invalid_request" });
        // No client that can show an approval: the call is refused, never placed silently.
        expect(yield* place("+12025550142")).toMatchObject({
          code: "capability_denied",
          message: expect.stringContaining("approval"),
        });
        expect(placed).toBe(0);
      }).pipe(
        Effect.provide(Access.HandlersLayer.layer(Handlers.layer).pipe(Layer.provideMerge(layers))),
      );
    }),
);

it.effect("lists phone tools only while the add-on is on, and to bots only with the grant", () =>
  Effect.gen(function* () {
    let enabled = false;
    let bot: MatterBot | null = null;
    const visible = yield* Handlers.toolVisible.pipe(
      Effect.provide(
        Layer.mergeAll(
          Layer.mock(Phone.PhoneCallService)({ enabled: Effect.sync(() => enabled) }),
          Layer.mock(Service.MatterBotService)({ botForThread: () => Effect.succeed(bot) }),
        ),
      ),
    );
    const inThread = visible().pipe(Effect.provideService(Invocation.McpInvocationContext, scope));
    expect(yield* inThread).toBe(false);
    enabled = true;
    expect(yield* inThread).toBe(true);
    bot = { enabled: true, grants: {} } as unknown as MatterBot;
    expect(yield* inThread).toBe(false);
    bot = { enabled: true, grants: { phoneCalls: true } } as unknown as MatterBot;
    expect(yield* inThread).toBe(true);
  }),
);
