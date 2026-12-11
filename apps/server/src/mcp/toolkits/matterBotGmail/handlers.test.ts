import { expect, it } from "@effect/vitest";
import { EnvironmentId, ProviderInstanceId, ThreadId, type MatterBot } from "@t3tools/contracts";
import * as Sessions from "@t3tools/provider-core/server/McpProviderSessions";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import type * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { McpSchema } from "effect/ai";
import * as Gmail from "../../../matter/bots/gmail/MatterBotGmailService.ts";
import * as Bots from "../../../matter/bots/MatterBotService.ts";
import * as Input from "../../McpClientInput.ts";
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
      Layer.mock(Bots.MatterBotService)({
        requireEnabled: Effect.void,
        botForThread: (id) => Effect.succeed(id === thread.threadId ? bot : null),
      }),
      Sessions.layer,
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
          Layer.mock(Gmail.MatterBotGmailService)({
            search: (id, input) =>
              Effect.sync(() => {
                calls.push(id);
                expect(input).toEqual({ query: "is:read", offset: 5 });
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
      expect(yield* visible).toBe(true);
      expect(yield* search).toEqual(page);
      expect(calls).toEqual(["owner"]);
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "even full access needs a one-use approval of the exact Gmail message and reply thread",
  () =>
    Effect.gen(function* () {
      const sessions = yield* Sessions.McpProviderSessions;
      const request = yield* Ref.make<McpSchema.InputRequired | undefined>(undefined);
      const sent: unknown[] = [];
      const mail = Layer.mock(Gmail.MatterBotGmailService)({
        accounts: () =>
          Effect.succeed({
            accounts: [
              { email: "work@example.org", mode: "send" as const },
              { email: "home@example.org", mode: "send" as const },
            ],
          }),
        draft: () => Effect.die("An unapproved send must not save a draft"),
        send: (id, input) =>
          Effect.sync(() => {
            sent.push({ id, input });
            return { status: "sent" as const };
          }),
      });
      const fields = {
        email: "work@example.org",
        to: "ada@example.org",
        subject: "Meeting",
        text: "Friday\nworks.",
        replyToThreadId: "thread-f:abc",
      };
      const send = (
        requestState?: string,
        changes: Partial<typeof fields> = {},
        action = "accept",
      ) =>
        call("matter_bot_gmail_send", { ...fields, ...changes }).pipe(
          Effect.provide(mail),
          Effect.provideService(Input.McpClientInput, { request, sessions }),
          Effect.provideService(McpSchema.McpRequestContext, {
            clientId: 1,
            protocolVersion: "2026-07-28",
            clientCapabilities: new McpSchema.ClientCapabilities({ elicitation: {} }),
            ...(requestState
              ? { requestState, inputResponses: { matter_bot_gmail_send: { action } } }
              : {}),
          }),
        );
      expect(yield* send()).toEqual({ status: "declined" });
      yield* sessions.showsApprovalRequests(thread.providerInstanceId);
      const ask = Effect.gen(function* () {
        expect(yield* send()).toEqual({ status: "pending" });
        return (yield* Ref.get(request))!.requestState!;
      });
      expect(yield* send(yield* ask)).toEqual({ status: "declined" });
      expect(yield* send(yield* ask, {}, "decline")).toEqual({ status: "declined" });
      const state = yield* ask;
      const message =
        "Allow @scout to send this Gmail message?\n\nFrom: work@example.org\nTo: ada@example.org\nSubject: Meeting\nReply to thread: thread-f:abc\n\nFriday\nworks.";
      yield* sessions.answerApprovalRequests(thread.threadId, message, true);
      for (const change of [
        { email: "home@example.org" },
        { to: "eve@example.org" },
        { subject: "Other" },
        { text: "Changed" },
        { replyToThreadId: "thread-f:other" },
      ]) {
        expect(yield* send(state, change)).toEqual({ status: "pending" });
      }
      expect(sent).toEqual([]);
      expect(yield* send(state)).toEqual({ status: "sent" });
      expect(yield* send(state)).toEqual({ status: "declined" });
      expect(sent).toEqual([{ id: "owner", input: fields }]);
    }).pipe(Effect.provide(layer)),
);
