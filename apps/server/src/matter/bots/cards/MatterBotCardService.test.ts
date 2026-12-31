import * as Stream from "effect/Stream";
import * as Invocation from "../../../mcp/McpInvocationContext.ts";
import * as Access from "../../../mcp/McpToolAccess.ts";
import * as CardHandlers from "../../../mcp/toolkits/matterBotCards/handlers.ts";
import {
  MatterBotCardsToolkit,
  MatterBotCardPosted,
} from "../../../mcp/toolkits/matterBotCards/tools.ts";
import { registerConnectorEffect } from "../../../mcp/toolkits/matterBotConnectors/handlers.ts";
import { ConnectorFailure } from "../connectors/connectorFailure.ts";
import * as Schema from "effect/Schema";
import { makeAccounts, pendingApproval } from "../connectors/accountRegistry.ts";
import { googleTools } from "../connectors/googleOAuthConnector.ts";
import { scopeTool, catalog } from "../connectors/lazyToolCatalog.ts";
import { MatterBotGmailService } from "../gmail/MatterBotGmailService.ts";
import { MatterBotCalendarService } from "../calendar/MatterBotCalendarService.ts";
import { expect, it } from "@effect/vitest";
import { EnvironmentId, RunId } from "@t3tools/contracts/baseSchemas";
import {
  MatterBotCardContent,
  matterBotCardActions,
  type MatterBotCardActionRequest,
} from "@t3tools/contracts/matterBotCards";
import { matterBotMainThreadId, type MatterBot } from "@t3tools/contracts/matterNativeBots";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";
import { liveThreadShell } from "../../../mcp/McpToolAccess.testkit.ts";
import * as Threads from "../../../orchestration-v2/ThreadManagementService.ts";
import * as Sqlite from "../../../persistence/Sqlite.ts";
import * as IMessage from "../imessage/MatterBotIMessageService.ts";
import * as Email from "../email/MatterBotEmailService.ts";
import * as Bots from "../MatterBotService.ts";
import * as Slack from "../slack/MatterBotSlackService.ts";
import { MatterBotSlackError } from "../slack/SlackApi.ts";
import { CardSendFailed } from "./cardActions.ts";
import { listRules, revokeRule, saveRule } from "./cardRules.ts";
import { createCardTables } from "./cardStore.ts";
import * as Cards from "./MatterBotCardService.ts";

const decodeChart = Schema.decodeSync(MatterBotCardContent);
const botId = "f548ad1a-13ff-4400-8fda-30c1a6ca63c3";
const threadId = matterBotMainThreadId(botId);
const bot = {
  id: botId,
  handle: "teal",
  name: "Teal",
  enabled: true,
  archivedAt: null,
  mainThreadId: threadId,
  grants: {
    messageBots: false,
    createBots: false,
    browser: false,
    delegate: false,
    slack: true,
    email: true,
  },
} as unknown as MatterBot;

