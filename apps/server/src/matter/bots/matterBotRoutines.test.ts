import { expect, it } from "@effect/vitest";
import { ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { matterBotMainThreadId, type MatterBot } from "@t3tools/contracts/matterNativeBots";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ScheduledTask } from "@t3tools/contracts/scheduledTask";
import type { ServerProvider } from "@t3tools/contracts/server";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Registry from "../../provider/ProviderRegistry.ts";
import * as Service from "./MatterBotService.ts";
import { routineTurnFields } from "./matterWatchTurns.ts";
import { makeRoutineAccess, runHistoryReach } from "./matterBotRoutines.ts";

it("keeps watch and event sessions beside Main until the owner opts in", () => {
  const watch = { title: "Check", schedule: { type: "interval", everyMs: 60000 } } as const;
  expect(routineTurnFields(watch)).toEqual({
    hiddenPrompt: true,
    trigger: "routine",
    routineLabel: "Check",
    freshContext: true,
  });
  expect(routineTurnFields({ ...watch, inChat: true }).freshContext).toBe(false);
  expect(
    routineTurnFields({
      ...watch,
      inChat: true,
      matterTrigger: { type: "watch", url: "https://example.com", extract: { kind: "page" } },
    }).freshContext,
  ).toBe(true);
  expect(routineTurnFields({ ...watch, schedule: { type: "webhook" } })).toMatchObject({
    trigger: "webhook",
    freshContext: true,
  });
  expect(runHistoryReach({ trigger: "created" })).toBe("none");
  expect(runHistoryReach({ trigger: "routine" })).toBe("none");
  expect(runHistoryReach({ trigger: "user" })).toBe("all");
});

it.effect(
  "binds the main thread and parks through the exhausted account's reset without borrowing another account",
  () =>
    Effect.gen(function* () {
      const at = Date.parse("2026-12-06T12:00:00Z");
      const reset = "2026-12-06T13:00:00.000Z";
      const id = "11111111-1111-4111-8111-111111111111";
      const main = matterBotMainThreadId(id);
      const bot = {
        id,
        projectId: ProjectId.make("original"),
        mainThreadId: main,
        enabled: true,
        providerInstanceId: ProviderInstanceId.make("work"),
        model: "test",
        options: [],
      } as unknown as MatterBot;
      const account: ServerProvider = {
        instanceId: bot.providerInstanceId,
        driver: ProviderDriverKind.make("codex"),
        version: null,
        status: "ready",
        checkedAt: reset,
        models: [],
        skills: [],
        slashCommands: [],
        enabled: true,
        installed: true,
        auth: { status: "authenticated" },
        usageLimits: {
          checkedAt: reset,
          windows: [
            { id: "primary", kind: "session", label: "Session", usedPercent: 100, resetsAt: reset },
          ],
        },
      };
      let enabled = false;
      const deps = Layer.mergeAll(
        Layer.mock(Service.MatterBotService)({
          get: () => Effect.sync(() => ({ ...bot, enabled })),
          ensureMainThread: () => Effect.succeed(main),
        }),
        Layer.mock(Registry.ProviderRegistry)({
          getProviders: Effect.succeed([
            { ...account, instanceId: ProviderInstanceId.make("spare"), usageLimits: undefined },
            account,
          ]),
        }),
      );
      const access = yield* makeRoutineAccess.pipe(Effect.provide(deps));
      const routine = { botId: bot.id, threadId: main, projectId: bot.projectId } as ScheduledTask;
      const direct = { ...routine, botId: null };
      expect(yield* access.bind(bot.id)).toBe(main);
      expect((yield* access.check(routine, at)).park).toBeTruthy();
      expect((yield* access.check(direct, at)).park).toBeTruthy();
      enabled = true;
      expect(yield* access.check(direct, at)).toEqual({ park: null, modelSelection: undefined });
      expect(
        (yield* access.check(
          { ...routine, projectId: ProjectId.make("different") },
          Date.parse(reset),
        )).park,
      ).toBeTruthy();
      expect((yield* access.check(routine, at)).park?.until).toBe(reset);
      expect(yield* access.check(routine, Date.parse(reset))).toMatchObject({
        park: null,
        modelSelection: { instanceId: "work", model: "test" },
      });
      expect(
        (yield* access.check({ ...routine, threadId: ThreadId.make("other") }, at)).park,
      ).toBeTruthy();
    }),
);
