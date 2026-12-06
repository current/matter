import { isProviderAvailable, type ScheduledTask } from "@t3tools/contracts";
import { exhaustedUsageWindow } from "@t3tools/shared/usageLimits";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Service from "./MatterBotService.ts";
import * as Registry from "../../provider/ProviderRegistry.ts";

export const makeRoutineAccess = Effect.gen(function* () {
  const bots = Option.getOrUndefined(yield* Effect.serviceOption(Service.MatterBotService));
  const registry = Option.getOrUndefined(yield* Effect.serviceOption(Registry.ProviderRegistry));
  const bind = Effect.fn("MatterBotRoutine.bind")(function* (id: string) {
    if (!bots) return yield* Effect.fail("Matter Bots is unavailable.");
    return yield* bots
      .ensureMainThread(id)
      .pipe(Effect.mapError(() => "Could not bind the bot's main thread."));
  });
  const check = Effect.fn("MatterBotRoutine.check")(function* (task: ScheduledTask, now: number) {
    if (!task.botId) return { park: null, modelSelection: undefined };
    const fallbackReset = DateTime.formatIso(DateTime.makeUnsafe(now + 3600000));
    const park = (reason: string, until = fallbackReset) => ({
      park: { reason, until },
      modelSelection: undefined,
    });
    const bot = bots
      ? yield* bots.get(task.botId).pipe(
          Effect.catchTags({
            MatterBotError: (e) =>
              e.reason === "not_found" || e.reason === "disabled"
                ? Effect.succeed(null)
                : Effect.fail(e),
          }),
        )
      : null;
    if (!bot?.enabled || bot.mainThreadId !== task.threadId)
      return park("Matter Bot is unavailable.");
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
