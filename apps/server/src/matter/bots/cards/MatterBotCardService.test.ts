import { expect, it } from "@effect/vitest";
import {
  matterBotMainThreadId,
  RunId,
  type MatterBot,
  type MatterBotCardActionRequest,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";
import { liveThreadShell } from "../../../mcp/McpToolAccess.testkit.ts";
import * as Threads from "../../../orchestration-v2/ThreadManagementService.ts";
import * as Sqlite from "../../../persistence/Sqlite.ts";
import * as IMessage from "../imessage/MatterBotIMessageService.ts";
import * as Bots from "../MatterBotService.ts";
import * as Slack from "../slack/MatterBotSlackService.ts";
import { MatterBotSlackError } from "../slack/SlackApi.ts";
import { createCardTables } from "./cardStore.ts";
import * as Cards from "./MatterBotCardService.ts";

const botId = "f548ad1a-13ff-4400-8fda-30c1a6ca63c3";
const threadId = matterBotMainThreadId(botId);
const bot = {
  id: botId,
  handle: "teal",
  name: "Teal",
  enabled: true,
  archivedAt: null,
  mainThreadId: threadId,
  grants: { messageBots: false, createBots: false, browser: false, delegate: false, slack: true },
} as unknown as MatterBot;

const harness = (options: {
  routine?: boolean;
  post?: () => Effect.Effect<unknown, MatterBotSlackError>;
  participants?: string[];
}) => {
  const receipts: Array<Pick<Threads.ThreadManagementSendInput, "messageId" | "text" | "mode">> =
    [];
  const posts: string[] = [];
  const runId = RunId.make("run-1");
  const layer = Cards.layer.pipe(
    Layer.provide(
      Layer.mergeAll(
        Layer.mock(Bots.MatterBotService)({ get: () => Effect.succeed(bot) }),
        Layer.mock(Threads.ThreadManagementService)({
          getThreadShell: (id) => Effect.succeed(liveThreadShell(id, { activeRunId: runId })),
          getThreadRecords: () =>
            Effect.succeed({
              runs: [
                {
                  id: runId,
                  userMessageId: options.routine ? "scheduled-task:abc:1" : "matter-bot:x:y",
                },
              ],
            } as never),
          sendToThread: (input) =>
            Effect.sync(() => {
              receipts.push({ messageId: input.messageId, text: input.text, mode: input.mode });
              return {} as never;
            }),
        }),
        Layer.mock(Slack.MatterBotSlackService)({
          postAs: (_, __, text) =>
            (options.post?.() ?? Effect.void).pipe(
              Effect.map(() => {
                posts.push(text);
                return { ts: "1.2", channel: "C1" };
              }),
            ),
        }),
        Layer.mock(IMessage.MatterBotIMessage)({
          bridge: {} as never,
          destination: () =>
            Effect.succeed({ participants: options.participants ?? [], chat: null } as never),
          send: (_, __, input) => Effect.sync(() => void posts.push(input.text)),
        }),
      ),
    ),
    Layer.provideMerge(Layer.effectDiscard(Effect.flatMap(SqlClient.SqlClient, createCardTables))),
    Layer.provideMerge(Sqlite.layerMemory),
  );
  return { layer, receipts, posts };
};

const draft = {
  kind: "message_draft" as const,
  payload: { channel: "slack" as const, conversation: "C1", where: "#general", text: "Hello" },
};
const request = (
  action: MatterBotCardActionRequest["action"],
  expectedRevision: number,
  extra: Partial<MatterBotCardActionRequest> = {},
): MatterBotCardActionRequest => ({
  action,
  expectedRevision,
  actionId: `act-${action}-${expectedRevision}-${extra.draft?.text?.length ?? 0}`,
  ...extra,
});

it.effect("sends the revision the user saw, once, and tells the bot", () => {
  const h = harness({});
  return Effect.gen(function* () {
    const cards = yield* Cards.MatterBotCardService;
    const card = yield* cards.create({ bot, threadId, content: draft, title: null });
    const edited = yield* cards.act(
      botId,
      card.id,
      request("edit", 1, { draft: { text: "Hello, team" } }),
      "viewer",
    );
    expect(edited.card).toMatchObject({ revision: 2, editedBy: "user", state: "open" });
    // The user still looking at revision 1 is told it changed, and nothing is sent.
    const stale = yield* cards.act(botId, card.id, request("send", 1), "viewer");
    expect(stale.outcome).toBe("conflict");
    expect(h.posts).toEqual([]);
    const sent = yield* cards.act(botId, card.id, request("send", 2), "viewer");
    expect(sent.card).toMatchObject({ state: "done", result: { externalId: "1.2", revision: 2 } });
    // A retried request answers with the card as it stands.
    const again = yield* cards.act(botId, card.id, request("send", 2), "viewer");
    expect(again.card.state).toBe("done");
    expect(h.posts).toEqual(["Hello, team"]);
    expect(h.receipts).toEqual([
      expect.objectContaining({
        messageId: `matter-card:${card.id}:2:send`,
        mode: "queue",
        text: expect.stringContaining("The user sent it in #general."),
      }),
    ]);
  }).pipe(Effect.provide(h.layer));
});

it.effect("never offers to send again when a send may have gone out", () => {
  const h = harness({ post: () => Effect.fail(new MatterBotSlackError({ reason: "upstream" })) });
  return Effect.gen(function* () {
    const cards = yield* Cards.MatterBotCardService;
    const card = yield* cards.create({ bot, threadId, content: draft, title: null });
    const failed = yield* cards.act(botId, card.id, request("send", 1), "viewer");
    expect(failed.card).toMatchObject({ state: "failed", result: { error: { uncertain: true } } });
    const retry = yield* cards
      .act(botId, card.id, { ...request("send", 1), actionId: "another-try" }, "viewer")
      .pipe(Effect.flip);
    expect(retry.reason).toBe("refused");
    expect(h.receipts[0]?.text).toContain("don't send it again");
  }).pipe(Effect.provide(h.layer));
});

it.effect("expires a routine's draft into one the user must reopen", () => {
  const h = harness({ routine: true });
  return Effect.gen(function* () {
    const cards = yield* Cards.MatterBotCardService;
    const card = yield* cards.create({ bot, threadId, content: draft, title: null });
    expect(card).toMatchObject({ origin: "routine", runId: "run-1" });
    yield* TestClock.adjust("25 hours");
    const [expired] = yield* cards.list(botId, { threadId });
    expect(expired?.state).toBe("expired");
    const send = yield* cards.act(botId, card.id, request("send", 1), "viewer").pipe(Effect.flip);
    expect(send.reason).toBe("refused");
    const reopened = yield* cards.act(botId, card.id, request("reopen", 1), "viewer");
    expect(reopened.card).toMatchObject({ state: "open", revision: 2, expiresAt: null });
    expect(h.posts).toEqual([]);
  }).pipe(Effect.provide(h.layer));
});

it.effect("sends no iMessage once its recipients differ from the draft's", () => {
  const h = harness({ participants: ["+15550100", "+15550111"] });
  return Effect.gen(function* () {
    const cards = yield* Cards.MatterBotCardService;
    const card = yield* cards.create({
      bot,
      threadId,
      content: {
        kind: "message_draft",
        payload: { channel: "imessage", handle: "+15550100", where: "+15550100", text: "Hi" },
      },
      title: null,
    });
    const sent = yield* cards.act(botId, card.id, request("send", 1), "viewer");
    expect(sent.card).toMatchObject({ state: "failed", result: { error: { uncertain: false } } });
    expect(h.posts).toEqual([]);
  }).pipe(Effect.provide(h.layer));
});
