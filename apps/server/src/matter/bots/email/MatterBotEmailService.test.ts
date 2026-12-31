// oxlint-disable effecttsgo/global-date -- fixture timestamps sit around the service's real attach time
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { ThreadId } from "@t3tools/contracts/baseSchemas";
import type { MatterBot } from "@t3tools/contracts/matterNativeBots";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Config from "../../../config.ts";
import * as Sqlite from "../../../persistence/Sqlite.ts";
import * as Addons from "../../../bots/AddonConfigService.ts";
import * as Service from "../MatterBotService.ts";
import * as RoutineEvents from "../MatterRoutineEvents.ts";
import * as Store from "../MatterBotStore.ts";
import * as Api from "./AgentMailApi.ts";
import * as Email from "./MatterBotEmailService.ts";

// Mail times are relative to when the service attaches the inbox, which reads the real clock.
// oxlint-disable-next-line t3code/no-wall-clock-in-tests -- not an elapsed-time assertion
const at = (offsetSeconds: number) => new Date(Date.now() + offsetSeconds * 1000).toISOString();
const mail = (id: string, timestamp: string, labels = ["received"]): Api.AgentMailMessage => ({
  inbox_id: "scout@agentmail.to",
  thread_id: "t-" + id,
  message_id: `<${id}@mail.test>`,
  labels,
  timestamp,
  from: "Ada <ada@example.test>",
  to: ["scout@agentmail.to"],
  subject: "Hello " + id,
  text: "Body of " + id,
  attachments: id === "m1" ? [{ attachment_id: "a1", filename: "notes.pdf", size: 2048 }] : [],
});

function fakeApi(state: {
  inboxes: Api.AgentMailInbox[];
  messages: Api.AgentMailMessage[];
  taken?: string[];
}) {
  const unused = () => Effect.die("unused");
  return Layer.mock(Api.AgentMailApi)({
    listInboxes: () => Effect.succeed(state.inboxes),
    getInbox: (_key, id) => Effect.succeed(state.inboxes.find((i) => i.inbox_id === id)!),
    createInbox: (_key, input) =>
      state.taken?.includes(input.username)
        ? Effect.fail(new Api.MatterBotEmailError({ reason: "taken" }))
        : state.inboxes.length >= 3
          ? Effect.fail(new Api.MatterBotEmailError({ reason: "upstream", detail: "Forbidden" }))
          : Effect.sync(() => {
              const inbox = {
                inbox_id: `${input.username}@agentmail.to`,
                email: `${input.username}@agentmail.to`,
                client_id: input.clientId,
                created_at: at(0),
              };
              state.inboxes.push(inbox);
              return inbox;
            }),
    listMessages: (_key, _id, q) =>
      Effect.succeed({
        messages: state.messages
          .filter(
            (m) =>
              (!q.after || m.timestamp > q.after) && q.labels!.every((l) => m.labels.includes(l)),
          )
          .toSorted((a, b) => a.timestamp.localeCompare(b.timestamp)),
        nextPageToken: null,
      }),
    getMessage: (_key, _id, messageId) =>
      Effect.succeed(state.messages.find((m) => m.message_id === messageId)!),
    deleteInbox: unused,
    listDrafts: unused,
    getDraft: unused,
    createDraft: unused,
    updateDraft: unused,
    deleteDraft: unused,
    sendDraft: unused,
  });
}

const scout = {
  id: "11111111-1111-4111-8111-111111111111",
  handle: "scout",
  name: "Scout",
  enabled: true,
  archivedAt: null,
  grants: { delegate: false, createBots: false, browser: false, messageBots: false, email: true },
} as unknown as MatterBot;

