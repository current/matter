import { expect, it } from "@effect/vitest";
import { EnvironmentId, ProviderInstanceId, ThreadId, type MatterBot } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as Slack from "../../../matter/bots/slack/MatterBotSlackService.ts";
import * as Service from "../../../matter/bots/MatterBotService.ts";
import * as Threads from "../../../orchestration-v2/ThreadManagementService.ts";
import type * as Input from "../../McpClientInput.ts";
import * as Invocation from "../../McpInvocationContext.ts";
import * as Access from "../../McpToolAccess.ts";
import { liveThreadsLayer } from "../../McpToolAccess.testkit.ts";
import * as Grants from "../matterBots/grants.ts";
import * as Handlers from "./handlers.ts";
import { MatterBotSlackToolkit } from "./tools.ts";

const input = { channel: "#ops", text: "Deploy is done.", threadTs: "100.1" };

function run(answer: Input.Approval | null) {
  const posted: string[] = [];
  const asked: { message: string; state: string }[] = [];
  return Handlers.postFlow({
    bot: { id: "scout", handle: "scout" },
    threadId: "thread",
    input,
    canAsk: answer !== null,
    ask: (message, state) =>
      Effect.sync(() => {
        asked.push({ message, state });
        return answer!;
      }),
    post: (p) => Effect.sync(() => (posted.push(p.text), { ts: "1.2", channel: "C9" })),
  }).pipe(Effect.map((result) => ({ result, posted, asked })));
}

it.effect("posts only the exact message the user approved", () =>
  Effect.gen(function* () {
    const accepted = yield* run("accepted");
    expect(accepted.result).toEqual({
      status: "posted",
      channel: "C9",
      ts: "1.2",
      note: "Posted.",
    });
    expect(accepted.posted).toEqual(["Deploy is done."]);
    expect(accepted.asked[0]!.message).toContain("Allow @scout to post this in Slack?");
    expect(accepted.asked[0]!.message).toContain("Where: #ops (in a thread)");
    expect(accepted.asked[0]!.message).toContain("Deploy is done.");

    // Waiting posts nothing; the same message asks under the same key, a changed one does not.
    const waiting = yield* run("asked");
    expect(waiting.result.status).toBe("pending");
    expect(waiting.posted).toEqual([]);
    expect(waiting.asked[0]!.state).toBe(accepted.asked[0]!.state);

    for (const answer of ["declined", "unconfirmed", "unavailable"] as const) {
      const refused = yield* run(answer);
      expect(refused.result.status).toBe("declined");
      expect(refused.posted).toEqual([]);
    }
    // A chat that can't show the card (an unattended provider) never posts.
    const unattended = yield* run(null);
    expect(unattended.result.status).toBe("declined");
    expect(unattended.asked).toEqual([]);
    expect(unattended.posted).toEqual([]);
  }),
);

it.effect(
  "refuses the Slack tool without the bot's slack grant, at the MCP gate and in the tool",
  () =>
    Effect.gen(function* () {
      let bot = {
        id: "scout",
        handle: "scout",
        enabled: true,
        grants: { delegate: false, createBots: false, browser: false, messageBots: false },
      } as unknown as MatterBot;
      const posts: string[] = [];
      const layers = Layer.mergeAll(
        liveThreadsLayer,
        Layer.succeed(
          Invocation.McpInvocationContext,
          Invocation.McpInvocationContext.of({
            environmentId: EnvironmentId.make("host"),
            capabilities: new Set(["orchestration"]),
            issuedAt: 0,
            requestNamespace: "test",
            client: undefined,
            thread: {
              threadId: ThreadId.make("caller"),
              providerSessionId: "session",
              providerInstanceId: ProviderInstanceId.make("codex"),
            },
          }),
        ),
        Layer.mock(Service.MatterBotService)({
          botForThread: () => Effect.sync(() => bot),
          upkeepRefusesTool: () => Effect.succeed(false),
        }),
        Layer.mock(Slack.MatterBotSlackService)({
          postAs: (_id, channel) => Effect.sync(() => (posts.push(channel), { ts: "1", channel })),
        }),
      );
      yield* Effect.gen(function* () {
        const gate = yield* Grants.check;
        const toolkit = yield* MatterBotSlackToolkit;
        const deps = yield* Effect.context<
          | Slack.MatterBotSlackService
          | Service.MatterBotService
          | Invocation.McpInvocationContext
          | Threads.ThreadManagementService
        >();
        const call = toolkit.handle("matter_bot_slack_post", input).pipe(
          Stream.unwrap,
          Stream.runCollect,
          Effect.map((parts) => parts.at(-1)?.result),
          Effect.provide(deps),
        );
        const allowed = gate({ target: "matter_bot_slack_post", method: "tools/call" });
        expect(yield* allowed).toBe(false);
        expect(yield* call).toMatchObject({
          code: "capability_denied",
          message: expect.stringContaining("Slack grant"),
        });
        bot = { ...bot, grants: { ...bot.grants, slack: true } };
        expect(yield* allowed).toBe(true);
        // Granted, but this test client shows no approval card: still nothing is posted.
        expect(yield* call).toMatchObject({ status: "declined" });
        expect(posts).toEqual([]);
      }).pipe(
        Effect.provide(Access.HandlersLayer.layer(Handlers.layer).pipe(Layer.provideMerge(layers))),
      );
    }),
);
