import { assert, it } from "@effect/vitest";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type {
  BotActivityState,
  BotMessage,
  BotSendMessageRequest,
} from "@t3tools/contracts/matterBots";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import * as BotsPlatformService from "../../../bots/BotsPlatformService.ts";
import * as ThreadManagement from "../../../orchestration-v2/ThreadManagementService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { liveThreadShell } from "../../McpToolAccess.testkit.ts";
import * as GrokBotHandlers from "./handlers.ts";
import { GrokBotToolkit } from "./tools.ts";

const BOT_ID = "bot-1";

type Caller = Pick<McpInvocationContext.McpInvocationScope, "thread" | "client">;

const fromThread: Caller = {
  thread: {
    threadId: ThreadId.make("thread:grok"),
    providerSessionId: "provider:grok",
    providerInstanceId: ProviderInstanceId.make("codex"),
  },
  client: undefined,
};

const readOnlyClient: Caller = {
  thread: undefined,
  client: { sessionId: "client:grok", label: "Outside", access: "read-only" },
};

const message = (
  id: string,
  role: BotMessage["role"],
  markdown: string,
  extra: Partial<BotMessage> = {},
): BotMessage => ({
  remoteId: id,
  conversationId: BOT_ID,
  providerId: "grok-bot",
  role,
  attribution: role === "user" ? "user-via-other-client" : "agent",
  authorBotId: role === "agent" ? BOT_ID : null,
  markdown,
  parts: [{ type: "markdown", text: markdown }],
  replyToId: null,
  attachments: [],
  artifacts: [],
  createdAt: "2026-12-06T18:00:00.000Z",
  seq: null,
  clientNonce: null,
  deliveryState: "sent",
  ...extra,
});

/** A fake Grok Bot: each read returns the next scripted step, holding on the last one. */
interface Step {
  readonly state: BotActivityState;
  readonly messages: (sent: BotSendMessageRequest | null) => ReadonlyArray<BotMessage>;
}

const makePlatform = (steps: ReadonlyArray<Step>) => {
  const sends: BotSendMessageRequest[] = [];
  let reads = 0;
  const step = () => steps[Math.min(reads, steps.length - 1)]!;
  const platform = Layer.mock(BotsPlatformService.BotsPlatformService)({
    listBots: () =>
      Effect.succeed([
        {
          providerId: "grok-bot",
          remoteBotId: BOT_ID,
          accountScopeId: "local",
          name: "Grok Bot",
          avatar: null,
          status: "idle",
          unreadCount: 2,
          defaultConversationId: BOT_ID,
          officialAppUrl: null,
          metadata: { description: "", lastMessagePreview: "Hi there", lastActivityAt: null },
        },
      ]),
    listConversations: () =>
      Effect.sync(() => [
        {
          conversationId: BOT_ID,
          providerId: "grok-bot",
          accountScopeId: "local",
          botId: BOT_ID,
          participantBotIds: [],
          kind: "direct" as const,
          title: null,
          parentConversationId: null,
          unreadCount: 0,
          lastActivityAt: null,
          activityState: step().state,
          officialAppUrl: null,
        },
      ]),
    getMessages: () =>
      Effect.sync(() => {
        const messages = step().messages(sends.at(-1) ?? null);
        reads += 1;
        return { messages: [...messages], olderCursor: null };
      }),
    sendMessage: (input) =>
      Effect.sync(() => {
        sends.push(input);
        return message("sent", "user", input.text, { clientNonce: input.clientNonce });
      }),
  });
  return { platform, sends };
};

const run = <A>(
  caller: Caller,
  platform: Layer.Layer<BotsPlatformService.BotsPlatformService>,
  body: (
    call: (name: string, params: Record<string, unknown>) => Effect.Effect<any>,
  ) => Effect.Effect<A>,
) =>
  Effect.gen(function* () {
    const toolkit = yield* GrokBotToolkit;
    const services = yield* Effect.context<
      | McpInvocationContext.McpInvocationContext
      | ThreadManagement.ThreadManagementService
      | BotsPlatformService.BotsPlatformService
    >();
    const call = (name: string, params: Record<string, unknown>) =>
      toolkit.handle(name as "grok_bot_list", params as never).pipe(
        Stream.unwrap,
        Stream.runCollect,
        Effect.map((parts) => parts.at(-1)?.result),
        Effect.provide(services),
        Effect.orDie,
      );
    return yield* body(call);
  }).pipe(
    Effect.provide(
      McpToolAccess.HandlersLayer.layer(GrokBotHandlers.layer).pipe(
        Layer.provideMerge(
          Layer.mergeAll(
            Layer.succeed(McpInvocationContext.McpInvocationContext, {
              environmentId: EnvironmentId.make("environment:grok"),
              requestNamespace: "provider:grok",
              capabilities: new Set(["orchestration" as const]),
              issuedAt: 0,
              ...caller,
            }),
            Layer.mock(ThreadManagement.ThreadManagementService)({
              getThreadShell: (id) => Effect.succeed(liveThreadShell(id)),
            }),
            platform,
          ),
        ),
      ),
    ),
  );

const sentBack = (sent: BotSendMessageRequest | null) =>
  sent === null ? [] : [message("u-1", "user", sent.text, { clientNonce: sent.clientNonce })];

