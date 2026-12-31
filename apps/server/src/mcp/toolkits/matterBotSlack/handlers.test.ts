import { expect, it } from "@effect/vitest";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { MatterBot } from "@t3tools/contracts/matterNativeBots";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as Cards from "../../../matter/bots/cards/MatterBotCardService.ts";
import * as Slack from "../../../matter/bots/slack/MatterBotSlackService.ts";
import * as Service from "../../../matter/bots/MatterBotService.ts";
import * as Threads from "../../../orchestration-v2/ThreadManagementService.ts";
import * as Invocation from "../../McpInvocationContext.ts";
import * as Access from "../../McpToolAccess.ts";
import { liveThreadsLayer } from "../../McpToolAccess.testkit.ts";
import * as Grants from "../matterBots/grants.ts";
import * as Handlers from "./handlers.ts";
import { MatterBotSlackToolkit } from "./tools.ts";

const input = { channel: "#ops", text: "Deploy is done.", threadTs: "100.1" };

it.effect(
  "refuses the Slack tool without the bot's slack grant, and with it posts a draft card, never the message",
  () =>
    Effect.gen(function* () {
      let bot = {
        id: "scout",
        handle: "scout",
        enabled: true,
        archivedAt: null,
        grants: { delegate: false, createBots: false, browser: false, messageBots: false },
      } as unknown as MatterBot;
      const posts: string[] = [];
      const created: Cards.CardCreateInput[] = [];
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
        }),
        Layer.mock(Cards.MatterBotCardService)({
          sendByRule: () => Effect.succeed({ result: null } as never),
          create: (card) =>
            Effect.sync(() => {
              created.push(card);
              return { id: "mbc_000000000003", kind: "message_draft", revision: 1 } as never;
            }),
        }),
        Layer.mock(Slack.MatterBotSlackService)({
          postAs: (_id, channel) => Effect.sync(() => (posts.push(channel), { ts: "1", channel })),
          labelOf: (channel) => Effect.succeed(channel),
        }),
      );
      yield* Effect.gen(function* () {
        const gate = yield* Grants.check;
        const toolkit = yield* MatterBotSlackToolkit;
        const deps = yield* Effect.context<
          | Cards.MatterBotCardService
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
        // Granted, and full access: the tool still posts nothing, only a card the user sends from.
        expect(yield* call).toMatchObject({ status: "draft_card", cardId: "mbc_000000000003" });
        expect(created.map((card) => card.content)).toEqual([
          {
            kind: "message_draft",
            payload: {
              channel: "slack",
              conversation: "#ops",
              threadTs: "100.1",
              where: "#ops (in a thread)",
              text: "Deploy is done.",
            },
          },
        ]);
        expect(posts).toEqual([]);
      }).pipe(
        Effect.provide(Access.HandlersLayer.layer(Handlers.layer).pipe(Layer.provideMerge(layers))),
      );
    }),
);