it.effect(
  "delivers each received message once across a restart, catches up what a paused bot missed, and skips older or sent mail",
  () =>
    Effect.gen(function* () {
      const state = { inboxes: [] as Api.AgentMailInbox[], messages: [] as Api.AgentMailMessage[] };
      let bot = scout;
      const sends: { nonce: string; text: string; from: unknown }[] = [];
      const emitted: RoutineEvents.MatterEvent[] = [];
      let busy = false;
      const deps = Layer.mergeAll(
        fakeApi(state),
        Layer.mock(RoutineEvents.MatterRoutineEventBus)({
          emit: (event) =>
            Effect.sync(() => {
              emitted.push(event);
              return busy ? 1 : 0;
            }),
        }),
        Layer.mock(Service.MatterBotService)({
          message: (_id, text, from, nonce) =>
            Effect.sync(() => {
              sends.push({ nonce: nonce!, text, from });
              return { threadId: ThreadId.make("main"), delivery: "queued" as const };
            }),
        }),
        Layer.mock(Store.MatterBotStore)({
          get: () => Effect.sync(() => bot),
          list: () => Effect.sync(() => [bot]),
        }),
        Layer.mock(Addons.AddonConfigService)({
          manifests: [],
          isEnabled: () => Effect.succeed(true),
        }),
      );
      const start = Email.make.pipe(Effect.provide(deps));
      const email = yield* start;
      yield* email.setKey("am_test_key");
      const inbox = yield* email.ensureInbox(bot.id);
      expect(inbox.address).toBe("scout@agentmail.to");
      // Asking again keeps the same inbox.
      expect((yield* email.ensureInbox(bot.id)).inboxId).toBe(inbox.inboxId);

      state.messages.push(
        mail("before", "2020-01-01T00:00:00.000Z"),
        mail("m1", at(5)),
        mail("sent", at(6), ["sent"]),
        mail("m2", at(7)),
      );
      expect(yield* email.catchUp()).toBe(2);
      expect(sends).toHaveLength(2);
      for (const send of sends)
        expect(send.from).toMatchObject({
          kind: "email",
          senderId: "ada@example.test",
          owner: false,
        });
      expect(sends[0]!.text).toContain("From: Ada <ada@example.test>");
      expect(sends[0]!.text).toContain("Subject: Hello m1");
      expect(sends[0]!.text).toContain("notes.pdf (2 KB)");
      expect(sends[0]!.text).toContain("<email_body>\nBody of m1\n</email_body>");
      // Each delivered mail also fires the bot's email routines, in the chat it went to.
      expect(emitted).toHaveLength(2);
      expect(emitted[0]).toMatchObject({
        type: "email.received",
        key: sends[0]!.nonce,
        threadId: "main",
        sourceThreadId: null,
        email: { from: "Ada <ada@example.test>", subject: "Hello m1" },
        payload: {
          bot: { id: scout.id, handle: "scout" },
          inbox: "scout@agentmail.to",
          email: { from: "Ada <ada@example.test>", subject: "Hello m1", excerpt: "Body of m1" },
        },
      });

      // The live event for a message the catch-up already delivered changes nothing.
      yield* email.onFrame(
        JSON.stringify({
          type: "event",
          event_type: "message.received",
          event_id: "e1",
          message: { inbox_id: inbox.inboxId, message_id: "<m1@mail.test>" },
        }),
      );
      expect(sends).toHaveLength(2);

      // A restart reads the same database: nothing is delivered twice.
      const restarted = yield* start;
      expect(yield* restarted.catchUp()).toBe(0);

      // A fake AgentMail event that carries the whole message; a long body reaches the routine as a short excerpt.
      const long = { ...mail("m3", at(9)), text: `Line one\n\n${"word ".repeat(400)}` };
      state.messages.push(long);
      yield* restarted.onFrame(
        JSON.stringify({ type: "event", event_type: "message.received", message: long }),
      );
      expect(sends).toHaveLength(3);
      const excerpt = (emitted[2]!.payload.email as { excerpt: string }).excerpt;
      expect(excerpt.startsWith("Line one word word")).toBe(true);
      expect(excerpt.length).toBe(501);
      expect(excerpt.endsWith("…")).toBe(true);

      // A paused bot's mail waits for the catch-up after it is turned back on.
      bot = { ...bot, enabled: false };
      expect((yield* restarted.status(bot.id)).inbox).toEqual(inbox);
      expect((yield* restarted.readMessage(bot.id, long.message_id)).messageId).toBe(
        long.message_id,
      );
      expect((yield* Effect.flip(restarted.sendDraft(bot.id, "pending"))).reason).toBe("disabled");
      state.messages.push(mail("m4", at(11)));
      expect(yield* restarted.catchUp()).toBe(0);
      bot = { ...bot, enabled: true };
      expect(yield* restarted.catchUp()).toBe(1);
      expect(new Set(sends.map((s) => s.nonce)).size).toBe(4);
      expect(emitted.map((e) => e.key)).toEqual(sends.map((s) => s.nonce));

      // A busy email routine leaves the mail undelivered, so the next pass offers it again
      // under the same keys (the chat post and the routine run both dedupe on them).
      busy = true;
      state.messages.push(mail("m5", at(13)));
      expect(yield* restarted.catchUp()).toBe(0);
      busy = false;
      expect(yield* restarted.catchUp()).toBe(1);
      expect(emitted.slice(-2).map((e) => e.key)).toEqual([
        sends.at(-1)!.nonce,
        sends.at(-1)!.nonce,
      ]);
      expect(sends.at(-2)!.nonce).toBe(sends.at(-1)!.nonce);
    }).pipe(
      Effect.provide(
        Layer.mergeAll(
          Sqlite.layerMemory,
          Config.layerTest(process.cwd(), { prefix: "matter-email-test-" }),
        ).pipe(Layer.provide(NodeServices.layer)),
      ),
    ),
);

