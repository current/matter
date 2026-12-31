import {
  CommandId,
  EnvironmentId,
  ThreadId,
  TrimmedNonEmptyString,
} from "@t3tools/contracts/baseSchemas";
import { MatterBotCreateRequest } from "@t3tools/contracts/matterNativeBots";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { MatterBotRoutineCreateRequest } from "../../../mcp/toolkits/matterBots/tools.ts";
import * as Threads from "../../../orchestration-v2/ThreadManagementService.ts";
import * as Tasks from "../../../scheduledTasks/ScheduledTaskService.ts";
import * as Service from "../MatterBotService.ts";
import { CardSendFailed } from "./cardActions.ts";
import * as Cards from "./MatterBotCardService.ts";

/** A routine a bot proposed; `key` fixes the command id, so a confirm makes one routine. */
export const RoutineCreateInput = Schema.Struct({
  key: TrimmedNonEmptyString,
  request: MatterBotRoutineCreateRequest,
});
/** A bot a bot proposed to hatch, recorded as created from the proposing chat. */
export const BotCreateInput = Schema.Struct({
  environmentId: EnvironmentId,
  threadId: ThreadId,
  request: MatterBotCreateRequest,
});

const decodeRoutine = Schema.decodeUnknownEffect(RoutineCreateInput);
const decodeBot = Schema.decodeUnknownEffect(BotCreateInput);
const refused = (message: string) => new CardSendFailed({ message, uncertain: false });

/** What confirming a routine or hatch card does, registered once for the server's life. */
export const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const cards = yield* Cards.MatterBotCardService;
    const bots = yield* Service.MatterBotService;
    const tasks = yield* Tasks.ScheduledTaskService;
    const threads = yield* Threads.ThreadManagementService;

    yield* cards.registerEffect("routine_create", (raw, _card, bot) =>
      Effect.gen(function* () {
        const { key, request } = yield* decodeRoutine(raw).pipe(
          Effect.mapError(() => refused("This automation proposal can't be read.")),
        );
        if (!bot.enabled || bot.archivedAt) return yield* refused("This bot is paused.");
        const mainThreadId = yield* bots
          .ensureMainThread(bot.id)
          .pipe(Effect.mapError(() => refused("The bot's chat is unavailable.")));
        const shell = yield* threads
          .getThreadShell(mainThreadId)
          .pipe(Effect.mapError(() => refused("The bot's chat is unavailable.")));
        if (!shell) return yield* refused("The bot's chat is unavailable.");
        // The same command id as before cards, so a replayed confirm saves nothing twice.
        const { task } = yield* tasks
          .upsert({
            commandId: CommandId.make(`matter-bot-routine:${key}`),
            title: request.title,
            prompt: request.prompt,
            enabled: true,
            schedule: request.schedule,
            ...(request.inChat === undefined ? {} : { inChat: request.inChat }),
            projectId: shell.projectId,
            botId: bot.id,
            ...(request.matterTrigger ? { matterTrigger: request.matterTrigger } : {}),
            workspaceStrategy: { type: "root" },
            modelSelection: {
              instanceId: bot.providerInstanceId,
              model: bot.model,
              ...(bot.options.length ? { options: bot.options } : {}),
            },
            runtimeMode: "approval-required",
            interactionMode: "default",
            createdBy: "agent",
            creationSource: "mcp",
          })
          .pipe(Effect.mapError((error) => refused(error.message)));
        return `The automation "${task.title}" is saved (task ${task.id}).`;
      }),
    );

    yield* cards.registerEffect("bot_create", (raw, _card, bot) =>
      Effect.gen(function* () {
        const { environmentId, threadId, request } = yield* decodeBot(raw).pipe(
          Effect.mapError(() => refused("This bot proposal can't be read.")),
        );
        if (!bot.enabled || bot.archivedAt) return yield* refused("This bot is paused.");
        if (!bot.grants.createBots) return yield* refused("This bot no longer has createBots.");
        const created = yield* bots
          .create(request, { environmentId, threadId })
          .pipe(Effect.mapError((error) => refused(`Matter Bot: ${error.reason}.`)));
        return `@${created.handle} is hatched (bot ${created.id}).`;
      }),
    );
  }),
);
