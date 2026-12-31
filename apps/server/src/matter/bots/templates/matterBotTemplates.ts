import { CommandId, ScheduledTaskId } from "@t3tools/contracts/baseSchemas";
import {
  MATTER_BOT_TEMPLATE_FORMAT,
  MatterBotTemplatePlaybook,
  MatterBotTemplateRoutine,
  type MatterBotTemplateApplied,
  type MatterBotTemplateApply,
  type MatterBotTemplateExport,
  type MatterBotTemplateOmission,
} from "@t3tools/contracts/matterBotTemplates";
import type { MatterBot } from "@t3tools/contracts/matterNativeBots";
import type { ScheduledTask } from "@t3tools/contracts/scheduledTask";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import * as Scheduled from "../../../scheduledTasks/ScheduledTaskService.ts";
import * as Service from "../MatterBotService.ts";
import * as Store from "../MatterBotStore.ts";

const isRoutine = Schema.is(MatterBotTemplateRoutine);
const isPlaybook = Schema.is(MatterBotTemplatePlaybook);
// A routine that edits a saved artifact names its local id, which means nothing elsewhere.
const artifactMarker = /^Update Matter artifact [a-zA-Z0-9-]+\./;

function routineOmission(task: ScheduledTask, bot: MatterBot): MatterBotTemplateOmission | null {
  if (task.matterInputs && (task.matterInputs.invalid || task.matterInputs.files.length > 0))
    return "files";
  if (artifactMarker.test(task.prompt)) return "files";
  if (task.matterTrigger) return "trigger";
  if (task.gateScript) return "gate";
  if (task.threadId !== null && task.threadId !== bot.mainThreadId) return "chat";
  if (task.schedule.type !== "interval" && task.schedule.type !== "fixed_time") return "schedule";
  return null;
}

/** What the bot's template can carry, and what stays behind with a reason. Pure. */
function templateOf(
  bot: MatterBot,
  routines: readonly ScheduledTask[],
  playbooks: readonly { path: string; content: string }[],
): MatterBotTemplateExport {
  const omitted: { title: string; reason: MatterBotTemplateOmission }[] = [];
  const kept = routines.flatMap((task) => {
    const reason = routineOmission(task, bot);
    const routine = { title: task.title, prompt: task.prompt, schedule: task.schedule };
    if (reason === null && !isRoutine(routine)) {
      omitted.push({ title: task.title, reason: "size" });
      return [];
    }
    if (reason !== null) {
      omitted.push({ title: task.title, reason });
      return [];
    }
    return [routine as MatterBotTemplateRoutine];
  });
  const books = playbooks.filter((file) => isPlaybook(file));
  return {
    template: {
      format: MATTER_BOT_TEMPLATE_FORMAT,
      version: 1,
      name: bot.name,
      rolePrompt: bot.rolePrompt,
      ...(bot.avatar.kind === "mascot" ? { avatar: bot.avatar } : {}),
      starters: [],
      routines: kept.slice(0, 10),
      playbooks: books.slice(0, 20),
    },
    omitted: {
      avatar: bot.avatar.kind !== "mascot",
      routines: [
        ...omitted,
        ...kept.slice(10).map(({ title }) => ({ title, reason: "size" as const })),
      ],
      playbooks: [
        ...playbooks.flatMap(({ path, content }) => (isPlaybook({ path, content }) ? [] : [path])),
        ...books.slice(20).map((file) => file.path),
      ],
    },
  };
}

const storage = (cause: unknown) => new Store.MatterBotError({ reason: "storage", cause });

/** Export and apply over the services the bots routes already hold. */
export function makeTemplates({
  bots,
  store,
  tasks,
}: {
  bots: Service.MatterBotService["Service"];
  store: Store.MatterBotStore["Service"];
  tasks: Scheduled.ScheduledTaskService["Service"];
}) {
  const exportTemplate = Effect.fn("MatterBotTemplates.export")(function* (id: string) {
    const bot = yield* bots.get(id);
    const { tasks: all } = yield* tasks.list().pipe(Effect.mapError(storage));
    const paths = (yield* store.listMemory(id)).filter((path) => path.startsWith("playbooks/"));
    const playbooks = yield* Effect.forEach(paths, (path) =>
      store.readMemory(id, path).pipe(Effect.map(({ content }) => ({ path, content }))),
    );
    return templateOf(
      bot,
      all.filter((task) => task.botId === id),
      playbooks,
    );
  });

  /**
   * Saves a template's playbooks and routines on a bot the user just created from it. Routines
   * arrive paused, so nothing a shared file brings runs before the user turns it on. Retries are
   * safe: identical playbooks and already saved routines are skipped.
   */
  const applyTemplate = Effect.fn("MatterBotTemplates.apply")(function* (
    id: string,
    input: MatterBotTemplateApply,
  ) {
    const bot = yield* bots.get(id);
    if (bot.archivedAt !== null) return yield* new Store.MatterBotError({ reason: "not_found" });
    const existing = new Set(yield* store.listMemory(id));
    let playbooks = 0;
    for (const file of input.playbooks) {
      if (existing.has(file.path)) {
        const { content } = yield* store.readMemory(id, file.path);
        if (content === file.content) continue;
        return yield* new Store.MatterBotError({ reason: "conflict" });
      }
      yield* store.writeMemory(id, { ...file, expectedSha256: null });
      playbooks++;
    }
    let routines = 0;
    if (input.routines.length) {
      const main = yield* bots.mainChat(id);
      for (const [index, routine] of input.routines.entries()) {
        const taskId = ScheduledTaskId.make(`scheduled-task:template:${id}:${index}`);
        if (yield* tasks.find(taskId).pipe(Effect.mapError(storage))) continue;
        yield* tasks
          .upsert({
            id: taskId,
            commandId: CommandId.make(`matter-bot-template:${id}:${index}`),
            title: routine.title,
            prompt: routine.prompt,
            enabled: false,
            schedule: routine.schedule,
            projectId: main.projectId,
            botId: id,
            workspaceStrategy: { type: "root" },
            modelSelection: {
              instanceId: bot.providerInstanceId,
              model: bot.model,
              ...(bot.options.length ? { options: bot.options } : {}),
            },
            runtimeMode: "approval-required",
            interactionMode: "default",
            createdBy: "user",
            creationSource: "server",
          })
          .pipe(Effect.mapError(storage));
        routines++;
      }
    }
    return { routines, playbooks } satisfies MatterBotTemplateApplied;
  });
  return { exportTemplate, applyTemplate };
}