it.effect(
  "retries a taken username with a suffix and explains the free plan's three-inbox limit",
  () =>
    Effect.gen(function* () {
      const state = {
        inboxes: [] as Api.AgentMailInbox[],
        messages: [] as Api.AgentMailMessage[],
        taken: ["scout"],
      };
      const bots = [
        scout,
        { ...scout, id: "22222222-2222-4222-8222-222222222222", handle: "echo" },
      ];
      const deps = Layer.mergeAll(
        fakeApi(state),
        Layer.mock(Service.MatterBotService)({}),
        Layer.mock(RoutineEvents.MatterRoutineEventBus)({}),
        Layer.mock(Store.MatterBotStore)({
          get: (id) => Effect.succeed(bots.find((b) => b.id === id)!),
          list: () => Effect.succeed(bots),
        }),
        Layer.mock(Addons.AddonConfigService)({
          manifests: [],
          isEnabled: () => Effect.succeed(true),
        }),
      );
      const email = yield* Email.make.pipe(Effect.provide(deps));
      yield* email.setKey("am_test_key");
      expect((yield* email.ensureInbox(scout.id)).address).toMatch(
        /^scout-[0-9a-f]{4}@agentmail\.to$/,
      );
      state.inboxes.push(
        { inbox_id: "x@agentmail.to", email: "x@agentmail.to", created_at: at(0) },
        { inbox_id: "y@agentmail.to", email: "y@agentmail.to", created_at: at(0) },
      );
      const error = yield* email.ensureInbox(bots[1]!.id).pipe(Effect.flip);
      expect(error.reason).toBe("inbox_limit");
      expect(error.detail).toContain("3 inboxes");
    }).pipe(
      Effect.provide(
        Layer.mergeAll(
          Sqlite.layerMemory,
          Config.layerTest(process.cwd(), { prefix: "matter-email-test-" }),
        ).pipe(Layer.provide(NodeServices.layer)),
      ),
    ),
);

it("reads only received-mail events from the WebSocket", () => {
  expect(
    Email.parseFrame(
      JSON.stringify({
        type: "event",
        event_type: "message.received",
        message: { inbox_id: "a", message_id: "b" },
      }),
    ),
  ).toEqual({ inboxId: "a", messageId: "b" });
  expect(Email.parseFrame(JSON.stringify({ type: "subscribed", inbox_ids: ["a"] }))).toBeNull();
  expect(
    Email.parseFrame(JSON.stringify({ type: "event", event_type: "message.sent", message: {} })),
  ).toBeNull();
  expect(Email.parseFrame(JSON.stringify({ type: "error", message: "bad" }))).toBe("error");
  expect(Email.parseFrame("not json")).toBeNull();
});
