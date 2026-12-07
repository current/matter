import { expect, it } from "@effect/vitest";
import {
  EnvironmentId,
  ProviderInstanceId,
  ThreadId,
  MatterBotCreateRequest,
  type MatterBot,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Service from "../../../matter/bots/MatterBotService.ts";
import * as Store from "../../../matter/bots/MatterBotStore.ts";
import * as Threads from "../../../orchestration-v2/ThreadManagementService.ts";
import * as Tasks from "../../../scheduledTasks/ScheduledTaskService.ts";
import * as Invocation from "../../McpInvocationContext.ts";
import * as Access from "../../McpToolAccess.ts";
import { liveThreadsLayer } from "../../McpToolAccess.testkit.ts";
import * as Handlers from "./handlers.ts";
import { MatterBotsToolkit } from "./tools.ts";

const decodeCreate = Schema.decodeEffect(MatterBotCreateRequest);
it.effect(
  "only a bot-owned caller reads its memory and Hatch requires both its grant and a human approval",
  () =>
    Effect.gen(function* () {
      const id = ThreadId.make("caller");
      const scope = Invocation.McpInvocationContext.of({
        environmentId: EnvironmentId.make("host"),
        capabilities: new Set(["orchestration"]),
        issuedAt: 0,
        requestNamespace: "test",
        client: undefined,
        thread: {
          threadId: id,
          providerSessionId: "session",
          providerInstanceId: ProviderInstanceId.make("codex"),
        },
      });
      const input = yield* decodeCreate({
        name: "Scout",
        avatar: { kind: "mascot", shape: 1, color: "cyan" },
        rolePrompt: "Inspect releases",
        providerInstanceId: "codex",
        model: "test",
      });
      let owner: MatterBot | null = null,
        enabled = true;
      const layers = Layer.mergeAll(
        liveThreadsLayer,
        Layer.succeed(Invocation.McpInvocationContext, scope),
        Layer.mock(Store.MatterBotStore)({
          readMemory: (botId, path) =>
            Effect.succeed({
              file: { path, bytes: 2, updatedAt: "today", sha256: "hash" },
              content: botId,
            }),
        }),
        Layer.mock(Tasks.ScheduledTaskService)({
          upsert: () => Effect.die("A routine was saved without approval."),
        }),
        Layer.mock(Service.MatterBotService)({
          botForThread: () => Effect.succeed(owner),
          searchMemory: (bot) =>
            Effect.succeed([
              { source: "MEMORY.md", part: 0, version: "v", snippet: bot.id, link: "/memory" },
            ]),
          requireEnabled: Effect.suspend(() =>
            enabled ? Effect.void : Effect.fail(new Store.MatterBotError({ reason: "disabled" })),
          ),
        }),
      );
      yield* Effect.gen(function* () {
        const toolkit = yield* MatterBotsToolkit;
        const deps = yield* Effect.context<
          | Store.MatterBotStore
          | Service.MatterBotService
          | Invocation.McpInvocationContext
          | Threads.ThreadManagementService
          | Tasks.ScheduledTaskService
        >();
        const read = toolkit.handle("matter_bot_memory_read", { path: "MEMORY.md" }).pipe(
          Stream.unwrap,
          Stream.runCollect,
          Effect.map((parts) => parts.at(-1)?.result),
          Effect.provide(deps),
        );
        const search = toolkit.handle("matter_bot_memory_search", { query: "release" }).pipe(
          Stream.unwrap,
          Stream.runCollect,
          Effect.map((parts) => parts.at(-1)?.result),
          Effect.provide(deps),
        );
        expect(yield* search).toMatchObject({ code: "capability_denied" });
        expect(yield* read).toMatchObject({ code: "capability_denied" });
        owner = {
          ...input,
          id: "own",
          enabled: true,
          grants: { createBots: false, delegate: false, messageBots: false, browser: false },
        } as MatterBot;
        expect(yield* read).toMatchObject({ content: "own" });
        expect(yield* search).toMatchObject({ hits: [{ snippet: "own" }] });
        const hatch = toolkit.handle("matter_bot_create", input).pipe(
          Stream.unwrap,
          Stream.runCollect,
          Effect.map((parts) => parts.at(-1)?.result),
          Effect.provide(deps),
        );
        expect(yield* hatch).toMatchObject({
          code: "capability_denied",
          message: expect.stringContaining("createBots"),
        });
        owner = { ...owner, grants: { ...owner.grants, createBots: true } };
        expect(yield* hatch).toMatchObject({
          code: "capability_denied",
          message: expect.stringContaining("approval"),
        });
        // A routine proposal saves nothing until the user approves it.
        const routine = toolkit
          .handle("matter_bot_routine_create", {
            title: "Watch releases",
            prompt: "Sum up what changed.",
            schedule: { type: "interval", everyMs: 30 * 60_000 },
            matterTrigger: {
              type: "watch",
              url: "https://example.com/releases",
              extract: { kind: "page" },
            },
          })
          .pipe(
            Stream.unwrap,
            Stream.runCollect,
            Effect.map((parts) => parts.at(-1)?.result),
            Effect.provide(deps),
          );
        expect(yield* routine).toMatchObject({
          code: "capability_denied",
          message: expect.stringContaining("approval"),
        });
        enabled = false;
        expect(yield* read).toMatchObject({ code: "provider_unavailable" });
      }).pipe(
        Effect.provide(Access.HandlersLayer.layer(Handlers.layer).pipe(Layer.provideMerge(layers))),
      );
    }),
);

it.effect("removes native tools from discovery as soon as the host disables the add-on", () =>
  Effect.gen(function* () {
    let enabled = false;
    const visible = Handlers.toolVisible({
      isEnabled: (id) => Effect.sync(() => id === "matter-bots" && enabled),
    });
    expect(yield* visible()).toBe(false);
    enabled = true;
    expect(yield* visible()).toBe(true);
    enabled = false;
    expect(yield* visible()).toBe(false);
  }),
);
