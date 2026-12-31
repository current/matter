import { expect, it } from "@effect/vitest";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { MatterBotCard } from "@t3tools/contracts/matterBotCards";
import type { MatterBot } from "@t3tools/contracts/matterNativeBots";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as Artifacts from "../../../matter/bots/artifacts/MatterBotArtifacts.ts";
import * as Cards from "../../../matter/bots/cards/MatterBotCardService.ts";
import * as Email from "../../../matter/bots/email/MatterBotEmailService.ts";
import * as Service from "../../../matter/bots/MatterBotService.ts";
import * as Threads from "../../../orchestration-v2/ThreadManagementService.ts";
import { PreviewBrowser } from "../../../preview/PreviewBrowser.ts";
import * as Invocation from "../../McpInvocationContext.ts";
import * as Access from "../../McpToolAccess.ts";
import { liveThreadsLayer } from "../../McpToolAccess.testkit.ts";
import * as Handlers from "./handlers.ts";
import { MatterBotEmailToolkit } from "./tools.ts";

const context = Layer.succeed(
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
);
const inbox = {
  configured: true,
  inbox: { inboxId: "i", address: "scout@agentmail.to", createdAt: "now" },
};

it.effect("posts the exact message as a draft card and sends nothing itself", () =>
  Effect.gen(function* () {
    const bot = {
      id: "scout",
      handle: "scout",
      enabled: true,
      archivedAt: null,
      grants: { email: true },
    } as unknown as MatterBot;
    const mail: string[] = [];
    const created: Cards.CardCreateInput[] = [];
    const prepared = {
      to: ["Ada Lovelace <ada@example.test>"],
      cc: [],
      subject: "Re: Hello",
      text: "Thanks, Ada.",
      in_reply_to: "<m1@mail.test>",
    };
    const layers = Layer.mergeAll(
      liveThreadsLayer,
      context,
      Layer.mock(Artifacts.MatterBotArtifacts)({}),
      Layer.mock(PreviewBrowser)({}),
      Layer.mock(Service.MatterBotService)({ botForThread: () => Effect.succeed(bot) }),
      Layer.mock(Email.MatterBotEmailService)({
        status: () => Effect.succeed(inbox),
        prepareDraft: () => Effect.succeed({ address: "scout@agentmail.to", fields: prepared }),
        createPreparedDraft: () => Effect.sync(() => (mail.push("draft"), {}) as never),
        sendDraft: () => Effect.sync(() => (mail.push("send"), {}) as never),
      }),
      Layer.mock(Cards.MatterBotCardService)({
        sendByRule: () => Effect.succeed({ result: null } as never),
        create: (input) =>
          Effect.sync(() => {
            created.push(input);
            return {
              id: "mbc_000000000001",
              kind: input.content.kind,
              revision: 1,
            } as unknown as MatterBotCard;
          }),
      }),
    );
    const result = yield* Effect.gen(function* () {
      const toolkit = yield* MatterBotEmailToolkit;
      const deps = yield* Effect.context<
        | Cards.MatterBotCardService
        | Email.MatterBotEmailService
        | Service.MatterBotService
        | Invocation.McpInvocationContext
        | Threads.ThreadManagementService
        | Artifacts.MatterBotArtifacts
        | PreviewBrowser
      >();
      return yield* toolkit
        .handle("matter_bot_email_send", { text: "Thanks, Ada.", replyToMessageId: "m1" })
        .pipe(
          Stream.unwrap,
          Stream.runCollect,
          Effect.map((parts) => parts.at(-1)?.result),
          Effect.provide(deps),
        );
    }).pipe(
      Effect.provide(Access.HandlersLayer.layer(Handlers.layer).pipe(Layer.provideMerge(layers))),
    );
    expect(result).toMatchObject({
      status: "draft_card",
      cardId: "mbc_000000000001",
      matterCard: { cardId: "mbc_000000000001", kind: "email_draft", revision: 1 },
    });
    expect(created.map((input) => input.content)).toEqual([
      {
        kind: "email_draft",
        payload: {
          from: { kind: "agentmail", address: "scout@agentmail.to" },
          to: ["ada@example.test"],
          cc: [],
          subject: "Re: Hello",
          text: "Thanks, Ada.",
          inReplyTo: "<m1@mail.test>",
        },
      },
    ]);
    expect(mail).toEqual([]);
  }),
);

it.effect("refuses every email tool without the bot's email grant", () =>
  Effect.gen(function* () {
    let bot = {
      id: "scout",
      enabled: true,
      grants: { delegate: false, createBots: false, browser: false, messageBots: false },
    } as unknown as MatterBot;
    const listed: string[] = [];
    const layers = Layer.mergeAll(
      liveThreadsLayer,
      context,
      Layer.mock(Artifacts.MatterBotArtifacts)({}),
      Layer.mock(PreviewBrowser)({}),
      Layer.mock(Cards.MatterBotCardService)({}),
      Layer.mock(Service.MatterBotService)({ botForThread: () => Effect.sync(() => bot) }),
      Layer.mock(Email.MatterBotEmailService)({
        status: () => Effect.succeed(inbox),
        listMessages: (id) =>
          Effect.sync(() => (listed.push(id), { messages: [], nextPageToken: null })),
      }),
    );
    yield* Effect.gen(function* () {
      const toolkit = yield* MatterBotEmailToolkit;
      const deps = yield* Effect.context<
        | Cards.MatterBotCardService
        | Email.MatterBotEmailService
        | Service.MatterBotService
        | Invocation.McpInvocationContext
        | Threads.ThreadManagementService
        | Artifacts.MatterBotArtifacts
        | PreviewBrowser
      >();
      const list = toolkit.handle("matter_bot_email_list", {}).pipe(
        Stream.unwrap,
        Stream.runCollect,
        Effect.map((parts) => parts.at(-1)?.result),
        Effect.provide(deps),
      );
      expect(yield* list).toMatchObject({
        code: "capability_denied",
        message: expect.stringContaining("email grant"),
      });
      expect(listed).toEqual([]);
      bot = { ...bot, grants: { ...bot.grants, email: true } };
      expect(yield* list).toMatchObject({ address: "scout@agentmail.to", messages: [] });
      expect(listed).toEqual(["scout"]);
    }).pipe(
      Effect.provide(Access.HandlersLayer.layer(Handlers.layer).pipe(Layer.provideMerge(layers))),
    );
  }),
);
