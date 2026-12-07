import { expect, it } from "@effect/vitest";
import { EnvironmentId, ProviderInstanceId, ThreadId, type MatterBot } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import type * as Api from "../../../matter/bots/email/AgentMailApi.ts";
import * as Email from "../../../matter/bots/email/MatterBotEmailService.ts";
import * as Service from "../../../matter/bots/MatterBotService.ts";
import * as Threads from "../../../orchestration-v2/ThreadManagementService.ts";
import type * as Input from "../../McpClientInput.ts";
import * as Invocation from "../../McpInvocationContext.ts";
import * as Access from "../../McpToolAccess.ts";
import { liveThreadsLayer } from "../../McpToolAccess.testkit.ts";
import * as Handlers from "./handlers.ts";
import { MatterBotEmailToolkit } from "./tools.ts";

const fields: Api.DraftFields = {
  to: ["ada@example.test"],
  cc: [],
  subject: "Re: Hello",
  text: "Thanks, Ada.",
  in_reply_to: "<m1@mail.test>",
};

function run(answer: Input.Approval | null, options: { draftId?: string; changed?: boolean } = {}) {
  const log: string[] = [];
  const asked: string[] = [];
  return Handlers.sendFlow({
    bot: { id: "scout", handle: "scout" },
    threadId: "thread",
    address: "scout@agentmail.to",
    fields,
    ...(options.draftId
      ? {
          draftId: options.draftId,
          currentDraft: Effect.succeed(options.changed ? { ...fields, text: "Edited." } : fields),
        }
      : {}),
    canAsk: answer !== null,
    ask: (message) =>
      Effect.sync(() => {
        asked.push(message);
        return answer!;
      }),
    createDraft: () => Effect.sync(() => (log.push("draft"), { draftId: "d1" })),
    sendDraft: (id) => Effect.sync(() => (log.push(`send:${id}`), { message_id: "<sent@x>" })),
  }).pipe(Effect.map((result) => ({ result, log, asked })));
}

it.effect("sends only the exact message the user approved, and keeps a draft otherwise", () =>
  Effect.gen(function* () {
    const accepted = yield* run("accepted");
    expect(accepted.result.status).toBe("sent");
    expect(accepted.log).toEqual(["draft", "send:d1"]);
    expect(accepted.asked[0]).toContain("Allow @scout to send this email from scout@agentmail.to?");
    expect(accepted.asked[0]).toContain("To: ada@example.test");
    expect(accepted.asked[0]).toContain("Subject: Re: Hello");
    expect(accepted.asked[0]).toContain("Thanks, Ada.");

    // Waiting creates nothing, so a client that calls back with the answer doesn't make two drafts.
    const waiting = yield* run("asked");
    expect(waiting.result.status).toBe("pending");
    expect(waiting.log).toEqual([]);

    for (const answer of ["declined", "unconfirmed", "unavailable"] as const) {
      const kept = yield* run(answer);
      expect(kept.result).toMatchObject({ status: "draft", draftId: "d1" });
      expect(kept.log).toEqual(["draft"]);
    }

    // A chat that can't show the card (an unattended provider) never sends.
    const unattended = yield* run(null);
    expect(unattended.result.status).toBe("draft");
    expect(unattended.asked).toEqual([]);
    expect(unattended.log).toEqual(["draft"]);

    const saved = yield* run("accepted", { draftId: "d7" });
    expect(saved.log).toEqual(["send:d7"]);
    const edited = yield* run("accepted", { draftId: "d7", changed: true });
    expect(edited.result.status).toBe("draft");
    expect(edited.log).toEqual([]);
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
      Layer.mock(Service.MatterBotService)({ botForThread: () => Effect.sync(() => bot) }),
      Layer.mock(Email.MatterBotEmailService)({
        status: () =>
          Effect.succeed({
            configured: true,
            inbox: { inboxId: "i", address: "scout@agentmail.to", createdAt: "now" },
          }),
        listMessages: (id) =>
          Effect.sync(() => (listed.push(id), { messages: [], nextPageToken: null })),
      }),
    );
    yield* Effect.gen(function* () {
      const toolkit = yield* MatterBotEmailToolkit;
      const deps = yield* Effect.context<
        | Email.MatterBotEmailService
        | Service.MatterBotService
        | Invocation.McpInvocationContext
        | Threads.ThreadManagementService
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
