import { expect, it } from "@effect/vitest";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { matterBotCardActions } from "@t3tools/contracts/matterBotCards";
import type { MatterBot } from "@t3tools/contracts/matterNativeBots";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Cards from "../../../matter/bots/cards/MatterBotCardService.ts";
import { AccountRegistry } from "../../../matter/bots/connectors/accountRegistry.ts";
import * as Bots from "../../../matter/bots/MatterBotService.ts";
import * as Invocation from "../../McpInvocationContext.ts";
import * as Access from "../../McpToolAccess.ts";
import { liveThreadsLayer } from "../../McpToolAccess.testkit.ts";
import * as Handlers from "./handlers.ts";
import { toolkit } from "./tools.ts";

const thread = {
  threadId: ThreadId.make("owned-child"),
  providerSessionId: "session",
  providerInstanceId: ProviderInstanceId.make("codex"),
};
const scope = Invocation.McpInvocationContext.of({
  environmentId: EnvironmentId.make("host"),
  capabilities: new Set(["orchestration"]),
  issuedAt: 0,
  requestNamespace: "test",
  client: undefined,
  thread,
});
const bot = {
  id: "owner",
  handle: "scout",
  enabled: true,
  archivedAt: null,
  grants: { email: false, delegate: false, messageBots: false, browser: false, createBots: false },
} as MatterBot;
const layer = Access.HandlersLayer.layer(Handlers.layer).pipe(
  Layer.provideMerge(
    Layer.mergeAll(
      liveThreadsLayer,
      Layer.succeed(Invocation.McpInvocationContext, scope),
      Layer.mock(Cards.MatterBotCardService)({}),
      Layer.mock(Bots.MatterBotService)({
        requireEnabled: Effect.void,
        botForThread: (id) => Effect.succeed(id === thread.threadId ? bot : null),
      }),
    ),
  ),
);
const call = (name: keyof typeof toolkit.tools, args: Schema.Json) =>
  toolkit.pipe(
    Effect.flatMap((tools) => tools.handle(name, args)),
    Stream.unwrap,
    Stream.runCollect,
    Effect.map((parts) => parts.at(-1)?.result),
  );

it.effect(
  "only the bot that owns the calling thread can search its Gmail, independent of Bot Email",
  () =>
    Effect.gen(function* () {
      const visible = Handlers.visible(yield* Bots.MatterBotService);
      const page = { email: "work@example.org", results: [], nextOffset: 10 };
      const calls: string[] = [];
      const search = call("matter_bot_gmail_search", {
        botId: "other",
        query: "is:read",
        offset: 5,
      }).pipe(
        Effect.provide(
          Layer.mock(AccountRegistry)({
            accounts: () =>
              Effect.succeed({
                mailbox: [{ email: page.email, mode: "read" as const }],
                calendars: [],
              }),
            call: (owner, _, input) =>
              Effect.sync(() => {
                calls.push(owner.id);
                expect(input).toEqual({
                  op: "gmail_search_messages",
                  email: page.email,
                  query: "is:read",
                  offset: 5,
                });
                return page;
              }),
          }),
        ),
      );
      const ordinary = Effect.provideService(Invocation.McpInvocationContext, {
        ...scope,
        thread: { ...thread, threadId: ThreadId.make("ordinary") },
      });
      expect(yield* visible.pipe(ordinary)).toBe(false);
      expect(yield* search.pipe(ordinary)).toMatchObject({ code: "capability_denied" });
      for (const instance of ["codex-max", "claudeAgent", "antigravity"]) {
        const asProvider = Effect.provideService(Invocation.McpInvocationContext, {
          ...scope,
          thread: { ...thread, providerInstanceId: ProviderInstanceId.make(instance) },
        });
        expect(yield* visible.pipe(asProvider)).toBe(true);
        expect(yield* search.pipe(asProvider)).toEqual(page);
      }
      expect(calls).toEqual(["owner", "owner", "owner"]);
    }).pipe(Effect.provide(layer)),
);

it.effect("requires an editable review card for a draft even with a single send account", () =>
  Effect.gen(function* () {
    const email = "work@example.org";
    const fields = { to: "ada@example.org", subject: "Meeting", text: "Friday works." };
    const matterCard = { cardId: "mbc_000000000002", kind: "email_draft", revision: 1 };
    let mode: "send" | "draft" | "read" = "send";
    const mail = Layer.mock(AccountRegistry)({
      accounts: () => Effect.succeed({ mailbox: [{ email, mode }], calendars: [] }),
      call: (_bot, _thread, args, card) =>
        Effect.sync(() => {
          expect(args.op).toBe(mode === "send" ? "gmail_send_email" : "gmail_create_draft");
          expect(card).toMatchObject({
            reviewOnly: true,
            content: {
              kind: "email_draft",
              payload: { ...fields, to: [fields.to], from: { kind: "gmail", email } },
            },
          });
          // A mailbox that only takes drafts gets a card that saves and never offers Send.
          expect(
            card &&
              matterBotCardActions({
                ...card.content,
                state: "open",
                origin: "chat",
                result: null,
              }),
          ).toEqual(
            mode === "send"
              ? ["send", "edit", "save_draft", "discard"]
              : ["save_draft", "edit", "discard"],
          );
          return { status: "awaiting_approval", matterCard };
        }),
    });
    const draft = call("matter_bot_gmail_draft_email", fields).pipe(Effect.provide(mail));
    expect(yield* draft).toMatchObject({ status: "draft_card", matterCard });
    mode = "draft";
    expect(yield* draft).toMatchObject({ status: "draft_card", matterCard });
    mode = "read";
    expect(yield* draft).toMatchObject({ code: "capability_denied" });
  }).pipe(Effect.provide(layer)),
);

it.effect("posts a Gmail send as a draft card of the exact message and sends nothing", () =>
  Effect.gen(function* () {
    const created: Cards.CardCreateInput[] = [];
    const mail = Layer.mock(AccountRegistry)({
      accounts: () =>
        Effect.succeed({
          mailbox: [
            { email: "work@example.org", mode: "send" as const },
            { email: "home@example.org", mode: "draft" as const },
          ],
          calendars: [],
        }),
      call: (bot, threadId, args, card) =>
        Effect.sync(() => {
          expect(args.op).toBe("gmail_send_email");
          if (!card) throw new Error("Missing draft");
          created.push({ bot, threadId, ...card });
          return {
            status: "awaiting_approval",
            matterCard: { cardId: "mbc_000000000002", kind: "email_draft", revision: 1 },
          };
        }),
    });
    const fields = {
      email: "Work@example.org",
      to: "ada@example.org",
      subject: "Meeting",
      text: "Friday\nworks.",
      replyToThreadId: "thread-f:abc",
    };
    expect(
      yield* call("matter_bot_gmail_send", { ...fields, email: "home@example.org" }).pipe(
        Effect.provide(mail),
      ),
    ).toMatchObject({ code: "capability_denied" });
    expect(yield* call("matter_bot_gmail_send", fields).pipe(Effect.provide(mail))).toMatchObject({
      status: "draft_card",
      cardId: "mbc_000000000002",
    });
    expect(created.map((input) => input.content)).toEqual([
      {
        kind: "email_draft",
        payload: {
          from: { kind: "gmail", email: "work@example.org" },
          to: ["ada@example.org"],
          cc: [],
          subject: "Meeting",
          text: "Friday\nworks.",
          replyToThreadId: "thread-f:abc",
        },
      },
    ]);
  }).pipe(Effect.provide(layer)),
);
