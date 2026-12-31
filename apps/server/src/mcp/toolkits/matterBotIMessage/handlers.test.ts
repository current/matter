import { expect, it } from "@effect/vitest";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { MatterBot } from "@t3tools/contracts/matterNativeBots";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as Cards from "../../../matter/bots/cards/MatterBotCardService.ts";
import { MatterBotIMessage } from "../../../matter/bots/imessage/MatterBotIMessageService.ts";
import * as Service from "../../../matter/bots/MatterBotService.ts";
import * as Threads from "../../../orchestration-v2/ThreadManagementService.ts";
import * as Invocation from "../../McpInvocationContext.ts";
import * as Access from "../../McpToolAccess.ts";
import { liveThreadsLayer } from "../../McpToolAccess.testkit.ts";
import * as Handlers from "./handlers.ts";
import { toolkit } from "./tools.ts";

it.effect("posts a draft card in a full-access chat and sends nothing itself", () =>
  Effect.gen(function* () {
    const bot = { id: "scout", handle: "scout", enabled: true, archivedAt: null } as MatterBot;
    const created: Cards.CardCreateInput[] = [];
    const layers = Layer.mergeAll(
      // A full-access chat with an active run: the old tool sent here without asking.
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
        botForThread: () => Effect.succeed(bot),
      }),
      Layer.mock(Cards.MatterBotCardService)({
        sendByRule: () => Effect.succeed({ result: null } as never),
        create: (card) =>
          Effect.sync(() => {
            created.push(card);
            return { id: "mbc_000000000004", kind: "message_draft", revision: 1 } as never;
          }),
      }),
      Layer.mock(MatterBotIMessage)({
        destination: () =>
          Effect.succeed({
            handle: "+15550100",
            participants: ["+15550100"],
            chat: null,
            generation: 1,
            bridge: "mac",
          } as never),
        send: () => Effect.die("the tool must not send"),
        bridge: {} as never,
      }),
    );
    yield* Effect.gen(function* () {
      const tools = yield* toolkit;
      const deps = yield* Effect.context<
        | Cards.MatterBotCardService
        | MatterBotIMessage
        | Service.MatterBotService
        | Invocation.McpInvocationContext
        | Threads.ThreadManagementService
      >();
      const result = yield* tools
        .handle("matter_bot_imessage_send", { handle: "+1 555 0100", text: "On my way." })
        .pipe(
          Stream.unwrap,
          Stream.runCollect,
          Effect.map((parts) => parts.at(-1)?.result),
          Effect.provide(deps),
        );
      expect(result).toMatchObject({ status: "draft_card", cardId: "mbc_000000000004" });
      expect(created.map((card) => card.content)).toEqual([
        {
          kind: "message_draft",
          payload: {
            channel: "imessage",
            handle: "+1 555 0100",
            where: "+15550100",
            text: "On my way.",
          },
        },
      ]);
    }).pipe(
      Effect.provide(Access.HandlersLayer.layer(Handlers.layer).pipe(Layer.provideMerge(layers))),
    );
  }),
);
