import { describe, expect, it } from "@effect/vitest";
import {
  chunkMarkdown,
  mentionedUsers,
  parseSocketFrame,
  plainSlackText,
  routeSlackMessage,
  slackMessageWords,
  withoutAddress,
  type RouteContext,
  type SlackMessageEvent,
} from "./matterBotSlackRouting.ts";

const ctx = (over: Partial<RouteContext> = {}): RouteContext => ({
  botUserId: "UAPP",
  bots: [
    { id: "scout", handle: "scout" },
    { id: "echo", handle: "echo-two" },
  ],
  defaultBotId: null,
  threads: new Map(),
  listeners: new Map(),
  ...over,
});
const msg = (over: Partial<SlackMessageEvent>): SlackMessageEvent => ({
  type: "message",
  channel: "C1",
  user: "UADA",
  text: "hello",
  ts: "100.1",
  ...over,
});

describe("routeSlackMessage", () => {
  it("sends a DM to the bot it names, else the default, else the oldest bot, and answers in the DM", () => {
    const dm = msg({ channel: "D1", channel_type: "im" });
    expect(routeSlackMessage(dm, ctx())).toEqual({
      botId: "scout",
      replyThreadTs: null,
      followsThread: false,
    });
    expect(routeSlackMessage(dm, ctx({ defaultBotId: "echo" }))?.botId).toBe("echo");
    expect(routeSlackMessage({ ...dm, text: "@echo-two what's up" }, ctx())?.botId).toBe("echo");
    expect(routeSlackMessage({ ...dm, text: "echo-two: what's up" }, ctx())?.botId).toBe("echo");
    // A handle inside another word is not a mention.
    expect(routeSlackMessage({ ...dm, text: "mail@echo-twos.dev" }, ctx())?.botId).toBe("scout");
    expect(routeSlackMessage({ ...dm, thread_ts: "90.1" }, ctx())?.replyThreadTs).toBe("90.1");
  });

  it("answers an @mention of the app in a thread under it, naming a bot or falling back to the default", () => {
    const mention = msg({ type: "app_mention", text: "<@UAPP> @echo-two check the build" });
    expect(routeSlackMessage(mention, ctx())).toEqual({
      botId: "echo",
      replyThreadTs: "100.1",
      followsThread: true,
    });
    expect(
      routeSlackMessage({ ...mention, text: "<@UAPP> check" }, ctx({ defaultBotId: "echo" }))
        ?.botId,
    ).toBe("echo");
    expect(routeSlackMessage({ ...mention, thread_ts: "99.0" }, ctx())?.replyThreadTs).toBe("99.0");
  });

  it("keeps a thread with the bot answering it, and hears every message in a channel a bot listens in", () => {
    const followUp = msg({ text: "and the tests?", ts: "100.2", thread_ts: "100.1" });
    expect(routeSlackMessage(followUp, ctx())).toBeNull();
    expect(routeSlackMessage(followUp, ctx({ threads: new Map([["C1:100.1", "echo"]]) }))).toEqual({
      botId: "echo",
      replyThreadTs: "100.1",
      followsThread: true,
    });
    const top = msg({ text: "deploy is red" });
    expect(routeSlackMessage(top, ctx())).toBeNull();
    expect(routeSlackMessage(top, ctx({ listeners: new Map([["C1", "echo"]]) }))?.botId).toBe(
      "echo",
    );
    // A reply in someone else's thread in a listened channel isn't the bot's to answer.
    expect(routeSlackMessage(followUp, ctx({ listeners: new Map([["C1", "echo"]]) }))).toBeNull();
  });

  it("lets a mention's plain message copy pass, and never answers bots, itself or edits", () => {
    const ctxs = ctx({ listeners: new Map([["C1", "scout"]]) });
    expect(routeSlackMessage(msg({ text: "<@UAPP> hi" }), ctxs)).toBeNull();
    expect(routeSlackMessage(msg({ bot_id: "B1" }), ctxs)).toBeNull();
    expect(routeSlackMessage(msg({ user: "UAPP" }), ctxs)).toBeNull();
    expect(routeSlackMessage(msg({ subtype: "message_changed" }), ctxs)).toBeNull();
    expect(routeSlackMessage(msg({ subtype: "file_share" }), ctxs)?.botId).toBe("scout");
    expect(routeSlackMessage(msg({ channel_type: "im" }), ctx({ bots: [] }))).toBeNull();
  });
});

describe("Slack text", () => {
  it("reads Slack's markup as plain words", () => {
    expect(
      plainSlackText(
        "<@UAPP> ask <@UBOB|bob> in <#C2|ops> about <https://ci.test/1|run 1> &amp; <!here>",
        "UAPP",
      ),
    ).toBe("ask @bob in #ops about run 1 (https://ci.test/1) & @here");
    // Looked-up names win over Slack's bare ids.
    expect(plainSlackText("ping <@UANN>", "UAPP", new Map([["UANN", "Ann Lee"]]))).toBe(
      "ping @Ann Lee",
    );
    expect(mentionedUsers("<@UAPP> hi <@UANN> and <@UANN|ann>")).toEqual(["UAPP", "UANN"]);
    // The address that picked the bot is not part of what was said.
    expect(withoutAddress("Rex: what time?", "rex")).toBe("what time?");
    expect(withoutAddress("@rex what time?", "rex")).toBe("what time?");
    expect(withoutAddress("rexy: hi", "rex")).toBe("rexy: hi");
    expect(withoutAddress("ask @rex later", "rex")).toBe("ask @rex later");
    expect(withoutAddress("rex:", "rex")).toBe("rex:");
    expect(slackMessageWords("<@UAPP> rex: what time?", "UAPP", "rex")).toBe("what time?");
    // A teammate whose name reads like the handle is a mention, not the address.
    expect(
      slackMessageWords("<@UREX> can you check?", "UAPP", "rex", new Map([["UREX", "Rex"]])),
    ).toBe("@Rex can you check?");
  });

  it("splits a long reply at line breaks", () => {
    const text = `${"a".repeat(8)}\n\n${"b".repeat(8)}\n${"c".repeat(4)}`;
    expect(chunkMarkdown(text, 12)).toEqual(["a".repeat(8), "b".repeat(8), "c".repeat(4)]);
    expect(chunkMarkdown("x".repeat(25), 10)).toEqual([
      "x".repeat(10),
      "x".repeat(10),
      "x".repeat(5),
    ]);
  });

  it("parses Socket Mode frames", () => {
    expect(parseSocketFrame('{"type":"hello","connection_info":{"app_id":"A1"}}')).toEqual({
      kind: "hello",
      appId: "A1",
    });
    expect(parseSocketFrame('{"type":"disconnect","reason":"refresh_requested"}')).toEqual({
      kind: "disconnect",
      reason: "refresh_requested",
    });
    expect(
      parseSocketFrame(JSON.stringify({ envelope_id: "e1", type: "slash_commands", payload: {} })),
    ).toEqual({ kind: "envelope", envelopeId: "e1" });
    const event = { type: "app_mention", channel: "C1", user: "U1", text: "hi", ts: "1.2" };
    expect(
      parseSocketFrame(
        JSON.stringify({
          envelope_id: "e2",
          type: "events_api",
          payload: { event_id: "Ev1", event },
        }),
      ),
    ).toEqual({ kind: "envelope", envelopeId: "e2", event: { eventId: "Ev1", event } });
    expect(parseSocketFrame("nope")).toBeNull();
  });
});
