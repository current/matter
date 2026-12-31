import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { ThreadId } from "@t3tools/contracts/baseSchemas";
import type { MatterBot } from "@t3tools/contracts/matterNativeBots";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as FileSystem from "effect/FileSystem";
import * as Addons from "../../../bots/AddonConfigService.ts";
import * as Config from "../../../config.ts";
import * as Threads from "../../../orchestration-v2/ThreadManagementService.ts";
import * as Sqlite from "../../../persistence/Sqlite.ts";
import * as Service from "../MatterBotService.ts";
import * as Store from "../MatterBotStore.ts";
import * as DiscordApi from "../discord/DiscordApi.ts";
import * as Discord from "../discord/MatterBotDiscordService.ts";
import { discordInbound } from "../discord/matterBotDiscordRouting.ts";
import * as FakeDiscord from "../discord/testkit/FakeDiscord.ts";
import * as TelegramApi from "../telegram/TelegramApi.ts";
import * as Telegram from "../telegram/MatterBotTelegramService.ts";
import { nextTelegramOffset, telegramInbound } from "../telegram/matterBotTelegramRouting.ts";
import * as FakeTelegram from "../telegram/testkit/FakeTelegram.ts";

const BOT = "11111111-1111-4111-8111-111111111111";
const bot = (grants: MatterBot["grants"]) =>
  ({
    id: BOT,
    mainThreadId: ThreadId.make(`main-${BOT}`),
    handle: "scout",
    name: "Scout",
    enabled: true,
    archivedAt: null,
    createdAt: "2026-01-01T00:00:00Z",
    grants,
  }) as unknown as MatterBot;

interface Send {
  botId: string;
  text: string;
  from: unknown;
  messageId: string;
}
const baseHarness = Effect.fn("channelHarness")(function* <A, E>(
  apiLayer: Layer.Layer<A, E, never>,
  rosterBot: MatterBot,
) {
  const state = { bot: rosterBot };
  const sends = yield* Queue.unbounded<Send>();
  const deps = Layer.mergeAll(
    apiLayer,
    Layer.mock(Service.MatterBotService)({
      message: (id, text, from, nonce) =>
        Queue.offer(sends, {
          botId: id,
          text,
          from,
          messageId: Service.botCommandId(id, nonce!),
        }).pipe(Effect.as({ threadId: ThreadId.make(`main-${id}`), delivery: "queued" as const })),
    }),
    Layer.mock(Store.MatterBotStore)({
      get: () => Effect.sync(() => state.bot),
      list: () => Effect.sync(() => [state.bot]),
    }),
    Layer.mock(Addons.AddonConfigService)({
      manifests: [],
      isEnabled: () => Effect.succeed(true),
      getConfig: () => Effect.succeed({}),
    }),
    Layer.mock(Threads.ThreadManagementService)({}),
  );
  return { sends, deps, state };
});

const testLayer = Layer.mergeAll(
  Sqlite.layerMemory,
  Config.layerTest(process.cwd(), { prefix: "matter-channels-test-" }),
).pipe(Layer.provideMerge(NodeFileSystem.layer), Layer.provide(NodeServices.layer));