const harness = (options: {
  bot?: () => MatterBot;
  inbox?: string;
  routine?: boolean;
  offline?: () => boolean;
  post?: () => Effect.Effect<unknown, MatterBotSlackError>;
  participants?: string[];
}) => {
  const receipts: Array<
    Pick<
      Threads.ThreadManagementSendInput,
      "messageId" | "text" | "mode" | "trigger" | "hiddenPrompt"
    >
  > = [];
  const posts: string[] = [];
  const forgotten: string[] = [];
  const restored: string[] = [];
  const runId = RunId.make("run-1");
  const layer = Cards.layer.pipe(
    Layer.provideMerge(
      Layer.mergeAll(
        Layer.mock(Bots.MatterBotService)({
          get: () => Effect.sync(() => options.bot?.() ?? bot),
          botForThread: () => Effect.succeed(bot),
          forgetMemoryLine: (_, item) =>
            Effect.sync(() => {
              forgotten.push(item.line);
              return item.line.includes("edited away") ? ("gone" as const) : ("forgotten" as const);
            }),
          restoreMemoryLine: (_, item) => Effect.sync(() => void restored.push(item.line)),
        }),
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
              if (options.offline?.()) throw new Error("offline");
              receipts.push({
                messageId: input.messageId,
                text: input.text,
                mode: input.mode,
                ...(input.hiddenPrompt ? { hiddenPrompt: true, trigger: input.trigger } : {}),
              });
              return {} as never;
            }),
        }),
        Layer.mock(Slack.MatterBotSlackService)({
          channelIdOf: (target) => Effect.succeed(target),
          postAs: (_, __, text) =>
            (options.post?.() ?? Effect.void).pipe(
              Effect.map(() => {
                posts.push(text);
                return { ts: "1.2", channel: "C1" };
              }),
            ),
        }),
        Layer.mock(Email.MatterBotEmailService)({
          status: () =>
            Effect.succeed({ inbox: { address: options.inbox ?? "teal@agentmail.to" } } as never),
          createPreparedDraft: (_, fields) =>
            Effect.sync(() => {
              posts.push(`email to ${[...(fields.to ?? []), ...(fields.bcc ?? [])].join(", ")}`);
              return { draftId: "d1" } as never;
            }),
          sendDraft: () => Effect.succeed({ message_id: "m1" } as never),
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
  return { layer, receipts, posts, forgotten, restored };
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

it.effect("persists chart series and rejects invalid plots before posting", () =>
  Effect.gen(function* () {
    const cards = yield* Cards.MatterBotCardService;
    const labels = ["Jan", "Feb"];
    for (const type of ["bar", "line", "area", "scatter", "pie", "donut"] as const) {
      const payload = {
        type,
        labels,
        series: [{ name: "Units", values: [4, 8] }],
        caption: "Monthly units",
      };
      const content = { kind: "chart" as const, payload };
      const card = yield* cards.create({ bot, threadId, content, title: "Sales" });
      expect(yield* cards.get(botId, card.id)).toMatchObject(content);
      expect(() => decodeChart({ ...content, payload: { ...payload, series: [] } })).toThrow();
      expect(() =>
        decodeChart({
          ...content,
          payload: { ...payload, series: [{ name: "Units", values: [4] }] },
        }),
      ).toThrow(/one value per label/);
    }
    expect(() =>
      decodeChart({
        kind: "chart",
        payload: {
          type: "pie",
          labels,
          series: [{ name: "Units", values: [-1, 5] }],
        },
      }),
    ).toThrow(/nonnegative/);
  }).pipe(Effect.provide(harness({}).layer)),
);

it.effect("a bot can't reword a confirm card whose Confirm does something", () =>
  Effect.gen(function* () {
    const cards = yield* Cards.MatterBotCardService;
    const content = {
      kind: "confirm" as const,
      payload: {
        body: "Every hour",
        confirmLabel: "Add automation",
        cancelLabel: "Not now",
        tone: "default" as const,
      },
    };
    const revise = (effect: boolean) =>
      Effect.gen(function* () {
        const card = yield* cards.create({
          bot,
          threadId,
          content,
          title: "Add the automation?",
          ...(effect ? { effect: { type: "routine_create", input: {} } } : {}),
        });
        return yield* cards.revise({
          bot,
          cardId: card.id,
          expectedRevision: 1,
          title: "Book lunch?",
          content,
        });
      });
    expect(yield* revise(false)).toMatchObject({ title: "Book lunch?" });
    expect(yield* revise(true).pipe(Effect.flip)).toMatchObject({ reason: "conflict" });
  }).pipe(Effect.provide(harness({}).layer)),
);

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
    yield* saveRule({
      botId,
      kind: "send_to",
      channel: "slack",
      recipient: "C1",
      threadTs: null,
      label: "#general",
      sourceCardId: "mbc_000000000000",
      createdBy: "viewer",
    });
    const card = yield* cards.create({ bot, threadId, content: draft, title: null });
    expect(card).toMatchObject({ origin: "routine", runId: "run-1" });
    // Nobody is there for a routine's card: even a rule in force never sends it.
    expect((yield* cards.sendByRule(botId, card.id)).state).toBe("open");
    yield* TestClock.adjust("25 hours");
    expect((yield* cards.sendByRule(botId, card.id)).state).toBe("expired");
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

it.effect("sends a bot's draft without a click only to the exact recipient a rule names", () => {
  const h = harness({});
  return Effect.gen(function* () {
    const cards = yield* Cards.MatterBotCardService;
    const to = (conversation: string) =>
      cards.create({
        bot,
        threadId,
        content: { kind: "message_draft", payload: { ...draft.payload, conversation } },
        title: null,
      });
    // The bot's own calls, even carrying a field that looks like a choice, save no rule.
    const first = yield* to("C1");
    yield* cards.revise({
      bot,
      cardId: first.id,
      expectedRevision: 1,
      content: { ...draft, payload: { ...draft.payload, alwaysAllow: true } as never },
    });
    expect((yield* cards.sendByRule(botId, first.id)).state).toBe("open");
    expect(yield* listRules(botId)).toEqual([]);

    // The user's Send with Always allow saves a rule for where it went.
    const sent = yield* cards.act(
      botId,
      first.id,
      request("send", 2, { alwaysAllow: true }),
      "viewer",
    );
    expect(sent.card.result?.savedRules).toEqual([
      expect.objectContaining({ kind: "send_to", label: "#general" }),
    ]);
    const [rule] = yield* listRules(botId);
    expect(rule).toMatchObject({ channel: "slack", recipient: "C1", sourceCardId: first.id });

    // A draft to another channel still waits for the user; one to C1 goes out, naming the rule.
    expect((yield* cards.sendByRule(botId, (yield* to("C2")).id)).state).toBe("open");
    const allowed = yield* cards.sendByRule(botId, (yield* to("C1")).id);
    expect(allowed).toMatchObject({
      state: "done",
      result: { action: "send", allowedBy: [{ id: rule!.id, label: "#general" }] },
    });

    // Revoked, the next draft to C1 waits again.
    yield* revokeRule(botId, rule!.id, "viewer");
    expect((yield* cards.sendByRule(botId, (yield* to("C1")).id)).state).toBe("open");
    expect(h.posts).toEqual(["Hello", "Hello"]);
  }).pipe(Effect.provide(h.layer));
});

it.effect("refuses an email edit its transport or this host can't send as shown", () => {
  const h = harness({});
  const email = (from: { kind: "gmail"; email: string } | { kind: "agentmail"; address: string }) =>
    ({
      kind: "email_draft",
      payload: { from, to: ["ada@example.org"], cc: [], subject: "Atlas", text: "Friday works." },
    }) as const;
  const file = { id: "a".repeat(64), name: "notes.pdf", contentType: "application/pdf", size: 10 };
  return Effect.gen(function* () {
    const cards = yield* Cards.MatterBotCardService;
    const gmail = yield* cards.create({
      bot,
      threadId,
      content: email({ kind: "gmail", email: "team@example.org" }),
      title: null,
    });
    const bcc = yield* cards
      .act(
        botId,
        gmail.id,
        request("edit", 1, { draft: { text: "Hi", bcc: ["b@example.org"] } }),
        "v",
      )
      .pipe(Effect.flip);
    expect(bcc.reason).toBe("refused");
    const agentmail = yield* cards.create({
      bot,
      threadId,
      content: email({ kind: "agentmail", address: "teal@agentmail.to" }),
      title: null,
    });
    // A file the host never received can't join the draft, so Send can't promise it.
    const unknown = yield* cards
      .act(
        botId,
        agentmail.id,
        request("edit", 1, { draft: { text: "Hi", attachments: [file] } }),
        "v",
      )
      .pipe(Effect.flip);
    expect(unknown.reason).toBe("refused");
    expect((yield* cards.get(botId, agentmail.id)).revision).toBe(1);
  }).pipe(Effect.provide(h.layer));
});

it.effect("a send rule covers an email only when it names every recipient, Bcc included", () => {
  const h = harness({});
  return Effect.gen(function* () {
    const cards = yield* Cards.MatterBotCardService;
    yield* saveRule({
      botId,
      kind: "send_to",
      channel: "agentmail",
      recipient: "Ada@example.org",
      threadTs: null,
      label: "ada@example.org",
      sourceCardId: "card-0",
      createdBy: "viewer",
    });
    const email = (bcc: string[]) =>
      cards.create({
        bot,
        threadId,
        content: {
          kind: "email_draft",
          payload: {
            from: { kind: "agentmail", address: "teal@agentmail.to" },
            to: ["ada@example.org"],
            cc: [],
            bcc,
            subject: "Atlas",
            text: "Friday works.",
          },
        },
        title: null,
      });
    // A Bcc the rule doesn't name keeps the draft waiting for the user.
    expect((yield* cards.sendByRule(botId, (yield* email(["eve@example.org"])).id)).state).toBe(
      "open",
    );
    expect(h.posts).toEqual([]);
    expect((yield* cards.sendByRule(botId, (yield* email([])).id)).state).toBe("done");
    expect(h.posts).toEqual(["email to ada@example.org"]);
  }).pipe(Effect.provide(h.layer));
});

it.effect("takes one time from the card, and tells the bot when the user picks no product", () => {
  const h = harness({});
  return Effect.gen(function* () {
    const cards = yield* Cards.MatterBotCardService;
    const slots = yield* cards.create({
      bot,
      threadId,
      content: {
        kind: "time_slots",
        payload: {
          timeZone: "America/Chicago",
          slots: [{ id: "tue", start: "2026-12-15T15:00:00Z", end: "2026-12-15T15:30:00Z" }],
        },
      },
      title: null,
    });
    const unknown = yield* cards
      .act(
        botId,
        slots.id,
        { ...request("submit", 1), actionId: "slot-unknown", ids: ["wed"] },
        "viewer",
      )
      .pipe(Effect.flip);
    expect(unknown.reason).toBe("refused");
    const picked = yield* cards.act(
      botId,
      slots.id,
      { ...request("submit", 1), actionId: "slot-picked", ids: ["tue"] },
      "viewer",
    );
    expect(picked.card).toMatchObject({ state: "done", result: { ids: ["tue"] } });
    expect(h.receipts[0]?.text).toContain(
      "picked tue: 2026-12-15T15:00:00Z to 2026-12-15T15:30:00Z (event time zone America/Chicago)",
    );

    const items = [
      { id: "a", name: "Kettle A" },
      { id: "b", name: "Kettle B" },
    ];
    const shown = yield* cards.create({
      bot,
      threadId,
      content: { kind: "product", payload: { items } },
      title: null,
    });
    yield* cards.act(
      botId,
      shown.id,
      { ...request("dismiss", 1), actionId: "shown-dismiss" },
      "viewer",
    );
    const asked = yield* cards.create({
      bot,
      threadId,
      content: { kind: "product", payload: { items, pickable: true } },
      title: null,
    });
    yield* cards.act(
      botId,
      asked.id,
      { ...request("dismiss", 1), actionId: "asked-dismiss" },
      "viewer",
    );
    expect(h.receipts.map((r) => r.messageId)).toEqual([
      `matter-card:${slots.id}:1:submit`,
      `matter-card:${asked.id}:1:dismiss`,
    ]);
    expect(h.receipts[1]?.text).toContain("The user picked none of these.");

    const places = yield* cards.create({
      bot,
      threadId,
      content: {
        kind: "places",
        payload: {
          pickable: true,
          items: [
            { id: "owamni", name: "Owamni" },
            { id: "spoon", name: "Spoon and Stable" },
          ],
        },
      },
      title: null,
    });
    const placePicked = yield* cards.act(
      botId,
      places.id,
      { ...request("submit", 1), actionId: "place-picked", ids: ["spoon"] },
      "viewer",
    );
    expect(placePicked.card).toMatchObject({ state: "done", result: { ids: ["spoon"] } });
    expect(h.receipts[2]?.text).toContain("Spoon and Stable");
  }).pipe(Effect.provide(h.layer));
});

it.effect("a learned card keeps, forgets and undoes its lines without telling the bot", () => {
  // A routine is running when the host posts: its card is still the user's, and never expires.
  const h = harness({ routine: true });
  const line = (id: string, text: string) =>
    ({ id, path: "MEMORY.md", part: 2, line: text, state: "open" }) as const;
  return Effect.gen(function* () {
    const cards = yield* Cards.MatterBotCardService;
    const card = yield* cards.create({
      bot,
      threadId,
      hostRunId: "run-upkeep",
      title: null,
      content: {
        kind: "learned",
        payload: {
          items: [
            line("l1", "- Sam prefers Slack"),
            line("l2", "- Acme renews in March"),
            line("l3", "- edited away"),
          ],
        },
      },
    });
    expect(card).toMatchObject({ origin: "chat", expiresAt: null, runId: "run-upkeep" });
    const forgot = yield* cards.act(botId, card.id, request("forget", 1, { ids: ["l1"] }), "v");
    expect(forgot.card).toMatchObject({ state: "open", revision: 2 });
    expect(h.forgotten).toEqual(["- Sam prefers Slack"]);
    const gone = yield* cards.act(botId, card.id, request("forget", 2, { ids: ["l3"] }), "v");
    // Keep with no ids keeps every line still open.
    const kept = yield* cards.act(botId, card.id, request("keep", 3), "v");
    expect(gone.card.kind === "learned" && gone.card.payload.items[2]?.state).toBe("gone");
    expect(kept.card).toMatchObject({ state: "done", revision: 4 });
    expect(kept.card.kind === "learned" && kept.card.payload.items.map((i) => i.state)).toEqual([
      "forgotten",
      "kept",
      "gone",
    ]);
    const twice = yield* cards
      .act(botId, card.id, { ...request("forget", 4, { ids: ["l2"] }), actionId: "again-1" }, "v")
      .pipe(Effect.flip);
    expect(twice.reason).toBe("refused");
    // A decided card can still be taken back: the forgotten line returns and the card reopens.
    const undone = yield* cards.act(botId, card.id, request("undo", 4, { ids: ["l1"] }), "v");
    expect(h.restored).toEqual(["- Sam prefers Slack"]);
    expect(undone.card).toMatchObject({ state: "open", revision: 5 });
    expect(undone.card.kind === "learned" && undone.card.payload.items[0]?.state).toBe("open");
    expect(h.receipts).toEqual([]);
  }).pipe(Effect.provide(h.layer));
});

it.effect("adds a bound event only on Add, once, and never offers it again when unsure", () => {
  const h = harness({});
  const added: string[] = [];
  const event = {
    kind: "event" as const,
    payload: {
      start: "2026-12-16T15:00:00Z",
      end: "2026-12-16T15:30:00Z",
      timeZone: "America/New_York",
      attendees: ["sam@example.test"],
      calendar: { id: "google:me@example.test", label: "me@example.test" },
    },
  };
  const effect = { type: "calendar_add", input: { calendarId: "google:me@example.test" } };
  return Effect.gen(function* () {
    const cards = yield* Cards.MatterBotCardService;
    let fail = false;
    yield* cards.registerEffect("calendar_add", (_raw, card) =>
      fail
        ? Effect.fail(new CardSendFailed({ message: "No answer.", uncertain: true }))
        : Effect.sync(() => {
            added.push(card.title ?? "");
            return '{"id":"evt1","url":"https://calendar.google.com/event?eid=evt1"}';
          }),
    );
    const card = yield* cards.create({ bot, threadId, content: event, title: "Sync", effect });
    const done = yield* cards.act(botId, card.id, request("add", 1), "viewer");
    expect(done.card).toMatchObject({
      state: "done",
      result: {
        action: "add",
        externalId: "evt1",
        url: "https://calendar.google.com/event?eid=evt1",
      },
    });
    yield* cards.act(botId, card.id, request("add", 1), "viewer");
    expect(added).toEqual(["Sync"]);
    expect(h.receipts[0]?.text).toContain("added the event to me@example.test, which invites");

    fail = true;
    const unsure = yield* cards.create({ bot, threadId, content: event, title: "Sync", effect });
    const failed = yield* cards.act(
      botId,
      unsure.id,
      { ...request("add", 1), actionId: "act-add-unsure" },
      "viewer",
    );
    expect(failed.card).toMatchObject({ state: "failed", result: { error: { uncertain: true } } });
    expect(matterBotCardActions(failed.card)).toEqual(["dismiss"]);
  }).pipe(Effect.provide(h.layer));
});

it.effect("resumes only the matching connect card with one hidden follow-up", () => {
  const h = harness({});
  return Effect.gen(function* () {
    const cards = yield* Cards.MatterBotCardService;
    const card = yield* cards.create({
      bot,
      threadId,
      content: { kind: "connect", payload: { server: "MailBox", reason: "read mail" } },
      title: null,
    });
    yield* cards.settleConnect(botId, "other", "unrelated");
    expect(h.receipts).toEqual([]);
    yield* cards.settleConnect(botId, "mailbox", "ready");
    yield* cards.settleConnect(botId, "mailbox", "ready");
    expect(h.receipts).toHaveLength(1);
    expect(h.receipts[0]).toMatchObject({
      hiddenPrompt: true,
      trigger: "follow_up",
      mode: "queue",
    });
    expect(h.receipts[0]?.text).toContain("MailBox");
    expect((yield* cards.get(botId, card.id)).state).toBe("done");
  }).pipe(Effect.provide(h.layer));
});

it.effect(
  "expires an unattended connect and approval at settlement and retries undelivered continuations",
  () => {
    let offline = true;
    const h = harness({ routine: true, offline: () => offline });
    return Effect.gen(function* () {
      const cards = yield* Cards.MatterBotCardService;
      const sql = yield* SqlClient.SqlClient;
      const connect = yield* cards.create({
        bot,
        threadId,
        title: null,
        content: { kind: "connect", payload: { server: "mail", reason: "read" } },
      });
      const confirm = yield* cards.create({
        bot,
        threadId,
        title: null,
        content: {
          kind: "confirm",
          payload: {
            body: "approve",
            tone: "danger",
            confirmLabel: "Allow once",
            cancelLabel: "Deny",
            alwaysLabel: "Always allow",
          },
        },
        effect: { type: "connector", input: {} },
      });
      const mail = yield* cards.create({ bot, threadId, title: null, content: draft });
      yield* cards.act(botId, mail.id, request("discard", 1), "viewer");
      expect(yield* sql`SELECT id FROM matter_bot_card_outbox`).toHaveLength(1);
      offline = false;
      yield* TestClock.adjust("30 seconds");
      expect(h.receipts).toHaveLength(1);
      expect(yield* sql`SELECT id FROM matter_bot_card_outbox`).toHaveLength(0);
      yield* TestClock.adjust("23 hours");
      expect((yield* cards.get(botId, confirm.id)).state).toBe("open");
      expect((yield* cards.get(botId, connect.id)).state).toBe("open");
      yield* TestClock.adjust("1 hour");
      yield* cards.settleConnect(botId, "mail", "connected");
      expect((yield* cards.get(botId, connect.id)).state).toBe("expired");
      expect(
        yield* Effect.isFailure(cards.act(botId, confirm.id, request("confirm", 1), "viewer")),
      ).toBe(true);
      expect(h.receipts).toHaveLength(1);
    }).pipe(Effect.provide(h.layer));
  },
);
const decodeApproval = Schema.decodeUnknownEffect(pendingApproval);

it.effect(
  "settles a confirmed executor call exactly once, including tool and transport errors",
  () => {
    const h = harness({});
    return Effect.gen(function* () {
      const cards = yield* Cards.MatterBotCardService;
      const gate = yield* cards.gate;
      const entry = scopeTool("executor", { name: "execute", mode: "ask", readOnly: false });
      const entries = [entry];
      const run = "run-1";
      const calls: unknown[] = [];
      yield* registerConnectorEffect(() =>
        Effect.succeed({
          ...catalog(entries),
          entries,
          binding: () => "v1",
          execute: (_entry, args) =>
            Effect.gen(function* () {
              calls.push(args);
              if (args.code === "offline")
                return yield* new ConnectorFailure({
                  message: "The server disconnected.",
                  uncertain: true,
                });
              if (args.code === "invalid")
                return {
                  isError: true,
                  content: [
                    {
                      type: "text",
                      text: JSON.stringify({
                        error: "Fetch failed. Authorization: Bearer private\nstack trace",
                      }),
                    },
                  ],
                };
              return { content: [{ type: "text", text: "Light snow" }] };
            }),
        }),
      );
      for (const [code, reason] of [
        ["valid", null],
        ["invalid", "Fetch failed. [redacted]"],
        ["offline", "The server disconnected."],
      ] as const) {
        const args = { code };
        const call = { bot: botId, entry, run, args, binding: "v1", outside: false };
        const key = gate.occurrence(threadId, "attempt", run, entry.id, args);
        const pending = yield* decodeApproval(
          yield* gate.execute(call, key, Effect.die("not approved"), () =>
            cards.create({
              bot,
              threadId,
              expectedRunId: run,
              title: null,
              content: {
                kind: "confirm",
                payload: {
                  body: "Approve",
                  tone: "danger",
                  confirmLabel: "Allow once",
                  alwaysLabel: "Always allow",
                  cancelLabel: "Deny",
                },
              },
              effect: { type: "connector", input: { id: entry.id, key, binding: "v1", run, args } },
            }),
          ),
        );
        const id = pending.matterCard.cardId;
        const open = yield* cards.get(botId, id);
        const action = request("confirm", 1, { actionId: "confirm-" + code });
        const { card } = yield* cards.act(botId, id, action, "owner");
        expect(card.state).toBe(reason ? "failed" : "done");
        expect(Date.parse(card.updatedAt)).toBeGreaterThan(Date.parse(open.updatedAt) + 1);
        expect(card.result?.error?.message ?? null).toBe(reason);
        expect(h.receipts.at(-1)?.text).toContain(reason ?? "Light snow");
        expect(h.receipts.at(-1)?.text).not.toContain("private");
        expect((yield* cards.act(botId, id, action, "owner")).card).toEqual(card);
      }
      expect(calls).toEqual([{ code: "valid" }, { code: "invalid" }, { code: "offline" }]);
      expect(h.receipts).toHaveLength(3);
    }).pipe(Effect.provide(h.layer));
  },
);

it.effect(
  "routes OAuth mail and calendar calls through one gate, executing only the approved revision",
  () => {
    const h = harness({});
    const email = "work@example.org";
    const entries = (["gmail", "calendar"] as const).flatMap((service) =>
      googleTools({ service, access: "write" }).map((tool) =>
        scopeTool(
          "Google/" + service + "/" + email + "/1",
          tool.name === "gmail_send_email"
            ? { ...tool, mode: "allow" }
            : tool.name === "calendar_list_events"
              ? { ...tool, mode: "ask" }
              : tool,
        ),
      ),
    );
    const calls: string[] = [];
    const runId = RunId.make("run-1");
    let attempt = "first";
    return Effect.gen(function* () {
      const cards = yield* Cards.MatterBotCardService;
      const accounts = yield* makeAccounts(() =>
        Effect.succeed({
          ...catalog(entries),
          entries,
          binding: (entry) => entry.id,
          execute: (entry, args) =>
            Effect.sync(() => {
              calls.push(entry.name);
              if (entry.name === "gmail_search_messages")
                return {
                  messages: [
                    { threadId: "a", internalDate: "1000", labelIds: [], payload: { headers: [] } },
                  ],
                  nextOffset: null,
                };
              if (entry.name === "calendar_list_events") return { items: [] };
              if (entry.name === "gmail_send_email") expect(args.text).toBe("Edited");
              return { id: "created" };
            }),
        }),
      ).pipe(
        Effect.provide(
          Layer.mergeAll(
            Layer.mock(MatterBotGmailService)({ accounts: () => Effect.succeed({ accounts: [] }) }),
            Layer.mock(MatterBotCalendarService)({ accounts: () => Effect.succeed([]) }),
            Layer.mock(Threads.ThreadManagementService)({
              getThreadShell: (id) => Effect.succeed(liveThreadShell(id, { activeRunId: runId })),
              getThreadRecords: () =>
                Effect.succeed({
                  runs: [
                    { id: runId, userMessageId: "matter-bot:hello", activeAttemptId: attempt },
                  ],
                } as never),
            }),
          ),
        ),
      );
      const { mailbox, calendars } = yield* accounts.accounts(bot);
      expect(mailbox).toEqual([{ email, mode: "send" }]);
      const calendarId = calendars[0]!.id;
      const text = "Hello";
      const to = "ada@example.org";
      const send = accounts.call(
        bot,
        threadId,
        { op: "gmail_send_email", email, to, subject: "Test", text },
        {
          title: null,
          reviewOnly: true,
          content: {
            kind: "email_draft",
            payload: { from: { kind: "gmail", email }, to: [to], cc: [], subject: "Test", text },
          },
        },
      );
      const draft = yield* decodeApproval(yield* send);
      const id = draft.matterCard.cardId;
      expect(calls).toEqual([]);
      expect((yield* cards.get(botId, id)).state).toBe("open");
      const search = yield* accounts.call(bot, threadId, {
        op: "gmail_search_messages",
        email,
        offset: 0,
        query: "hey",
      });
      expect(search).toMatchObject({ results: [{ threadId: "thread-f:a" }] });
      const list = accounts.call(bot, threadId, {
        op: "calendar_list_events",
        ids: [calendarId],
        from: 0,
        to: 10000,
      });
      const approval = yield* decodeApproval(yield* list);
      expect(calls).toEqual(["gmail_search_messages"]);
      attempt = "retry";
      expect(yield* list).toEqual(approval);
      const confirm = yield* cards.get(botId, approval.matterCard.cardId);
      expect(confirm.runId).toBe(runId);
      expect(confirm.payload).toMatchObject({ alwaysLabel: "Always allow" });
      yield* cards.act(botId, confirm.id, request("confirm", 1, { alwaysAllow: true }), "owner");
      expect(calls.at(-1)).toBe("calendar_list_events");
      expect(calls).toHaveLength(2);
      yield* cards.act(botId, id, request("edit", 1, { draft: { text: "Edited" } }), "owner");
      const sent = yield* cards.act(botId, id, request("send", 2), "owner");
      expect(sent.card.state).toBe("done");
      attempt = "replay";
      expect(yield* send).toEqual({ status: "sent" });
      const event = {
        start: "2027-01-01T00:00:00.000Z",
        end: "2027-01-01T01:00:00.000Z",
        timeZone: "UTC",
        attendees: [],
      };
      const booking = yield* decodeApproval(
        yield* accounts.call(
          bot,
          threadId,
          { op: "calendar_create_event", title: "Meeting", calendarId, ...event },
          {
            title: "Meeting",
            content: {
              kind: "event",
              payload: { ...event, calendar: { id: calendarId, label: email } },
            },
          },
        ),
      );
      expect(calls).toHaveLength(3);
      const added = yield* cards.act(botId, booking.matterCard.cardId, request("add", 1), "owner");
      expect(added.card.result?.externalId).toBe("created");
      expect(calls).toEqual([
        "gmail_search_messages",
        "calendar_list_events",
        "gmail_send_email",
        "calendar_create_event",
      ]);

      // A mailbox that only takes drafts: the card never sends, and Save makes the one draft.
      const saveOnly = yield* decodeApproval(
        yield* accounts.call(
          bot,
          threadId,
          { op: "gmail_create_draft", email, to, subject: "Later", text },
          {
            title: null,
            reviewOnly: true,
            content: {
              kind: "email_draft",
              payload: { from: { kind: "gmail", email }, to: [to], cc: [], subject: "Later", text },
            },
          },
        ),
      );
      const saveOnlyId = saveOnly.matterCard.cardId;
      const refused = yield* Effect.result(
        cards.act(
          botId,
          saveOnlyId,
          { ...request("send", 1), actionId: "act-send-save-only" },
          "owner",
        ),
      );
      expect(refused._tag).toBe("Failure");
      expect((yield* cards.get(botId, saveOnlyId)).state).toBe("open");
      expect(calls).toHaveLength(4);
      const save = cards.act(
        botId,
        saveOnlyId,
        { ...request("save_draft", 1), actionId: "act-save-only" },
        "owner",
      );
      expect((yield* save).card.state).toBe("done");
      yield* save;
      expect(calls.slice(4)).toEqual(["gmail_create_draft"]);
    }).pipe(Effect.provide(h.layer));
  },
);

it.effect(
  "routes Gmail operations per capability between direct Google OAuth and legacy Gmail grants",
  () => {
    const h = harness({});
    const runId = RunId.make("run-1");
    const email = "owner@example.com";
    const googleServer = "Google/gmail/" + email + "/sub-readonly";
    const readOnlyEntries = [
      scopeTool(googleServer, { name: "gmail_search_messages", readOnly: true, mode: "allow" }),
      scopeTool(googleServer, { name: "gmail_read_thread", readOnly: true, mode: "allow" }),
    ];
    const sendEntries = [
      ...readOnlyEntries,
      scopeTool(googleServer, { name: "gmail_send_email", readOnly: false, mode: "ask" }),
    ];
    return Effect.gen(function* () {
      const cards = yield* Cards.MatterBotCardService;
      const legacyCalls: string[] = [];
      const oauthCalls: string[] = [];
      let attempt = "attempt-merge-1";
      const makeRegistryFor = (
        entries: typeof readOnlyEntries,
        legacyMode: "read" | "draft" | "send",
      ) =>
        makeAccounts(() =>
          Effect.succeed({
            ...catalog(entries),
            entries,
            binding: (entry) => entry.id,
            execute: (entry) =>
              Effect.sync(() => {
                oauthCalls.push(entry.name);
                if (entry.name === "gmail_search_messages") {
                  return {
                    messages: [
                      {
                        threadId: "oauth-thread-1",
                        internalDate: "1000",
                        labelIds: [],
                        payload: { headers: [{ name: "Subject", value: "OAuth search hit" }] },
                      },
                    ],
                    nextOffset: null,
                  };
                }
                if (entry.name === "gmail_read_thread") {
                  return {
                    id: "oauth-thread-1",
                    messages: [
                      {
                        id: "msg-1",
                        internalDate: "1000",
                        payload: {
                          headers: [
                            { name: "Subject", value: "OAuth search hit" },
                            { name: "From", value: "ada@example.org" },
                            { name: "To", value: email },
                          ],
                          body: { data: Buffer.from("Hello from OAuth").toString("base64url") },
                        },
                      },
                    ],
                  };
                }
                return { id: "oauth-sent" };
              }),
          }),
        ).pipe(
          Effect.provide(
            Layer.mergeAll(
              Layer.mock(MatterBotGmailService)({
                accounts: () => Effect.succeed({ accounts: [{ email, mode: legacyMode }] }),
                accountKey: () => Effect.succeed("claude-code-gmail"),
                search: (_botId, input) =>
                  Effect.sync(() => {
                    const target = input.email ?? email;
                    legacyCalls.push(`search:${target}`);
                    return { email: target, results: [], nextOffset: null };
                  }),
                send: (_botId, input) =>
                  Effect.sync(() => {
                    legacyCalls.push(`send:${input.email}->${input.to}`);
                    return { status: "sent" as const };
                  }),
              }),
              Layer.mock(MatterBotCalendarService)({ accounts: () => Effect.succeed([]) }),
              Layer.mock(Threads.ThreadManagementService)({
                getThreadShell: (id) => Effect.succeed(liveThreadShell(id, { activeRunId: runId })),
                getThreadRecords: () =>
                  Effect.succeed({
                    runs: [
                      {
                        id: runId,
                        userMessageId: "matter-bot:hello",
                        activeAttemptId: attempt,
                      },
                    ],
                  } as never),
              }),
            ),
          ),
        );

      // Legacy send + Google OAuth read: mailbox reports "send", search/read use OAuth, send uses legacy.
      const hybrid = yield* makeRegistryFor(readOnlyEntries, "send");
      expect((yield* hybrid.accounts(bot)).mailbox).toEqual([{ email, mode: "send" }]);

      const searched = yield* hybrid.call(bot, threadId, {
        op: "gmail_search_messages",
        email: "Owner@Example.com",
        query: "subject:OAuth",
        offset: 0,
      });
      expect(searched).toMatchObject({
        results: [{ threadId: "thread-f:oauth-thread-1", subject: "OAuth search hit" }],
      });
      expect(oauthCalls).toEqual(["gmail_search_messages"]);
      expect(legacyCalls).toEqual([]);

      const thread = yield* hybrid.call(bot, threadId, {
        op: "gmail_read_thread",
        email,
        threadId: "thread-f:oauth-thread-1",
      });
      expect(thread).toMatchObject({ subject: "OAuth search hit" });
      expect(oauthCalls).toEqual(["gmail_search_messages", "gmail_read_thread"]);

      const approval = yield* decodeApproval(
        yield* hybrid.call(
          bot,
          threadId,
          { op: "gmail_send_email", email, to: "ada@example.org", subject: "Hi", text: "Body" },
          {
            title: null,
            reviewOnly: true,
            content: {
              kind: "email_draft",
              payload: {
                from: { kind: "gmail", email },
                to: ["ada@example.org"],
                cc: [],
                subject: "Hi",
                text: "Body",
              },
            },
          },
        ),
      );
      const sent = yield* cards.act(botId, approval.matterCard.cardId, request("send", 1), "owner");
      expect(sent.card.state).toBe("done");
      expect(legacyCalls).toEqual([`send:${email}->ada@example.org`]);
      expect(oauthCalls).toEqual(["gmail_search_messages", "gmail_read_thread"]);

      // Legacy read + Google OAuth send: both search and send use Google OAuth.
      oauthCalls.length = 0;
      legacyCalls.length = 0;
      attempt = "attempt-merge-2";
      const upgraded = yield* makeRegistryFor(sendEntries, "read");
      expect((yield* upgraded.accounts(bot)).mailbox).toEqual([{ email, mode: "send" }]);

      yield* upgraded.call(bot, threadId, {
        op: "gmail_search_messages",
        email,
        query: "hello",
        offset: 0,
      });
      const oauthApproval = yield* decodeApproval(
        yield* upgraded.call(
          bot,
          threadId,
          { op: "gmail_send_email", email, to: "ada@example.org", subject: "Hi 2", text: "Body 2" },
          {
            title: null,
            reviewOnly: true,
            content: {
              kind: "email_draft",
              payload: {
                from: { kind: "gmail", email },
                to: ["ada@example.org"],
                cc: [],
                subject: "Hi 2",
                text: "Body 2",
              },
            },
          },
        ),
      );
      const oauthSent = yield* cards.act(
        botId,
        oauthApproval.matterCard.cardId,
        request("send", 1, { actionId: "act-send-oauth-1" }),
        "owner",
      );
      expect(oauthSent.card.state).toBe("done");
      expect(oauthCalls).toEqual(["gmail_search_messages", "gmail_send_email"]);
      expect(legacyCalls).toEqual([]);
    }).pipe(Effect.provide(h.layer));
  },
);

it.effect(
  "posts coffee, forecast and product cards on the first call and rejects empty shells",
  () => {
    const layer = Access.HandlersLayer.layer(CardHandlers.layer).pipe(
      Layer.provideMerge(harness({}).layer),
      Layer.provideMerge(
        Layer.succeed(Invocation.McpInvocationContext, {
          environmentId: EnvironmentId.make("host"),
          capabilities: new Set(["orchestration"] as const),
          issuedAt: 0,
          requestNamespace: "test",
          client: undefined,
          thread: {
            threadId,
            providerSessionId: "session",
            providerInstanceId: ProviderInstanceId.make("codex"),
          },
        }),
      ),
    );
    return Effect.gen(function* () {
      const tools = yield* MatterBotCardsToolkit;
      const cards = yield* Cards.MatterBotCardService;
      const call = (args: Schema.Json) =>
        tools.handle("matter_bot_show", args).pipe(
          Stream.unwrap,
          Stream.runCollect,
          Effect.map((parts) => parts.at(-1)?.result),
        );
      const show = (args: Schema.Json) =>
        call(args).pipe(
          Effect.flatMap(Schema.decodeUnknownEffect(MatterBotCardPosted)),
          Effect.flatMap(({ matterCard }) => cards.get(botId, matterCard.cardId)),
        );
      const coffee = { name: "Bean House" };
      const coffeeCards = [];
      for (const args of [
        { places: [coffee] },
        { card: { kind: "places", payload: { places: [coffee] } } },
        { card: { kind: "places", payload: { items: [coffee] } } },
        { card: { kind: "places", payload: { items: [{ ...coffee, hours: "Mon–Fri 7am–5pm" }] } } },
        {
          card: {
            kind: "places",
            payload: { items: [{ ...coffee, hours: [{ hours: "7am–5pm" }] }] },
          },
        },
      ] as const) {
        const result = yield* show(args);
        coffeeCards.push(result);
        expect(result.kind).toBe("places");
        expect(result.payload).toMatchObject({
          items: [{ name: "Bean House", id: "bean-house" }],
        });
      }
      expect(coffeeCards.at(-2)?.payload).toMatchObject({
        items: [{ hours: [{ days: "Mon–Fri", hours: "7am–5pm" }] }],
      });
      expect(coffeeCards.at(-1)?.payload).toMatchObject({
        items: [{ hours: [{ days: "Hours", hours: "7am–5pm" }] }],
      });
      const link = "https://example.org";
      const places = yield* show({
        card: {
          kind: "places",
          places: [
            { title: "Bean", open: true, link, photo: link, hours: ["Sat 8–2"] },
            { name: "Bean" },
          ],
        },
      });
      expect(places.payload).toMatchObject({
        items: [
          {
            id: "bean",
            openNow: true,
            website: link,
            imageUrl: link,
            hours: [{ days: "Sat", hours: "8–2" }],
          },
          { id: "bean-2" },
        ],
      });
      const product = yield* show({
        card: { kind: "products", payload: { items: [{ title: "Mug", link, image: link }] } },
      });
      expect(product).toMatchObject({
        kind: "product",
        payload: { items: [{ id: "mug", name: "Mug", url: link, imageUrl: link }] },
      });
      const weather = { place: "Oslo", unit: "f" };
      const current = yield* show({
        card: {
          kind: "weather",
          payload: {
            ...weather,
            current: {
              temperature: "35",
              summary: "Light snow",
              feels_like: "30",
              humidity: "50%",
              wind: "4 mph",
            },
            forecast: [{ label: "Tue", condition: "snow", high: "36", low: "20" }],
          },
        },
      });
      expect(current.payload).toMatchObject({
        now: {
          temp: 35,
          condition: "snow",
          feelsLike: 30,
          summary: "Light snow",
          humidity: 50,
          wind: "4 mph",
        },
        forecast: [{ high: 36, low: 20 }],
      });
      const singleBoundWeather = yield* show({
        card: {
          kind: "weather",
          payload: {
            place: "Minneapolis, MN",
            unit: "F",
            high: null,
            low: 24,
            now: { temp: 30, condition: "mostly_cloudy", feelsLike: null },
            forecast: [
              { label: "Tonight", low: 24, condition: "mostly_cloudy" },
              {
                label: "Late Night",
                high: null,
                low: "22",
                condition: "mostly_cloudy",
                precipChance: "15%",
              },
              { label: "Mon", high: 39, low: null, condition: "mostly_clear" },
            ],
          },
        },
      });
      expect(singleBoundWeather.payload).toEqual({
        place: "Minneapolis, MN",
        unit: "f",
        low: 24,
        now: { temp: 30, condition: "cloudy" },
        forecast: [
          { label: "Tonight", low: 24, condition: "cloudy" },
          { label: "Late Night", low: 22, condition: "cloudy", precipChance: 15 },
          { label: "Mon", high: 39, condition: "clear" },
        ],
      });
      const shownChart = yield* show({
        card: {
          kind: "plot",
          payload: {
            chartType: "line",
            subtitle: "Quarterly",
            series: [
              {
                name: "Revenue",
                data: [
                  { x: "Q1", y: 12 },
                  { x: "Q2", y: 18 },
                ],
              },
            ],
          },
        },
      });
      expect(shownChart).toMatchObject({
        kind: "plot",
        payload: {
          type: "line",
          caption: "Quarterly",
          labels: ["Q1", "Q2"],
          series: [{ name: "Revenue", values: [12, 18] }],
        },
      });
      const renderedPlot = yield* tools
        .handle("matter_bot_render_plot", {
          title: "Sales",
          type: "bar",
          labels: ["Jan", "Feb"],
          series: [{ name: "Units", values: [4, 8] }],
          caption: "Unit volume",
        })
        .pipe(
          Stream.unwrap,
          Stream.runCollect,
          Effect.map((parts) => parts.at(-1)?.result),
          Effect.flatMap(Schema.decodeUnknownEffect(MatterBotCardPosted)),
          Effect.flatMap(({ matterCard }) => cards.get(botId, matterCard.cardId)),
        );
      expect(renderedPlot).toMatchObject({
        kind: "chart",
        title: "Sales",
        payload: {
          type: "bar",
          labels: ["Jan", "Feb"],
          series: [{ name: "Units", values: [4, 8] }],
          caption: "Unit volume",
        },
      });
      const invalidPlot = yield* tools
        .handle("matter_bot_render_plot", {
          type: "pie",
          labels: ["A", "B"],
          series: [{ name: "Bad", values: [-1, 2] }],
        })
        .pipe(
          Stream.unwrap,
          Stream.runCollect,
          Effect.map((parts) => parts.at(-1)?.result),
        );
      expect(invalidPlot).toMatchObject({ code: "invalid_request" });
      for (const card of [
        { kind: "weather", payload: weather },
        { kind: "weather", payload: { ...weather, current: { humidity: 30 } } },
        { kind: "places", payload: { items: [] } },
        { kind: "products", payload: { items: [] } },
        { kind: "chart", payload: { type: "bar", labels: ["A"], series: [] } },
      ] as const) {
        expect(yield* call({ card })).toMatchObject({ code: "invalid_request" });
      }
    }).pipe(Effect.provide(layer));
  },
);

it("requires visible content on result cards, including a forecast or current conditions", () => {
  const decode = Schema.decodeUnknownSync(MatterBotCardContent);
  for (const [kind, payload, detail] of [
    [
      "weather",
      { place: "Twin Cities", unit: "f", high: 22, low: 10, forecast: [] },
      { forecast: [{ label: "Tue", condition: "snow" }] },
    ],
    ["weather", { place: "Twin Cities", unit: "f" }, { now: { temp: 0, condition: "clear" } }],
    ["place", { name: "Cafe", hours: [], address: " " }, { category: "Cafe" }],
    ["shipment", { stage: "shipped", stops: [] }, { stops: [{ text: "Departed" }] }],
    ["link", { url: "https://example.org", title: " " }, { description: "News" }],
    ["contact", { name: "Pat", emails: [], phones: [] }, { company: "Acme" }],
    [
      "table",
      { columns: [{ key: "a", label: "A", kind: "number" }], rows: [] },
      { rows: [{ a: 0 }] },
    ],
  ] as const) {
    expect(() => decode({ kind, payload })).toThrow();
    expect(decode({ kind, payload: { ...payload, ...detail } })).toMatchObject({
      kind,
      payload: detail,
    });
  }
});

it.effect("a send or an add cut off by its client reads as unsure, never as still sending", () => {
  const reached: Deferred.Deferred<void>[] = [];
  const stall = Effect.suspend(() => Deferred.succeed(reached.at(-1)!, undefined)).pipe(
    Effect.andThen(Effect.never),
  );
  const h = harness({ post: () => stall });
  return Effect.gen(function* () {
    const cards = yield* Cards.MatterBotCardService;
    yield* cards.registerEffect("calendar_add", () => stall);
    yield* cards.registerEffect("account", () => stall);
    const cutOff = Effect.fnUntraced(function* (
      action: "send" | "add" | "save_draft",
      content: MatterBotCardContent,
      effect?: { type: string; input: unknown },
    ) {
      const card = yield* cards.create({
        bot,
        threadId,
        content,
        title: null,
        ...(effect ? { effect } : {}),
      });
      reached.push(yield* Deferred.make<void>());
      const acting = yield* cards
        .act(botId, card.id, { ...request(action, 1), actionId: `cut-${card.id}` }, "viewer")
        .pipe(Effect.forkChild);
      yield* Deferred.await(reached.at(-1)!);
      yield* Fiber.interrupt(acting);
      expect(yield* cards.get(botId, card.id)).toMatchObject({
        state: "failed",
        result: { action, error: { uncertain: true } },
      });
    });
    yield* cutOff("send", draft);
    yield* cutOff(
      "add",
      {
        kind: "event",
        payload: {
          start: "2026-12-16T15:00:00Z",
          end: "2026-12-16T15:30:00Z",
          timeZone: "UTC",
          attendees: [],
          calendar: { id: "google:me@example.test", label: "me@example.test" },
        },
      },
      { type: "calendar_add", input: {} },
    );
    yield* cutOff(
      "save_draft",
      {
        kind: "email_draft",
        payload: {
          from: { kind: "gmail", email: "me@example.test" },
          to: ["ada@example.org"],
          cc: [],
          subject: "Hi",
          text: "Body",
        },
      },
      { type: "account", input: {} },
    );
  }).pipe(Effect.provide(h.layer));
});

it.effect("saves no email draft for a paused bot, a revoked grant or a changed inbox", () =>
  Effect.gen(function* () {
    for (const [current, inbox] of [
      [{ ...bot, enabled: false }, undefined],
      [{ ...bot, grants: { ...bot.grants, email: false } }, undefined],
      [bot, "other@agentmail.to"],
    ] as const) {
      const h = harness({ bot: () => current, ...(inbox ? { inbox } : {}) });
      yield* Effect.gen(function* () {
        const cards = yield* Cards.MatterBotCardService;
        const card = yield* cards.create({
          bot,
          threadId,
          title: null,
          content: {
            kind: "email_draft",
            payload: {
              from: { kind: "agentmail", address: "teal@agentmail.to" },
              to: ["ada@example.org"],
              cc: [],
              subject: "Hi",
              text: "Body",
            },
          },
        });
        const tried = yield* Effect.result(
          cards.act(botId, card.id, request("save_draft", 1), "viewer"),
        );
        expect(tried._tag).toBe("Failure");
        expect.soft(h.posts).toEqual([]);
        expect.soft((yield* cards.get(botId, card.id)).state).toBe("open");
      }).pipe(Effect.provide(h.layer));
    }
  }),
);