it.effect("lists Grok Bot's Bots with their state and latest message", () => {
  const { platform } = makePlatform([{ state: "idle", messages: () => [] }]);
  return run(fromThread, platform, (call) =>
    Effect.gen(function* () {
      const { bots } = yield* call("grok_bot_list", {});
      assert.deepStrictEqual(bots, [
        {
          botId: BOT_ID,
          name: "Grok Bot",
          description: null,
          state: "idle",
          unread: 2,
          lastMessage: "Hi there",
          lastActivityAt: null,
        },
      ]);
    }),
  );
});

it.effect("sends labelled as a Matter agent and waits past progress lines for the answer", () => {
  const { platform, sends } = makePlatform([
    // The send has not reached the transcript yet.
    { state: "idle", messages: () => [message("old", "agent", "Earlier answer")] },
    {
      state: "working",
      messages: (sent) => [...sentBack(sent), message("a-1", "agent", "On it.")],
    },
    {
      state: "idle",
      messages: (sent) => [
        ...sentBack(sent),
        message("a-1", "agent", "On it."),
        message("a-2", "agent", "Here is the answer."),
      ],
    },
  ]);
  return run(fromThread, platform, (call) =>
    Effect.gen(function* () {
      const fiber = yield* call("grok_bot_send", { botId: BOT_ID, text: "What's up?" }).pipe(
        Effect.forkChild,
      );
      yield* TestClock.adjust("10 seconds");
      const result = yield* Fiber.join(fiber);
      assert.strictEqual(sends.length, 1);
      assert.strictEqual(sends[0]?.text, `${GrokBotHandlers.MATTER_AGENT_LABEL}What's up?`);
      assert.match(sends[0]?.clientNonce ?? "", /^mcp:/);
      assert.strictEqual(result.status, "replied");
      assert.deepStrictEqual(
        result.reply.map((entry: { text: string }) => entry.text),
        ["On it.", "Here is the answer."],
      );

      const { messages } = yield* call("grok_bot_read", { botId: BOT_ID, limit: 2 });
      assert.deepStrictEqual(
        messages.map((entry: { from: string; text: string }) => [entry.from, entry.text]),
        [
          ["bot", "On it."],
          ["bot", "Here is the answer."],
        ],
      );
    }),
  );
});

it.effect("hands back a partial reply when the Bot is still working at the deadline", () => {
  const { platform } = makePlatform([
    { state: "working", messages: (sent) => [...sentBack(sent), message("a-1", "agent", "Hmm")] },
  ]);
  return run(fromThread, platform, (call) =>
    Effect.gen(function* () {
      const fiber = yield* call("grok_bot_send", {
        botId: BOT_ID,
        text: "Long job",
        waitSeconds: 5,
      }).pipe(Effect.forkChild);
      yield* TestClock.adjust("10 seconds");
      const result = yield* Fiber.join(fiber);
      assert.strictEqual(result.status, "working");
      assert.deepStrictEqual(
        result.reply.map((entry: { text: string }) => entry.text),
        ["Hmm"],
      );
    }),
  );
});

it.effect("sends without waiting, and reads show agent sends as the agent's", () => {
  const { platform } = makePlatform([{ state: "idle", messages: sentBack }]);
  return run(fromThread, platform, (call) =>
    Effect.gen(function* () {
      const result = yield* call("grok_bot_send", { botId: BOT_ID, text: "FYI", waitSeconds: 0 });
      assert.deepStrictEqual(result, { status: "sent", reply: [] });
      const { messages } = yield* call("grok_bot_read", { botId: BOT_ID });
      assert.deepStrictEqual(
        messages.map((entry: { from: string; text: string }) => [entry.from, entry.text]),
        [["matter-agent", "FYI"]],
      );
    }),
  );
});

it.effect("a read-only client can read but not send", () => {
  const { platform, sends } = makePlatform([{ state: "idle", messages: () => [] }]);
  return run(readOnlyClient, platform, (call) =>
    Effect.gen(function* () {
      const { messages } = yield* call("grok_bot_read", { botId: BOT_ID });
      assert.deepStrictEqual(messages, []);
      const denied = yield* call("grok_bot_send", { botId: BOT_ID, text: "Hi" });
      assert.strictEqual(denied.code, "capability_denied");
      assert.strictEqual(sends.length, 0);
    }),
  );
});

it.effect("a disabled add-on reads as an unavailable provider", () => {
  const platform = Layer.mock(BotsPlatformService.BotsPlatformService)({
    listBots: () =>
      Effect.fail(new BotsPlatformService.BotsPlatformError({ code: "provider_disabled" })),
  });
  return run(fromThread, platform, (call) =>
    Effect.gen(function* () {
      const failure = yield* call("grok_bot_list", {});
      assert.strictEqual(failure.code, "provider_unavailable");
    }),
  );
});

it.effect("lists the tools only while the add-on is on", () =>
  Effect.gen(function* () {
    let enabled = false;
    const check = GrokBotHandlers.toolListCheck({
      isEnabled: (id) => Effect.sync(() => id === "grok-bot" && enabled),
    });
    assert.isFalse(yield* check({ method: "tools/list" }));
    assert.isTrue(yield* check({ method: "tools/call" }));
    enabled = true;
    assert.isTrue(yield* check({ method: "tools/list" }));
  }),
);