it.live(
  "Telegram validates tokens, refuses strangers once, dedups and never posts a reply by itself",
  () =>
    Effect.gen(function* () {
      const fake = yield* FakeTelegram.make();
      const apiLayer = TelegramApi.layer.pipe(
        Layer.provide(
          ConfigProvider.layer(
            ConfigProvider.fromUnknown({ [TelegramApi.API_URL_ENV]: fake.apiUrl }),
          ),
        ),
      );
      const h = yield* baseHarness(apiLayer, bot({ telegram: true } as MatterBot["grants"]));
      const service = yield* Telegram.make.pipe(Effect.provide(h.deps));

      const refused = yield* service.setToken(BOT, "wrong").pipe(Effect.flip);
      expect(refused).toMatchObject({ reason: "unauthorized" });
      yield* service.saveSettings(BOT, { allowlist: ["ada", "123"], webhookUrl: null });
      const polled = {
        update_id: 50,
        message: {
          message_id: 50,
          from: { id: 123, username: "ada", first_name: "Ada" },
          chat: { id: -100, type: "group", title: "a group" },
          text: "hello over long polling",
        },
      };
      fake.queueUpdate(polled);
      fake.queueUpdate(polled);
      yield* service.setToken(BOT, fake.token);
      const duplicate = yield* service
        .setToken("22222222-2222-4222-8222-222222222222", fake.token)
        .pipe(Effect.flip);
      expect(duplicate).toMatchObject({ reason: "conflict" });
      const polledDelivery = yield* Queue.take(h.sends);
      expect(polledDelivery.text).toContain("hello over long polling");
      expect(yield* Queue.size(h.sends)).toBe(0);

      const serverConfig = yield* Config.ServerConfig;
      const fs = yield* FileSystem.FileSystem;
      const secretFile = JSON.parse(
        yield* fs.readFileString(`${serverConfig.stateDir}/matter-telegram-secrets.json`),
      ) as Record<string, { hookSecret: string }>;
      const hookSecret = secretFile[BOT]!.hookSecret;
      const webhookUpdate = {
        update_id: 60,
        message: {
          message_id: 60,
          from: { id: 123, username: "ada", first_name: "Ada" },
          chat: { id: -100, type: "group", title: "a group" },
          text: "hello through the webhook",
        },
      };
      expect(yield* service.receiveWebhook(BOT, "wrong", webhookUpdate)).toBe("ignored");
      expect(yield* service.receiveWebhook(BOT, hookSecret, webhookUpdate)).toBe("unavailable");
      yield* service.saveSettings(BOT, {
        allowlist: ["ada", "123"],
        webhookUrl: "https://bots.example.test",
      });
      expect(yield* service.receiveWebhook(BOT, hookSecret, webhookUpdate)).toBe("received");
      expect(yield* service.receiveWebhook(BOT, hookSecret, webhookUpdate)).toBe("ignored");
      const webhookDelivery = yield* Queue.take(h.sends);
      expect(webhookDelivery.from).toMatchObject({
        kind: "telegram",
        group: true,
        conversationId: "-100",
        senderId: "123",
        owner: false,
      });
      expect(webhookDelivery.text).toContain("hello through the webhook");

      const stranger = {
        eventId: "update:1",
        messageId: "10",
        senderId: "999",
        senderUsername: "mallory",
        senderTag: "@mallory",
        senderName: "Mallory",
        senderIsBot: false,
        conversationId: "-100",
        conversationLabel: "a group",
        text: "let me in",
        replyToMessageId: "10",
        messageThreadId: null,
      };
      // A bot that may not post sends no refusal either, and one is still owed once it may.
      h.state.bot = { ...h.state.bot, grants: { ...h.state.bot.grants, telegram: false } };
      yield* service.receive(BOT, stranger);
      expect(yield* Queue.size(fake.posts)).toBe(0);
      h.state.bot = { ...h.state.bot, grants: { ...h.state.bot.grants, telegram: true } };
      yield* service.receive(BOT, stranger);
      yield* service.receive(BOT, stranger);
      const refusal = yield* Queue.take(fake.posts);
      expect(refusal.text).toContain("not on its allow list");
      expect(yield* Queue.size(fake.posts)).toBe(0);
      expect(yield* Queue.size(h.sends)).toBe(0);

      const inbound = {
        ...stranger,
        eventId: "update:2",
        messageId: "11",
        senderId: "123",
        senderUsername: "ada",
        senderTag: "@ada",
        senderName: "Ada",
        text: "is the build green?",
        replyToMessageId: "11",
      };
      expect(yield* service.receive(BOT, inbound)).toBe(true);
      expect(yield* service.receive(BOT, inbound)).toBe(false);
      yield* service.drain();
      yield* service.drain();
      const delivered = yield* Queue.take(h.sends);
      expect(yield* Queue.size(h.sends)).toBe(0);
      expect(delivered.text).toContain("From Ada on Telegram · a group (conversation -100)");
      expect(delivered.text).toContain("> is the build green?");
      expect(delivered.text).toContain("not from the user");

      // Nothing goes back by itself: the bot answers with the post tool's draft card.
      expect(delivered.text).toContain(
        'Nothing is posted back for you. To answer, call matter_bot_telegram_post with conversation "-100"',
      );
      expect(yield* Queue.size(fake.posts)).toBe(0);

      const posted = yield* service.postAs(BOT, "-100", "A proactive note.");
      expect(posted.conversationId).toBe("-100");
      const proactive = yield* Queue.take(fake.posts);
      expect(proactive.text).toBe("A proactive note.");
      const unknown = yield* service.postAs(BOT, "-404", "No").pipe(Effect.flip);
      expect(unknown).toMatchObject({ reason: "not_found" });

      h.state.bot = {
        ...h.state.bot,
        enabled: false,
        lastRestore: { archivedAt: "2026-12-01T01:00:00Z", awaitingResume: true },
      };
      yield* service.sync();
      expect(yield* service.receive(BOT, { ...stranger, senderId: "new-stranger" })).toBe(false);
      expect(yield* service.receive(BOT, { ...inbound, eventId: "new", messageId: "12" })).toBe(
        false,
      );
      expect((yield* Effect.flip(service.postAs(BOT, "-100", "Late post"))).reason).toBe(
        "disabled",
      );
      expect(yield* Queue.size(fake.posts)).toBe(0);
      expect(yield* Queue.size(h.sends)).toBe(0);
      yield* fake.close;
    }).pipe(Effect.scoped, Effect.provide(testLayer)),
);

