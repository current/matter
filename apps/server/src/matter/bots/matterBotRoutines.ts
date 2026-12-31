import type { ScheduledTask } from "@t3tools/contracts/scheduledTask";
import { isProviderAvailable } from "@t3tools/contracts/server";
import { exhaustedUsageWindow } from "@t3tools/shared/usageLimits";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import { botIdForThread } from "./connections/botConnectionPolicy.ts";
import { turnsOn } from "./matterBotHealth.ts";
import { MatterBotError } from "./MatterBotStore.ts";
import * as Option from "effect/Option";
import * as Service from "./MatterBotService.ts";
import * as Registry from "../../provider/ProviderRegistry.ts";

export function runHistoryReach(run: {
  trigger: string;
  routine?: Pick<ScheduledTask, "inChat"> | null;
}) {
  if (run.trigger === "created") return "none";
  if (run.trigger !== "routine") return "all";
  if (!run.routine) return "none";
  return run.routine.inChat ? "all" : "recent";
}

export const makeRoutineAccess = Effect.gen(function* () {
  const sql = Option.getOrUndefined(yield* Effect.serviceOption(SqlClient.SqlClient));
  const bots = Option.getOrUndefined(yield* Effect.serviceOption(Service.MatterBotService));
  const registry = Option.getOrUndefined(yield* Effect.serviceOption(Registry.ProviderRegistry));
  const bind = Effect.fn("MatterBotRoutine.bind")(function* (id: string) {
    if (!bots) return yield* Effect.fail("Matter Bots is unavailable.");
    return yield* bots
      .ensureMainThread(id)
      .pipe(Effect.mapError(() => "Could not bind the bot's main thread."));
  });
  const check = Effect.fn("MatterBotRoutine.check")(function* (task: ScheduledTask, now: number) {
    // A regular schedule can target a bot's main chat without a routine binding.
    const botId = task.botId ?? (task.threadId && botIdForThread(task.threadId, undefined));
    if (!botId) return { park: null, modelSelection: undefined };
    const fallbackReset = DateTime.formatIso(DateTime.makeUnsafe(now + 3600000));
    const park = (reason: string, until = fallbackReset, usage = false) => ({
      park: { reason, until, usage },
      modelSelection: undefined,
    });
    const bot = bots
      ? yield* bots.get(botId).pipe(
          Effect.catchTags({
            MatterBotError: (e) =>
              e.reason === "not_found" || e.reason === "disabled"
                ? Effect.succeed(null)
                : Effect.fail(e),
          }),
        )
      : null;
    if (!bot?.enabled || !bot.mainThreadId || bot.mainThreadId !== task.threadId)
      return park("Matter Bot is unavailable.");
    if (bot.projectId != null && bot.projectId !== task.projectId)
      return park("This automation no longer belongs to its bot's project.");
    if (!task.botId) return { park: null, modelSelection: undefined };
    if (sql && bot.usageCap != null) {
      const day = DateTime.formatIso(DateTime.makeUnsafe(now)).slice(0, 10);
      const turns = yield* turnsOn(sql, bot.id, day).pipe(
        Effect.mapError((cause) => new MatterBotError({ reason: "storage", cause })),
      );
      if (turns >= bot.usageCap)
        return park(
          "Matter Bot daily turn cap reached.",
          DateTime.formatIso(DateTime.add(DateTime.makeUnsafe(day), { days: 1 })),
          true,
        );
    }
    const providers = registry ? yield* registry.getProviders : [];
    const account = providers.find((p) => p.instanceId === bot.providerInstanceId);
    if (
      !account ||
      !account.enabled ||
      !account.installed ||
      account.auth.status === "unauthenticated" ||
      !isProviderAvailable(account)
    )
      return park("Matter Bot account is unavailable.");
    const limited = exhaustedUsageWindow(account, now, bot.model);
    if (limited)
      return park(
        "Matter Bot account usage is exhausted.",
        limited.resetsAt && Date.parse(limited.resetsAt) > now ? limited.resetsAt : fallbackReset,
        true,
      );
    return {
      park: null,
      modelSelection: {
        instanceId: bot.providerInstanceId,
        model: bot.model,
        options: bot.options,
      },
    };
  });
  return { bind, check };
});