it.live(
  "Discord validates tokens, dedups, never posts a reply by itself and never retries a post",
  () =>
    Effect.gen(function* () {
      const fake = yield* FakeDiscord.make({ failFirstPosts: 1 });
      const apiLayer = DiscordApi.layer.pipe(
        Layer.provide(
          ConfigProvider.layer(
            ConfigProvider.fromUnknown({ [DiscordApi.API_URL_ENV]: fake.apiUrl }),
          ),
        ),
      );
      const h = yield* baseHarness(apiLayer, bot({ discord: true } as MatterBot["grants"]));
      const service = yield* Discord.make.pipe(Effect.provide(h.deps));

      yield* service.saveSettings(BOT, { allowlist: ["ada"], webhookUrl: null });
      yield* service.setToken(BOT, fake.token);
      yield* Queue.take(fake.connections);
      expect(yield* Queue.take(fake.identifies)).toMatchObject({ token: fake.token });
      expect(yield* Queue.take(fake.heartbeats)).not.toBeUndefined();
      expect(
        yield* fake.sendMessageCreate({
          id: "30",
          channel_id: "dmchan",
          content: "hello through the gateway",
          author: { id: "42", username: "ada", global_name: "Ada" },
          mentions: [],
        }),
      ).toBe(true);
      const gatewayDelivery = yield* Queue.take(h.sends);
      expect(gatewayDelivery.from).toMatchObject({
        kind: "discord",
        group: false,
        conversationId: "dmchan",
        senderId: "42",
        owner: false,
      });
      expect(gatewayDelivery.text).toContain("hello through the gateway");
      expect(yield* fake.requestReconnect).toBe(true);
      expect(yield* Queue.take(fake.connections)).toBe(2);
      expect(yield* Queue.take(fake.resumes)).toMatchObject({ session_id: "fake-session" });

      const inbound = {
        eventId: "message:21",
        messageId: "21",
        senderId: "42",
        senderUsername: "ada",
        senderTag: "ada",
        senderName: "Ada",
        senderIsBot: false,
        conversationId: "chan1",
        conversationLabel: "a direct message",
        text: "deploy it",
        replyToMessageId: "21",
        messageThreadId: null,
      };
      expect(yield* service.receive(BOT, inbound)).toBe(true);
      expect(yield* service.receive(BOT, inbound)).toBe(false);
      yield* service.drain();
      const delivered = yield* Queue.take(h.sends);
      expect(delivered.text).toContain(
        "From Ada on Discord · a direct message (conversation chan1)",
      );

      expect(delivered.text).toContain(
        'To answer, call matter_bot_discord_post with conversation "chan1"',
      );
      expect(yield* Queue.size(fake.posts)).toBe(0);

      // A failed post (the user's Send on a card) is reported, not retried: it may have gone out.
      expect((yield* Effect.flip(service.postAs(BOT, "chan1", "Deployed."))).reason).toBe(
        "upstream",
      );
      expect(yield* Queue.size(fake.posts)).toBe(0);
      yield* service.postAs(BOT, "chan1", "Deployed.");
      expect(yield* Queue.take(fake.posts)).toMatchObject({
        channelId: "chan1",
        content: "Deployed.",
      });
      yield* fake.close;
    }).pipe(Effect.scoped, Effect.provide(testLayer)),
);

it.effect(
  "routing keeps bot loops and ordinary guild chatter out, and confirms Telegram offsets",
  () =>
    Effect.sync(() => {
      const group = {
        update_id: 10,
        message: {
          message_id: 4,
          from: { id: 1, username: "ada", first_name: "Ada" },
          chat: { id: -5, type: "group", title: "Builds" },
          text: "hello @someone_else",
        },
      };
      const account = { id: "34", username: "scout_bot" };
      expect(telegramInbound(group, account)).toMatchObject({
        senderUsername: "ada",
        conversationId: "-5",
        group: true,
        addressed: false,
      });
      for (const extra of [
        { text: "@Scout_bot hello" },
        { reply_to_message: { from: { id: 34 } } },
      ]) {
        expect(
          telegramInbound({ ...group, message: { ...group.message, ...extra } }, account)
            ?.addressed,
        ).toBe(true);
      }
      expect(nextTelegramOffset([{ update_id: 8 }, { update_id: 10 }], 0)).toBe(11);

      expect(
        discordInbound(
          {
            id: "1",
            channel_id: "c",
            guild_id: "g",
            content: "ordinary chatter",
            author: { id: "u", username: "ada" },
          },
          "bot",
        ),
      ).toBeNull();
      expect(
        discordInbound(
          {
            id: "2",
            channel_id: "c",
            guild_id: "g",
            content: "<@bot> hi",
            mentions: [{ id: "bot" }],
            author: { id: "u", username: "ada" },
          },
          "bot",
        ),
      ).toMatchObject({ text: "hi" });
      expect(
        discordInbound(
          {
            id: "3",
            channel_id: "c",
            content: "loop",
            author: { id: "u", username: "other", bot: true },
          },
          "bot",
        ),
      ).toBeNull();
    }),
);
